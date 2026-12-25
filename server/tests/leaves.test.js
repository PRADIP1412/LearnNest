import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Event } from '../src/models/Event.js';
import { Lecture } from '../src/models/Lecture.js';
import { TeacherLeave } from '../src/models/TeacherLeave.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { ensureLecturesForBatch } from '../src/services/schedule.service.js';

const PREFIX = 't24_';

async function makeUser({ username, role, name, email, notificationPrefs, teacherProfile, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    email,
    notificationPrefs,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    teacherProfile,
    studentProfile,
  });
}

async function login(app, username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 2.4 — Teacher leave, substitutes, concurrency & workload', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

  async function cleanup() {
    await Promise.all([
      Notification.deleteMany({}),
      TeacherLeave.deleteMany({}),
      Lecture.deleteMany({}),
      Event.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      ActivityLog.deleteMany({}),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    await Promise.all([
      User.syncIndexes(),
      Course.syncIndexes(),
      Subject.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      Event.syncIndexes(),
      Lecture.syncIndexes(),
      TeacherLeave.syncIndexes(),
      Notification.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    // Monday 2026-06-08 09:00 IST (03:30 UTC)
    setClock('2026-06-08T03:30:00.000Z');
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 24' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
  });

  it('validates leave dates (past blocked for teacher, allowed for admin), 60-day cap, overlap, conditional approve/reject race, affected classes preview & reason privacy', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const t1 = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', name: 'Primary', teacherProfile: { subjectIds: [phy._id] } });
    const t2 = await makeUser({ username: `${PREFIX}t2`, role: 'teacher', name: 'Other', teacherProfile: { subjectIds: [phy._id] } });
    const s = await makeUser({ username: `${PREFIX}s1`, role: 'student' });

    await Batch.create({
      courseId: course._id,
      name: 'B1',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      teaching: [{ subjectId: phy._id, teacherId: t1._id }],
      slots: [{ day: 3, startMin: 600, endMin: 660, subjectId: phy._id, validFrom: '2026-06-08', validTo: null }], // Wed (NOT generated yet!)
    });

    const t1Tok = await login(app, t1.username);
    const t2Tok = await login(app, t2.username);
    const sTok = await login(app, s.username);

    // Teacher cannot apply for past leave
    expect((await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${t1Tok}`).send({ fromDate: '2026-06-07', toDate: '2026-06-07', reason: 'Sick' })).status).toBe(400);

    // Admin CAN record past leave
    expect((await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${adminToken}`).send({ teacherId: String(t1._id), fromDate: '2026-06-05', toDate: '2026-06-05', reason: 'Past sick' })).status).toBe(201);

    // >60 days rejected
    expect((await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${t1Tok}`).send({ fromDate: '2026-06-08', toDate: '2026-09-01', reason: 'Long' })).status).toBe(400);

    // Valid apply including un-generated Wed slot -> affectedClasses includes projected Wed!
    const appRes = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${t1Tok}`)
      .send({ fromDate: '2026-06-09', toDate: '2026-06-11', reason: 'PRIVATE MEDICAL REASON' });
    expect(appRes.status).toBe(201);
    const leaveId = appRes.body.data.leave.id;
    expect(appRes.body.data.affectedClasses.some((c) => c.date === '2026-06-10' && c.kind === 'projected')).toBe(true);

    // Overlap blocked
    expect((await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${t1Tok}`).send({ fromDate: '2026-06-10', toDate: '2026-06-12', reason: 'Dup' })).status).toBe(409);

    // Reason private: other teacher & student blocked 403!
    expect((await request(app).get(`/api/v1/leaves/${leaveId}`).set('Authorization', `Bearer ${t2Tok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/leaves/${leaveId}`).set('Authorization', `Bearer ${sTok}`)).status).toBe(403);

    // Concurrent approve + reject race: conditional update means EXACTLY 1 wins!
    const [d1, d2] = await Promise.all([
      request(app).patch(`/api/v1/leaves/${leaveId}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'approve' }),
      request(app).patch(`/api/v1/leaves/${leaveId}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'reject' }),
    ]);
    expect([d1.status, d2.status].sort()).toEqual([200, 409]);
  });

  it('prevents two admins assigning the same substitute to overlapping classes at once (scheduleLockSeq race)', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const tA = await makeUser({ username: `${PREFIX}ra`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const tB = await makeUser({ username: `${PREFIX}rb`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const sub = await makeUser({ username: `${PREFIX}rsub`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });

    const b1 = await Batch.create({ courseId: course._id, name: 'R1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: phy._id, teacherId: tA._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'R2', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: phy._id, teacherId: tB._id }] });

    const l1 = await Lecture.create({ batchId: b1._id, subjectId: phy._id, teacherId: tA._id, isExtra: true, date: '2026-06-10', startMin: 600, endMin: 660, startAt: new Date('2026-06-10T04:30:00Z'), endAt: new Date('2026-06-10T05:30:00Z'), status: 'scheduled' });
    const l2 = await Lecture.create({ batchId: b2._id, subjectId: phy._id, teacherId: tB._id, isExtra: true, date: '2026-06-10', startMin: 600, endMin: 660, startAt: new Date('2026-06-10T04:30:00Z'), endAt: new Date('2026-06-10T05:30:00Z'), status: 'scheduled' });

    const [r1, r2] = await Promise.all([
      request(app).post(`/api/v1/lectures/${l1._id}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'assign_substitute', substituteTeacherId: String(sub._id) }),
      request(app).post(`/api/v1/lectures/${l2._id}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'assign_substitute', substituteTeacherId: String(sub._id) }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });

  it('handles needs-cover, forecast deduction, sub-only coverage/roster scope (48h rule), A->B->A versioned notifications, leave cancel restore & deactivation guards', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({
      courseId: course._id,
      name: 'Data Mining',
      units: [{ title: 'U1', order: 0, status: 'active', topics: [{ name: 'T1', order: 0, estimatedClasses: 2, status: 'active' }] }],
    });
    const otherSubj = await Subject.create({ courseId: course._id, name: 'Big Data' });
    const topicId = dm.units[0].topics[0]._id;

    const primary = await makeUser({ username: `${PREFIX}prim`, role: 'teacher', name: 'Primary', teacherProfile: { subjectIds: [dm._id] } });
    const subA = await makeUser({ username: `${PREFIX}suba`, role: 'teacher', name: 'Sub A', teacherProfile: { subjectIds: [dm._id] } });
    const subB = await makeUser({ username: `${PREFIX}subb`, role: 'teacher', name: 'Sub B', teacherProfile: { subjectIds: [dm._id] } });
    const parent = await makeUser({ username: `${PREFIX}par`, role: 'parent' });
    const sTaking = await makeUser({ username: `${PREFIX}st1`, role: 'student', name: 'Taking', studentProfile: { parentIds: [parent._id] } });
    const sNotTaking = await makeUser({ username: `${PREFIX}st2`, role: 'student', name: 'Not Taking' });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'DM-Batch',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      endDate: '2026-06-15',
      teaching: [{ subjectId: dm._id, teacherId: primary._id }],
      slots: [
        { day: 3, startMin: 600, endMin: 660, subjectId: dm._id, validFrom: '2026-06-08', validTo: null }, // Wed Jun 10
      ],
    });
    await Enrollment.create({ studentId: sTaking._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-08', subjectIds: [] });
    await Enrollment.create({ studentId: sNotTaking._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-08', subjectIds: [otherSubj._id] });

    const primTok = await login(app, primary.username);
    const subATok = await login(app, subA.username);
    const sTok = await login(app, sTaking.username);

    // Approve primary leave covering Wed Jun 10 (NOT materialized yet!)
    const lvRes = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teacherId: String(primary._id), fromDate: '2026-06-10', toDate: '2026-06-10', reason: 'SECRET PERSONAL REASON', autoApprove: true });
    expect(lvRes.status).toBe(201);
    const leaveId = lvRes.body.data.leave.id;

    // Forecast excludes ungenerated leave day and reports needsCoverCount=1!
    const prog = await request(app).get(`/api/v1/batches/${batch._id}/progress`).set('Authorization', `Bearer ${adminToken}`);
    expect(prog.body.data.progress.subjects[0].forecast.needsCoverCount).toBe(1);
    expect(prog.body.data.progress.subjects[0].forecast.availableSlots).toBe(0);

    // Needs-cover lists the projected Wed class
    const nc1 = await request(app).get('/api/v1/lectures/needs-cover').set('Authorization', `Bearer ${adminToken}`);
    expect(nc1.body.data.needsCover).toHaveLength(1);
    const wedItem = nc1.body.data.needsCover[0];

    // Cannot self-substitute via bulk -> fails per-item cleanly
    const selfRes = await request(app)
      .post('/api/v1/lectures/cover/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ items: [{ batchId: wedItem.batchId, slotId: wedItem.slotId, date: wedItem.date, action: 'assign_substitute', substituteTeacherId: String(primary._id) }] });
    expect(selfRes.body.data.results[0].ok).toBe(false);
    expect(selfRes.body.data.results[0].error.code).toBe('CANNOT_SELF_SUBSTITUTE');

    // Assign Sub A -> Sub B -> Sub A (verifies coverVersion dedupe keys notify each change!)
    const assignA1 = await request(app)
      .post('/api/v1/lectures/cover/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ items: [{ batchId: wedItem.batchId, slotId: wedItem.slotId, date: wedItem.date, action: 'assign_substitute', substituteTeacherId: String(subA._id) }] });
    expect(assignA1.body.data.results[0].ok).toBe(true);
    const wedLecId = assignA1.body.data.results[0].lectureId;

    await request(app).post(`/api/v1/lectures/${wedLecId}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'assign_substitute', substituteTeacherId: String(subB._id) });
    await request(app).post(`/api/v1/lectures/${wedLecId}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'assign_substitute', substituteTeacherId: String(subA._id) });
    const subANotifs = await Notification.countDocuments({ userId: subA._id, type: 'cover_assigned' });
    expect(subANotifs).toBe(2);

    // NO leave reason leaked to substitute, student, or parent notifications!
    const allNotifs = await Notification.find({}).lean();
    expect(JSON.stringify(allNotifs)).not.toContain('SECRET PERSONAL REASON');
    expect(await Notification.countDocuments({ userId: sTaking._id, type: 'class_substitute' })).toBeGreaterThanOrEqual(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'class_substitute' })).toBeGreaterThanOrEqual(1);

    // Student sees substitute name only
    const sLec = await request(app).get(`/api/v1/lectures/${wedLecId}`).set('Authorization', `Bearer ${sTok}`);
    expect(sLec.body.data.lecture.substituteTeacherName).toBe('Sub A');

    // Block deactivating Sub A or removing DM qualification while future sub duty exists!
    expect((await request(app).patch(`/api/v1/users/${subA._id}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'inactive' })).status).toBe(409);
    expect((await request(app).patch(`/api/v1/users/${subA._id}`).set('Authorization', `Bearer ${adminToken}`).send({ teacherProfile: { subjectIds: [] } })).status).toBe(409);

    // Sub A roster includes ONLY taking student (NOT sNotTaking)
    const roster = await request(app).get(`/api/v1/lectures/${wedLecId}/students`).set('Authorization', `Bearer ${subATok}`);
    expect(roster.status).toBe(200);
    expect(roster.body.data.students).toHaveLength(1);
    expect(roster.body.data.students[0].studentId).toBe(String(sTaking._id));

    // Sub A can read progress ONLY for DM (not batch detail)
    expect((await request(app).get(`/api/v1/batches/${batch._id}/progress?subjectId=${dm._id}`).set('Authorization', `Bearer ${subATok}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/batches/${batch._id}`).set('Authorization', `Bearer ${subATok}`)).status).toBe(403);

    // Advance to Wed Jun 10 10:15 IST -> ONLY Sub A (not primary!) can log coverage
    setClock('2026-06-10T04:45:00.000Z');
    expect((await request(app).put(`/api/v1/lectures/${wedLecId}/coverage`).set('Authorization', `Bearer ${primTok}`).send({ topics: [{ topicId: String(topicId), status: 'completed' }] })).status).toBe(403);
    expect((await request(app).put(`/api/v1/lectures/${wedLecId}/coverage`).set('Authorization', `Bearer ${subATok}`).send({ topics: [{ topicId: String(topicId), status: 'completed' }] })).status).toBe(200);

    // Logged class cannot change substitute!
    expect((await request(app).post(`/api/v1/lectures/${wedLecId}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'remove_substitute' })).status).toBe(400);

    // After logged + 48h past endAt -> substitute roster access expires!
    setClock('2026-06-13T06:00:00.000Z');
    expect((await request(app).get(`/api/v1/lectures/${wedLecId}/students`).set('Authorization', `Bearer ${subATok}`)).status).toBe(403);

    // Workload check
    const wl = await request(app).get(`/api/v1/teachers/${primary._id}/workload?fromDate=2026-06-08&toDate=2026-06-14`).set('Authorization', `Bearer ${primTok}`);
    expect(wl.status).toBe(200);
    expect(wl.body.data.workload.weeklyClasses).toBe(1);
    expect(wl.body.data.workload.leaveDays).toBe(1);
    expect(leaveId).toBeTruthy();
  });

  it('handles cancelledByLeaveId selective restore, startedUnloggedDuringLeave, activityLogs, and leave auto-cancel on deactivation', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({ courseId: course._id, name: 'Data Mining' });
    const primary = await makeUser({ username: `${PREFIX}prim2`, role: 'teacher', name: 'Primary 2', teacherProfile: { subjectIds: [dm._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'DM-Batch-2',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      endDate: '2026-06-30',
      teaching: [{ subjectId: dm._id, teacherId: primary._id }],
      slots: [
        { day: 3, startMin: 600, endMin: 660, subjectId: dm._id, validFrom: '2026-06-08', validTo: null },
      ],
    });

    // Cancel from cover screen -> cancelledByLeaveId -> holiday delete never restores -> leave cancel with restore DOES restore!
    await ensureLecturesForBatch(batch._id, '2026-06-17');
    const nextLv = await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${adminToken}`).send({ teacherId: String(primary._id), fromDate: '2026-06-17', toDate: '2026-06-17', reason: 'Travel', autoApprove: true });
    setClock('2026-06-15T04:00:00.000Z');
    const futureLec = await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: primary._id, isExtra: true, date: '2026-06-17', startMin: 840, endMin: 900, startAt: new Date('2026-06-17T08:30:00Z'), endAt: new Date('2026-06-17T09:30:00Z'), status: 'scheduled' });
    await request(app).post(`/api/v1/lectures/${futureLec._id}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', reason: 'No sub' });
    expect(String((await Lecture.findById(futureLec._id).lean()).cancelledByLeaveId)).toBe(nextLv.body.data.leave.id);

    const hol = await request(app).post('/api/v1/events').set('Authorization', `Bearer ${adminToken}`).send({ title: 'Hol', kind: 'holiday', fromDate: '2026-06-17', toDate: '2026-06-17' });
    await request(app).delete(`/api/v1/events/${hol.body.data.event.id}`).set('Authorization', `Bearer ${adminToken}`);
    expect((await Lecture.findById(futureLec._id).lean()).status).toBe('cancelled'); // Holiday delete NEVER restored leave-cancelled!

    const cancelLv = await request(app).patch(`/api/v1/leaves/${nextLv.body.data.leave.id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', restoreCancelledClasses: true });
    expect(cancelLv.status).toBe(200);
    expect(cancelLv.body.data.restoredClasses).toHaveLength(1);
    expect((await Lecture.findById(futureLec._id).lean()).status).toBe('scheduled');

    // Addition #3: started unlogged class during leave appears separately from needsCover
    const startedLv = await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${adminToken}`).send({ teacherId: String(primary._id), fromDate: '2026-06-18', toDate: '2026-06-18', reason: 'Fever', autoApprove: true });
    await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: primary._id, isExtra: true, date: '2026-06-18', startMin: 600, endMin: 660, startAt: new Date('2026-06-18T04:30:00Z'), endAt: new Date('2026-06-18T05:30:00Z'), status: 'scheduled' });
    setClock('2026-06-18T04:45:00.000Z'); // 10:15 IST (started, unlogged)
    const ncStarted = await request(app).get('/api/v1/lectures/needs-cover?fromDate=2026-06-18&toDate=2026-06-18').set('Authorization', `Bearer ${adminToken}`);
    expect(ncStarted.body.data.needsCover).toHaveLength(0);
    expect(ncStarted.body.data.startedUnloggedDuringLeave).toHaveLength(1);

    // Addition #14: leave & cover actions recorded in activityLogs
    const leaveLogs = await ActivityLog.countDocuments({ entity: 'teacherLeaves' });
    const coverLogs = await ActivityLog.countDocuments({ action: { $regex: '^lecture\\.(substitute_|cover_)' } });
    expect(leaveLogs).toBeGreaterThanOrEqual(2);
    expect(coverLogs).toBeGreaterThanOrEqual(1);
    expect(startedLv.status).toBe(201);

    // Addition #10: deactivating a teacher with NO sub duties cancels pending & future approved leaves
    const freeT = await makeUser({ username: `${PREFIX}freet`, role: 'teacher', name: 'Free T', teacherProfile: { subjectIds: [] } });
    const pendLv = await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${adminToken}`).send({ teacherId: String(freeT._id), fromDate: '2026-06-25', toDate: '2026-06-25', reason: 'Personal' });
    const futAppLv = await request(app).post('/api/v1/leaves').set('Authorization', `Bearer ${adminToken}`).send({ teacherId: String(freeT._id), fromDate: '2026-06-28', toDate: '2026-06-28', reason: 'Trip', autoApprove: true });
    expect((await request(app).patch(`/api/v1/users/${freeT._id}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'inactive' })).status).toBe(200);
    expect((await TeacherLeave.findById(pendLv.body.data.leave.id).lean()).status).toBe('cancelled');
    expect((await TeacherLeave.findById(futAppLv.body.data.leave.id).lean()).status).toBe('cancelled');
  });
});
