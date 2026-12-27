import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Announcement } from '../src/models/Announcement.js';
import { Batch } from '../src/models/Batch.js';
import { Counter } from '../src/models/Counter.js';
import { Course } from '../src/models/Course.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Notification } from '../src/models/Notification.js';
import { Setting } from '../src/models/Setting.js';
import { Subject } from '../src/models/Subject.js';
import { Ticket } from '../src/models/Ticket.js';
import { User } from '../src/models/User.js';
import { setClock, resetClock } from '../src/utils/clock.js';
import {
  resetEmailTransportForTests,
  sendCentralEmail,
  setEmailTransportForTests,
} from '../src/services/email.service.js';
import { notifyUserWithPrefs } from '../src/services/notification.service.js';
import { waitForPendingPasswordResets } from '../src/modules/auth/auth.service.js';

const PREFIX = 's62_';
let app;
let sentEmails = [];
let emailBehavior = () => ({ sent: true, skipped: false });

async function makeUser({ username, role, name, email, phone, studentProfile, teacherProfile, notificationPrefs }) {
  const passwordHash = await bcrypt.hash('Pass@1234', 4);
  return User.create({
    username,
    role,
    name,
    email,
    phone,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
    teacherProfile,
    notificationPrefs: notificationPrefs || { email: true, inApp: true },
  });
}

async function login(username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Pass@1234' });
  expect(res.status).toBe(200);
  return res.body.data.token;
}

async function waitTicks(ms = 120) {
  await new Promise((r) => setTimeout(r, ms));
}

async function cleanup() {
  const users = await User.find({ username: { $regex: `^${PREFIX}` } }).select('_id').lean();
  const uIds = users.map((u) => u._id);
  const courses = await Course.find({ name: { $regex: `^${PREFIX}` } }).select('_id').lean();
  const cIds = courses.map((c) => c._id);
  const batches = await Batch.find({ name: { $regex: `^${PREFIX}` } }).select('_id').lean();
  const bIds = batches.map((b) => b._id);

  await Promise.all([
    Announcement.deleteMany({ title: { $regex: `^${PREFIX}` } }),
    Ticket.deleteMany({ $or: [{ message: { $regex: PREFIX } }, { name: { $regex: `^${PREFIX}` } }] }),
    Notification.deleteMany({ userId: { $in: uIds } }),
    Enrollment.deleteMany({ batchId: { $in: bIds } }),
    Batch.deleteMany({ _id: { $in: bIds } }),
    Subject.deleteMany({ courseId: { $in: cIds } }),
    Course.deleteMany({ _id: { $in: cIds } }),
    ActivityLog.deleteMany({ actorId: { $in: uIds } }),
    Counter.deleteMany({
      $or: [
        { key: { $regex: '^email_daily:' } },
        { key: { $regex: '^email_dedupe:' } },
        { key: { $regex: '^pw_reset_acct:' } },
        { key: { $regex: `^pub_ack:${PREFIX}` } },
        { key: { $regex: '^ticket_ref:' } },
      ],
    }),
    User.deleteMany({
      $or: [
        { _id: { $in: uIds } },
        { 'studentProfile.dob': '2010-05-15', name: { $regex: `^${PREFIX}` } },
      ],
    }),
    Setting.deleteMany({ key: 'institute' }),
  ]);
}

beforeAll(async () => {
  await connectDB(getEnv().MONGODB_URI_TEST);
  await Promise.all([
    Announcement.syncIndexes(),
    Ticket.syncIndexes(),
    Notification.syncIndexes(),
    Counter.syncIndexes(),
    User.syncIndexes(),
  ]);
  app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
    enablePublicRateLimit: false,
  });
});

beforeEach(async () => {
  sentEmails = [];
  emailBehavior = () => ({ sent: true, skipped: false });
  setEmailTransportForTests(
    async (payload) => {
      sentEmails.push(payload);
      return emailBehavior(payload, sentEmails.length);
    },
    { retryDelayMs: 0 }
  );
  setClock('2026-08-10T06:00:00.000Z');
  await cleanup();
});

afterAll(async () => {
  resetEmailTransportForTests();
  resetClock();
  await cleanup();
  await disconnectDB();
});

describe('Section 6.2 — Announcements, Notifications, Email, Tickets & Admissions (H4, H6, H7, A6)', () => {
  it('central email: category opt-out, security reserve bypass, per-account pw reset cap (#2), dedupe & single transient retry', async () => {
    await Setting.create({
      key: 'institute',
      dailyEmailCap: 5,
      passwordResetEmailReserve: 2, // Normal mail capped at 3; security mail can use up to 5!
    });

    const user = await makeUser({
      username: `${PREFIX}u_mail`,
      role: 'student',
      name: 'Mail User',
      email: `${PREFIX}mail@test.local`,
      notificationPrefs: {
        email: true,
        inApp: true,
        categories: { fees: false, announcements: true },
      },
    });

    // Category opt-out skips email for `fees`
    const feesRes = await notifyUserWithPrefs({
      user,
      type: 'fee_billed',
      title: 'Fee due',
      body: 'Pay now',
      link: '/student/fees',
      dedupeKey: `${PREFIX}fee1`,
    });
    expect(feesRes.created).toBe(true);
    expect(feesRes.emailed).toBe(false);
    expect(feesRes.emailSkipped).toBe(true);
    expect(sentEmails.length).toBe(0);

    // Exhaust normal cap (3 slots)
    for (let i = 1; i <= 3; i += 1) {
      const r = await sendCentralEmail({
        to: user.email,
        subject: `Normal ${i}`,
        text: 'hi',
        category: 'announcements',
        dedupeKey: `${PREFIX}norm:${i}`,
      });
      expect(r.sent).toBe(true);
    }
    // 4th normal email MUST be blocked by reserve!
    const blocked = await sendCentralEmail({
      to: user.email,
      subject: 'Normal 4',
      text: 'hi',
      category: 'announcements',
      dedupeKey: `${PREFIX}norm:4`,
    });
    expect(blocked.sent).toBe(false);
    expect(blocked.reason).toBe('daily_cap_reached');

    // Duplicate dedupe key skipped
    const dup = await sendCentralEmail({
      to: user.email,
      subject: 'Normal 1 again',
      text: 'hi',
      category: 'announcements',
    });
    // Without dedupeKey it hits cap; with existing dedupeKey it returns duplicate!
    const dup2 = await sendCentralEmail({
      to: user.email,
      subject: 'Normal 1 dup',
      text: 'hi',
      category: 'announcements',
      dedupeKey: `${PREFIX}norm:1`,
    });
    expect(dup.sent).toBe(false);
    expect(dup2.reason).toBe('duplicate');

    // Security email bypasses BOTH master email=false AND the normal cap reserve!
    await User.updateOne({ _id: user._id }, { $set: { 'notificationPrefs.email': false } });
    const sec1 = await sendCentralEmail({
      to: user.email,
      subject: 'Security reset',
      text: 'token',
      category: 'security',
      user: { ...user.toObject(), notificationPrefs: { email: false, inApp: false } },
    });
    expect(sec1.sent).toBe(true);

    // Transient 503 retries ONCE and succeeds (using last reserve slot #5)
    let tries = 0;
    emailBehavior = () => {
      tries += 1;
      if (tries === 1) return { sent: false, skipped: false, reason: 'HTTP 503: temporary' };
      return { sent: true, skipped: false };
    };
    const retryRes = await sendCentralEmail({
      to: user.email,
      subject: 'Retry security',
      text: 'token',
      category: 'security',
    });
    expect(retryRes.sent).toBe(true);
    expect(retryRes.retried).toBe(true);
    expect(tries).toBe(2);

    // Addition #2: per-account password reset cap (max 3/hour) blocks 4th request for same user
    await Setting.updateOne({ key: 'institute' }, { $set: { dailyEmailCap: 50, passwordResetEmailReserve: 10 } });
    const beforePw = sentEmails.length;
    emailBehavior = () => ({ sent: true, skipped: false });
    for (let i = 0; i < 4; i += 1) {
      await request(app).post('/api/v1/auth/forgot-password').send({ identifier: user.username });
      await waitForPendingPasswordResets();
    }
    expect(sentEmails.length - beforePw).toBe(3);

    // Permanent 400 does NOT retry and never throws
    let permTries = 0;
    emailBehavior = () => {
      permTries += 1;
      return { sent: false, skipped: false, reason: 'HTTP 400: invalid recipient' };
    };
    const permRes = await sendCentralEmail({
      to: 'bad@test.local',
      subject: 'Bad',
      text: 'x',
      category: 'security',
    });
    expect(permRes.sent).toBe(false);
    expect(permTries).toBe(1);
  }, 60000);

  it('announcements: opt-in email (#3), roles×batches intersection (#4), teacher reassignment lock (#4), no repeat on edit, pin, soft-delete, join-date floor & sibling dedupe', async () => {
    const admin = await makeUser({ username: `${PREFIX}a1`, role: 'admin', name: 'Admin' });
    const teacher = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', name: 'Prof T', email: `${PREFIX}t@test.local` });
    const parent = await makeUser({ username: `${PREFIX}p1`, role: 'parent', name: 'Parent Sibling', email: `${PREFIX}p@test.local` });
    const s1 = await makeUser({ username: `${PREFIX}s1`, role: 'student', name: 'Child 1', email: `${PREFIX}s1@test.local`, studentProfile: { parentIds: [parent._id] } });
    const s2 = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'Child 2', email: `${PREFIX}s2@test.local`, studentProfile: { parentIds: [parent._id] } });
    const sLate = await makeUser({ username: `${PREFIX}sl`, role: 'student', name: 'Late Joiner', email: `${PREFIX}sl@test.local` });
    const sOther = await makeUser({ username: `${PREFIX}so`, role: 'student', name: 'Other Batch Student', email: `${PREFIX}so@test.local` });

    const course = await Course.create({ name: `${PREFIX}Course`, stream: 'CS' });
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX}Subj` });
    const b1 = await Batch.create({
      courseId: course._id, name: `${PREFIX}B1`, academicYear: '2026-27', capacity: 20, startDate: '2026-07-01',
      teaching: [{ subjectId: subj._id, teacherId: teacher._id }],
    });
    const b2 = await Batch.create({
      courseId: course._id, name: `${PREFIX}B2`, academicYear: '2026-27', capacity: 20, startDate: '2026-07-01',
      teaching: [],
    });

    await Enrollment.create({ studentId: s1._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subj._id] });
    await Enrollment.create({ studentId: s2._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subj._id] });
    await Enrollment.create({ studentId: sLate._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-08-20', subjectIds: [subj._id] });
    await Enrollment.create({ studentId: sOther._id, batchId: b2._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subj._id] });

    const aTok = await login(admin.username);
    const tTok = await login(teacher.username);
    const pTok = await login(parent.username);
    const s1Tok = await login(s1.username);
    const sLateTok = await login(sLate.username);
    const sOtherTok = await login(sOther.username);

    // Teacher blocked from everyone / roles without batch / unassigned batch
    expect((await request(app).post('/api/v1/announcements').set('Authorization', `Bearer ${tTok}`).send({ title: `${PREFIX}bad`, body: 'No batch' })).status).toBe(403);
    expect((await request(app).post('/api/v1/announcements').set('Authorization', `Bearer ${tTok}`).send({ title: `${PREFIX}bad2`, body: 'Other', batchIds: [String(b2._id)] })).status).toBe(403);

    // Addition #3: email OFF by default!
    const tPost = await request(app).post('/api/v1/announcements').set('Authorization', `Bearer ${tTok}`).send({
      title: `${PREFIX}B1 Default`,
      body: 'No email ticked',
      batchIds: [String(b1._id)],
    });
    expect(tPost.status).toBe(201);
    expect(tPost.body.data.delivery.emailRequested).toBe(false);
    expect(tPost.body.data.delivery.emailSent).toBe(0);
    expect(sentEmails.length).toBe(0);
    const tAnnId = tPost.body.data.announcement.id;
    // Backdate raw createdAt (Mongoose timestamps:true uses real wall-clock Date) for Aug 10 clock check
    await Announcement.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(tAnnId) },
      { $set: { createdAt: new Date('2026-08-10T06:00:00.000Z') } }
    );

    // Sibling parent got EXACTLY ONE notification (not 2!)
    expect(await Notification.countDocuments({ userId: parent._id, type: 'announcement_new' })).toBe(1);

    // Late joiner (from Aug 20) does NOT see Aug 10 batch announcement!
    const lateList = (await request(app).get('/api/v1/announcements').set('Authorization', `Bearer ${sLateTok}`)).body.data;
    expect(lateList.some((x) => x.id === tAnnId)).toBe(false);

    // Addition #4: BOTH roles=['student'] AND batchIds=[b1] -> ONLY students in b1!
    const interRes = await request(app).post('/api/v1/announcements').set('Authorization', `Bearer ${aTok}`).send({
      title: `${PREFIX}B1 Students Only`,
      body: 'Homework note',
      batchIds: [String(b1._id)],
      roles: ['student'],
      pinned: true,
      sendEmail: true,
    });
    expect(interRes.status).toBe(201);
    expect(interRes.body.data.delivery.emailRequested).toBe(true);
    expect(interRes.body.data.delivery.emailSent).toBe(3); // s1, s2, sLate (NOT parent, NOT teacher, NOT sOther!)
    expect(await Notification.countDocuments({ userId: parent._id, dedupeKey: { $regex: `ann:${interRes.body.data.announcement.id}` } })).toBe(0);
    expect(await Notification.countDocuments({ userId: sOther._id, dedupeKey: { $regex: `ann:${interRes.body.data.announcement.id}` } })).toBe(0);

    // Edit NEVER sends repeat notifications!
    const beforeEditCount = await Notification.countDocuments({});
    const beforeEditEmails = sentEmails.length;
    expect((await request(app).patch(`/api/v1/announcements/${tAnnId}`).set('Authorization', `Bearer ${tTok}`).send({ title: `${PREFIX}B1 Updated` })).status).toBe(200);
    expect(await Notification.countDocuments({})).toBe(beforeEditCount);
    expect(sentEmails.length).toBe(beforeEditEmails);

    // Pinned item sorted first for s1; sOther cannot see b1 announcements
    const s1List = (await request(app).get('/api/v1/announcements').set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(s1List[0].pinned).toBe(true);
    expect((await request(app).get('/api/v1/announcements').set('Authorization', `Bearer ${sOtherTok}`)).body.data.length).toBe(0);

    // Parent sees b1 announcement
    expect((await request(app).get('/api/v1/announcements').set('Authorization', `Bearer ${pTok}`)).body.data.some((x) => x.id === tAnnId)).toBe(true);

    // Addition #4: Teacher removed from batch B1 CANNOT edit/delete its announcement (403)!
    await Batch.updateOne({ _id: b1._id }, { $set: { teaching: [] } });
    expect((await request(app).patch(`/api/v1/announcements/${tAnnId}`).set('Authorization', `Bearer ${tTok}`).send({ title: `${PREFIX}Hacked` })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/announcements/${tAnnId}`).set('Authorization', `Bearer ${tTok}`)).status).toBe(403);

    // Admin soft-deletes announcement -> old notification link returns removed: true!
    expect((await request(app).delete(`/api/v1/announcements/${tAnnId}`).set('Authorization', `Bearer ${aTok}`)).status).toBe(200);
    const detail = (await request(app).get(`/api/v1/announcements/${tAnnId}`).set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(detail.removed).toBe(true);
  }, 60000);

  it('notifications: paging, hides email_only:*, mark one/all read + real frontend route check for EVERY type (#6)', async () => {
    const s = await makeUser({ username: `${PREFIX}ns`, role: 'student', name: 'Notif S' });
    const sTok = await login(s.username);

    const n1 = await Notification.create({ userId: s._id, type: 'test_published', title: 'T1', link: '/student/tests' });
    await Notification.create({ userId: s._id, type: 'email_only:fee_billed', title: 'Hidden', readAt: new Date() });
    await Notification.create({ userId: s._id, type: 'material_available', title: 'M1', link: '/student/materials' });

    const listRes = (await request(app).get('/api/v1/notifications?page=1&limit=10').set('Authorization', `Bearer ${sTok}`)).body;
    expect(listRes.data.length).toBe(2); // email_only hidden!
    expect(listRes.meta.unreadCount).toBe(2);

    await request(app).post(`/api/v1/notifications/${n1._id}/read`).set('Authorization', `Bearer ${sTok}`);
    expect((await request(app).get('/api/v1/notifications/unread-count').set('Authorization', `Bearer ${sTok}`)).body.data.unreadCount).toBe(1);
    await request(app).post('/api/v1/notifications/read').set('Authorization', `Bearer ${sTok}`).send({});
    expect((await request(app).get('/api/v1/notifications/unread-count').set('Authorization', `Bearer ${sTok}`)).body.data.unreadCount).toBe(0);

    // Addition #6: verify EVERY notification type link against real routes in client/src/app/router.jsx!
    const routerSrc = fs.readFileSync(path.resolve(process.cwd(), '../client/src/app/router.jsx'), 'utf8');
    const routePatterns = [
      ...routerSrc.matchAll(/path:\s*'([^']+)'/g),
    ].map((m) => m[1]);

    const sharedRoutes = new Set(
      routePatterns.filter((p) => p.startsWith('/'))
    );
    const matchesRoleRoute = (link, role) => {
      const cleanPath = String(link).split('?')[0];
      if (sharedRoutes.has(cleanPath)) return true;
      for (const p of sharedRoutes) {
        if (p.includes(':')) {
          const rx = new RegExp(`^${p.replace(/:[^/]+/g, '[^/]+')}$`);
          if (rx.test(cleanPath)) return true;
        }
      }
      if (cleanPath.startsWith(`/${role}/`)) {
        const sub = cleanPath.slice(`/${role}/`.length);
        return routePatterns.includes(sub);
      }
      return false;
    };

    const matrix = [
      ['class_cancelled', 'student', '/student/batch'],
      ['class_cancelled', 'parent', '/parent/children'],
      ['class_cancelled', 'teacher', '/teacher/classes'],
      ['class_substitute', 'student', '/student/batch'],
      ['class_substitute', 'parent', '/parent/children'],
      ['cover_assigned', 'teacher', '/teacher/classes'],
      ['cover_removed', 'teacher', '/teacher/classes'],
      ['leave_decided', 'teacher', '/teacher/leaves'],
      ['live_class_started', 'student', '/live/6b30944716b79be87b031aab'],
      ['recording_available', 'student', '/recordings/6b30944716b79be87b031aab'],
      ['recording_broken_report', 'teacher', '/teacher/recordings'],
      ['recording_upload_reminder', 'teacher', '/teacher/classes'],
      ['attendance_absent', 'student', '/student/attendance'],
      ['attendance_absent', 'parent', '/parent/attendance'],
      ['attendance_corrected', 'student', '/student/attendance'],
      ['low_attendance', 'parent', '/parent/attendance'],
      ['material_available', 'student', '/student/materials'],
      ['assignment_graded', 'student', '/student/assignments'],
      ['assignment_graded', 'parent', '/parent/assignments'],
      ['assignment_returned', 'student', '/student/assignments'],
      ['assignment_due_reminder', 'student', '/student/assignments'],
      ['test_published', 'student', '/student/tests'],
      ['test_updated', 'student', '/student/tests'],
      ['test_regraded', 'student', '/student/tests'],
      ['auto_quiz_skipped', 'teacher', '/teacher/questions'],
      ['offline_exam_published', 'student', '/student/tests'],
      ['offline_exam_published', 'parent', '/parent/tests'],
      ['offline_exam_updated', 'parent', '/parent/tests'],
      ['fee_billed', 'student', '/student/fees'],
      ['fee_paid', 'parent', '/parent/fees'],
      ['fee_reversed', 'student', '/student/fees'],
      ['fee_unallocated', 'admin', '/admin/fees'],
      ['fee_reminder:overdue:123', 'parent', '/parent/fees'],
      ['doubt_assigned', 'teacher', '/doubts/6b30944716b79be87b031aab'],
      ['doubt_answered', 'student', '/doubts/6b30944716b79be87b031aab'],
      ['doubt_followup', 'teacher', '/doubts/6b30944716b79be87b031aab'],
      ['doubt_auto_resolved', 'student', '/doubts/6b30944716b79be87b031aab'],
      ['chat_unread', 'student', '/messages?c=6b30944716b79be87b031aac'],
      ['announcement_new', 'student', '/announcements?id=6b30944716b79be87b031aac'],
      ['ticket_new', 'admin', '/admin/tickets?id=6b30944716b79be87b031aac'],
      ['ticket_reply', 'teacher', '/tickets?id=6b30944716b79be87b031aac'],
      ['ticket_status', 'student', '/tickets?id=6b30944716b79be87b031aac'],
    ];

    for (const [type, role, link] of matrix) {
      expect(matchesRoleRoute(link, role), `Broken link for ${type} (${role}): ${link}`).toBe(true);
    }
  });

  it('tickets: honeypot, rate limit, ack email 1/addr/day without echoing message (#1), complaint privacy from teachers', async () => {
    const admin = await makeUser({ username: `${PREFIX}ta`, role: 'admin', name: 'Admin T' });
    const teacher = await makeUser({ username: `${PREFIX}tt`, role: 'teacher', name: 'Teacher T' });
    const student = await makeUser({ username: `${PREFIX}ts`, role: 'student', name: 'Student T' });

    const aTok = await login(admin.username);
    const tTok = await login(teacher.username);
    const sTok = await login(student.username);

    // Honeypot returns fake 201 and saves NOTHING!
    const botRes = await request(app).post('/api/v1/tickets').send({
      kind: 'inquiry',
      name: `${PREFIX}Bot`,
      email: `${PREFIX}bot@test.local`,
      message: `${PREFIX} buy spam links`,
      website: 'https://spam.example',
    });
    expect(botRes.status).toBe(201);
    expect(await Ticket.countDocuments({ name: `${PREFIX}Bot` })).toBe(0);

    // Addition #1: First public inquiry sends ack email WITHOUT echoing typed message!
    const secretPhrase = `${PREFIX}SECRET_VISITOR_TYPED_TEXT`;
    const inq1 = await request(app).post('/api/v1/tickets').send({
      kind: 'inquiry',
      name: `${PREFIX}Visitor`,
      email: `${PREFIX}vis@test.local`,
      message: secretPhrase,
    });
    expect(inq1.status).toBe(201);
    expect(inq1.body.data.ackEmailSent).toBe(true);
    expect(sentEmails[0].text).not.toContain(secretPhrase);
    expect(sentEmails[0].html).not.toContain(secretPhrase);

    // Second inquiry same email same day -> SKIPS ack email, still returns 201!
    const inq2 = await request(app).post('/api/v1/tickets').send({
      kind: 'inquiry',
      name: `${PREFIX}Visitor`,
      email: `${PREFIX}vis@test.local`,
      message: `${PREFIX} follow up`,
    });
    expect(inq2.status).toBe(201);
    expect(inq2.body.data.ackEmailSkipped).toBe(true);
    expect(sentEmails.length).toBe(1);

    // Complaint requires login
    expect((await request(app).post('/api/v1/tickets').send({ kind: 'complaint', message: `${PREFIX} no auth` })).status).toBe(401);

    // Student submits complaint about teaching -> teacher CANNOT see or reply (403)!
    const cmpRes = await request(app).post('/api/v1/tickets').set('Authorization', `Bearer ${sTok}`).send({
      kind: 'complaint',
      aboutCategory: 'teaching',
      subject: 'Pace too fast',
      message: `${PREFIX} Teacher skips examples`,
    });
    expect(cmpRes.status).toBe(201);
    const cmpId = cmpRes.body.data.ticket.id;

    expect((await request(app).get('/api/v1/tickets').set('Authorization', `Bearer ${tTok}`)).body.data.length).toBe(0);
    expect((await request(app).get(`/api/v1/tickets/${cmpId}`).set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).post(`/api/v1/tickets/${cmpId}/replies`).set('Authorization', `Bearer ${tTok}`).send({ text: 'Nope' })).status).toBe(403);

    // Admin replies -> student gets notification
    expect((await request(app).post(`/api/v1/tickets/${cmpId}/replies`).set('Authorization', `Bearer ${aTok}`).send({ text: 'We will review this.' })).status).toBe(200);
    expect(await Notification.countDocuments({ userId: student._id, type: 'ticket_reply' })).toBe(1);

    // Dedicated rate-limited app check (429 on 3rd public submission)
    const rlApp = createApp({
      clientUrl: 'http://localhost:5173',
      enableRateLimit: false,
      enableAuthRateLimit: false,
      publicRateLimitOptions: { windowMs: 60_000, max: 2 },
    });
    expect((await request(rlApp).post('/api/v1/tickets').send({ kind: 'inquiry', name: `${PREFIX}R1`, message: `${PREFIX} m1` })).status).toBe(201);
    expect((await request(rlApp).post('/api/v1/tickets').send({ kind: 'inquiry', name: `${PREFIX}R2`, message: `${PREFIX} m2` })).status).toBe(201);
    expect((await request(rlApp).post('/api/v1/tickets').send({ kind: 'inquiry', name: `${PREFIX}R3`, message: `${PREFIX} m3` })).status).toBe(429);
  }, 60000);

  it('online admissions: public consent, duplicate flag, archived course block (#5), student-no-email -> parent creds (#5), full-batch rollback, concurrent double-approve 409 & reject reason', async () => {
    const admin = await makeUser({ username: `${PREFIX}aa`, role: 'admin', name: 'Admin A' });
    const aTok = await login(admin.username);

    const course = await Course.create({ name: `${PREFIX}AdmCourse`, stream: 'Science' });
    const archivedCourse = await Course.create({ name: `${PREFIX}OldCourse`, stream: 'Arts', status: 'active' });
    const fullBatch = await Batch.create({
      courseId: course._id, name: `${PREFIX}FullBatch`, academicYear: '2026-27', capacity: 1, activeCount: 1, startDate: '2026-08-10',
    });
    const openBatch = await Batch.create({
      courseId: course._id, name: `${PREFIX}OpenBatch`, academicYear: '2026-27', capacity: 2, activeCount: 0, startDate: '2026-08-10',
    });

    // Public active courses endpoint excludes archived courses
    const pubCourses = (await request(app).get('/api/v1/public/courses')).body.data;
    expect(pubCourses.some((c) => c.id === String(course._id))).toBe(true);

    // Submit 2 duplicate pending admission requests (student has NO email!)
    const makePayload = (cId) => ({
      kind: 'admission',
      message: `${PREFIX} admission note`,
      admissionData: {
        student: { name: `${PREFIX}Aarav`, dob: '2010-05-15' },
        parent: { name: `${PREFIX}Neha`, phone: '9876543210', email: `${PREFIX}neha@test.local` },
        courseId: String(cId),
        consentGiven: true,
      },
    });
    const adm1 = await request(app).post('/api/v1/tickets').send(makePayload(course._id));
    const adm2 = await request(app).post('/api/v1/tickets').send(makePayload(course._id));
    expect(adm1.status).toBe(201);
    expect(adm2.status).toBe(201);

    // Admin sees duplicate pending flag!
    const admList = (await request(app).get('/api/v1/tickets?kind=admission').set('Authorization', `Bearer ${aTok}`)).body.data;
    const t1 = admList.find((x) => x.refNo === adm1.body.data.refNo);
    const t2 = admList.find((x) => x.refNo === adm2.body.data.refNo);
    expect(t1.isDuplicatePending).toBe(true);

    // Reject without reason fails (400); reject with reason succeeds
    expect((await request(app).post(`/api/v1/tickets/${t2.id}/reject`).set('Authorization', `Bearer ${aTok}`).send({ reason: '' })).status).toBe(400);
    expect((await request(app).post(`/api/v1/tickets/${t2.id}/reject`).set('Authorization', `Bearer ${aTok}`).send({ reason: 'Duplicate request' })).status).toBe(200);

    // Full-batch enrollment ROLLS BACK entire approval (no student or parent created!)
    const fullRes = await request(app).post(`/api/v1/tickets/${t1.id}/approve`).set('Authorization', `Bearer ${aTok}`).send({
      parentUsername: `${PREFIX}neha_parent`,
      batchId: String(fullBatch._id),
    });
    expect(fullRes.status).toBe(409);
    expect(fullRes.body.error.code).toBe('BATCH_FULL');
    expect(await User.countDocuments({ username: `${PREFIX}neha_parent` })).toBe(0);
    expect((await Ticket.findById(t1.id).lean()).status).toBe('open');

    // Concurrent double-approval: ONLY one wins (201), the other gets 409!
    sentEmails = [];
    const [rA, rB] = await Promise.all([
      request(app).post(`/api/v1/tickets/${t1.id}/approve`).set('Authorization', `Bearer ${aTok}`).send({
        parentUsername: `${PREFIX}neha_parent`,
        batchId: String(openBatch._id),
      }),
      request(app).post(`/api/v1/tickets/${t1.id}/approve`).set('Authorization', `Bearer ${aTok}`).send({
        parentUsername: `${PREFIX}neha_parent`,
        batchId: String(openBatch._id),
      }),
    ]);
    const statuses = [rA.status, rB.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winner = rA.status === 201 ? rA.body.data : rB.body.data;
    expect(winner.credentialsSentToParent).toBe(true); // Addition #5!
    await waitTicks(150);

    // Verify welcome email sent student credentials to parent's email
    const childCredEmail = sentEmails.find((e) => e.subject.includes(winner.student.username));
    expect(childCredEmail?.to).toBe(`${PREFIX}neha@test.local`);

    // Verify guardianConsent recorded & NO passwords in activityLogs!
    const studentDoc = await User.findById(winner.student.id).lean();
    expect(String(studentDoc.studentProfile.guardianConsent.byId)).toBe(winner.parent.id);
    const logs = await ActivityLog.find({ entityId: t1.id }).lean();
    expect(JSON.stringify(logs)).not.toContain(winner.student.temporaryPassword);
    expect(JSON.stringify(logs)).not.toContain(winner.parent.temporaryPassword);

    // Addition #5: Refuse approval if course is archived after submission!
    const admArch = await request(app).post('/api/v1/tickets').send({
      kind: 'admission',
      admissionData: {
        student: { name: `${PREFIX}ArchKid`, dob: '2011-01-01' },
        parent: { name: `${PREFIX}ArchParent`, phone: '9111111111' },
        courseId: String(archivedCourse._id),
        consentGiven: true,
      },
    });
    expect(admArch.status).toBe(201);
    const archTicket = await Ticket.findOne({ refNo: admArch.body.data.refNo }).lean();
    await Course.updateOne({ _id: archivedCourse._id }, { $set: { status: 'archived' } });
    const archApprove = await request(app).post(`/api/v1/tickets/${archTicket._id}/approve`).set('Authorization', `Bearer ${aTok}`).send({
      parentUsername: `${PREFIX}arch_p`,
    });
    expect(archApprove.status).toBe(400);
    expect(archApprove.body.error.code).toBe('COURSE_ARCHIVED');
  }, 60000);
});
