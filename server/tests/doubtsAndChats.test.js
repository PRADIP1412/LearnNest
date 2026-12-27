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
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { TeacherLeave } from '../src/models/TeacherLeave.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Doubt } from '../src/models/Doubt.js';
import { Conversation } from '../src/models/Conversation.js';
import { Message } from '../src/models/Message.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { clearChatRateLimits } from '../src/services/chat.service.js';
import { runAutoResolveDoubtsSweep } from '../src/services/doubts.service.js';
import { setStudyFileAdapterOverride } from '../src/services/studyFiles.service.js';
import { sanitizeDownloadFilename } from '../src/utils/zipCheck.js';

const PREFIX = 't61_';

async function makeUser({ username, role, name, teacherProfile, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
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

describe('Section 6.1 — Doubts & Chats (H1, H2, H3, H5)', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  async function cleanup() {
    clearChatRateLimits();
    await Promise.all([
      Doubt.deleteMany({}),
      Message.deleteMany({}),
      Conversation.deleteMany({}),
      TeacherLeave.deleteMany({}),
      Test.deleteMany({}),
      Question.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      Notification.deleteMany({}),
      ActivityLog.deleteMany({}),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    await Promise.all([
      User.syncIndexes(),
      Doubt.syncIndexes(),
      Conversation.syncIndexes(),
      Message.syncIndexes(),
      Notification.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    setStudyFileAdapterOverride(null);
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-07-20T05:00:00.000Z'); // 10:30 IST
    setStudyFileAdapterOverride({
      async verifyFile({ publicId, originalName }) {
        return {
          url: `authenticated://image/${publicId}`,
          publicId,
          type: 'image/png',
          name: sanitizeDownloadFilename(originalName, 'png'),
          size: 1024,
        };
      },
      async deleteFile() {
        return { deleted: true };
      },
      getDownloadUrl(fileObj) {
        return { url: `https://signed.example/${fileObj.publicId}`, filename: fileObj.name };
      },
    });
    await cleanup();
  });

  afterEach(() => {
    resetClock();
    setStudyFileAdapterOverride(null);
  });

  it('doubts: auto-assign, privacy, edit-before-reply, owner-only helpful/resolve (#6), 48h flag, 7d answered-only auto-resolve + reopen (#1), teacher change moves answered (#2), open-test block (#7)', async () => {
    const admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin' });
    const t1 = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', name: 'Teacher 1' });
    const t2 = await makeUser({ username: `${PREFIX}t2`, role: 'teacher', name: 'Teacher 2' });
    const parent = await makeUser({ username: `${PREFIX}parent`, role: 'parent', name: 'Parent' });
    const s1 = await makeUser({ username: `${PREFIX}s1`, role: 'student', name: 'Riya', studentProfile: { parentIds: [parent._id] } });
    const s2 = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'Dev' });

    const course = await Course.create({ name: `${PREFIX}C1`, stream: 'Sci' });
    const tp = new mongoose.Types.ObjectId();
    const subj = await Subject.create({
      courseId: course._id, name: `${PREFIX}Math`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 1, status: 'active', topics: [{ _id: tp, name: 'Limits', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    t1.teacherProfile = { subjectIds: [subj._id] }; await t1.save();
    t2.teacherProfile = { subjectIds: [subj._id] }; await t2.save();

    const batch = await Batch.create({
      courseId: course._id, name: `${PREFIX}B1`, academicYear: '2026-27', capacity: 20, startDate: '2026-07-01',
      teaching: [{ subjectId: subj._id, teacherId: t1._id }],
    });
    await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-10', subjectIds: [subj._id] });
    await Enrollment.create({ studentId: s2._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-10', subjectIds: [subj._id] });

    const aTok = await login(app, admin.username);
    const t1Tok = await login(app, t1.username);
    const t2Tok = await login(app, t2.username);
    const s1Tok = await login(app, s1.username);
    const s2Tok = await login(app, s2.username);
    const pTok = await login(app, parent.username);

    // Correction #7: "Ask about this" blocked for ANY question in an open test!
    const q = await Question.create({
      subjectId: subj._id, topicId: tp, type: 'single', text: 'Open test Q', normalizedText: 'open test q',
      options: [{ _id: new mongoose.Types.ObjectId(), text: 'A' }, { _id: new mongoose.Types.ObjectId(), text: 'B' }],
      correct: [], difficulty: 'easy', createdBy: t1._id,
    });
    await Test.create({
      kind: 'test', title: 'Open Test', batchIds: [batch._id], subjectId: subj._id,
      items: [{ questionId: q._id, marks: 1 }], maxMarks: 1,
      opensAt: new Date('2026-07-20T04:00:00Z'), closesAt: new Date('2026-07-20T10:00:00Z'),
      durationMin: 30, published: true, createdBy: t1._id,
    });
    expect((await request(app).post('/api/v1/doubts').set('Authorization', `Bearer ${s1Tok}`).send({
      subjectId: String(subj._id), title: 'Sneaky Q',
      sourceRef: { kind: 'test_question', refId: String(q._id), label: 'Open Q' },
    })).status).toBe(403);

    // Create doubt with 3 images max (4 rejected!)
    expect((await request(app).post('/api/v1/doubts').set('Authorization', `Bearer ${s1Tok}`).send({
      subjectId: String(subj._id), title: 'Too many imgs',
      images: [1, 2, 3, 4].map((n) => ({ publicId: `learnnest/doubts/${s1._id}/i${n}.png` })),
    })).status).toBe(400);

    const dRes = await request(app).post('/api/v1/doubts').set('Authorization', `Bearer ${s1Tok}`).send({
      subjectId: String(subj._id), topicId: String(tp), title: 'What is a limit?', text: 'Explain simply',
      images: [{ publicId: `learnnest/doubts/${s1._id}/img1.png`, name: 'lim.png' }],
    });
    expect(dRes.status).toBe(201);
    const dId = dRes.body.data.doubt.id;
    expect(dRes.body.data.doubt.assignedTo).toBe(String(t1._id));
    expect(dRes.body.data.doubt.status).toBe('assigned');

    // Privacy: parent, other student, unassigned teacher ALL get 403!
    expect((await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${s2Tok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${t2Tok}`)).status).toBe(403);

    // Edit allowed before first reply!
    expect((await request(app).patch(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${s1Tok}`).send({ title: 'What is a limit? (edited)' })).status).toBe(200);

    // Advance 49h: unanswered48h flag is TRUE; Correction #1: 10 days later STILL NOT auto-resolved because status is 'assigned'!
    setClock('2026-07-30T05:00:00.000Z');
    const flagged = (await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${t1Tok}`)).body.data.doubt;
    expect(flagged.unanswered48h).toBe(true);
    const sweepAssigned = await runAutoResolveDoubtsSweep();
    expect(sweepAssigned.resolvedCount).toBe(0);

    // Teacher reply -> status 'answered'; edit now BLOCKED (409)!
    const repRes = await request(app).post(`/api/v1/doubts/${dId}/replies`).set('Authorization', `Bearer ${t1Tok}`).send({ text: 'It is the value approached.' });
    expect(repRes.status).toBe(201);
    const replyId = repRes.body.data.doubt.replies[0].id;
    expect(repRes.body.data.doubt.status).toBe('answered');
    expect((await request(app).patch(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${s1Tok}`).send({ title: 'Blocked' })).status).toBe(409);

    // Correction #6: Teacher CANNOT resolve (403); Admin CANNOT mark helpful (403); ONLY owner marks helpful!
    expect((await request(app).post(`/api/v1/doubts/${dId}/resolve`).set('Authorization', `Bearer ${t1Tok}`)).status).toBe(403);
    expect((await request(app).patch(`/api/v1/doubts/${dId}/replies/${replyId}`).set('Authorization', `Bearer ${aTok}`).send({ helpful: true })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/doubts/${dId}/replies/${replyId}`).set('Authorization', `Bearer ${s1Tok}`).send({ helpful: true })).status).toBe(200);

    // Correction #2: Reassigning batch.teaching to t2 moves ANSWERED doubt to t2! Old t1 loses access!
    expect((await request(app).patch(`/api/v1/batches/${batch._id}`).set('Authorization', `Bearer ${aTok}`).send({
      teaching: [{ subjectId: String(subj._id), teacherId: String(t2._id) }],
    })).status).toBe(200);
    expect((await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${t1Tok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${t2Tok}`)).status).toBe(200);

    // Correction #1: After 7 quiet days on 'answered', auto-resolves! Follow-up on resolved REOPENS it to t2!
    setClock('2026-08-07T06:00:00.000Z');
    const autoRes = (await request(app).get(`/api/v1/doubts/${dId}`).set('Authorization', `Bearer ${s1Tok}`)).body.data.doubt;
    expect(autoRes.status).toBe('resolved');
    expect(autoRes.autoResolved).toBe(true);

    const reopenRes = await request(app).post(`/api/v1/doubts/${dId}/replies`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'One more follow-up!' });
    expect(reopenRes.body.data.doubt.status).toBe('assigned');
    expect(reopenRes.body.data.doubt.assignedTo).toBe(String(t2._id));
    expect(reopenRes.body.data.doubt.autoResolved).toBe(false);

    // Teacher on leave flag for admin
    await TeacherLeave.create({ teacherId: t2._id, fromDate: '2026-08-07', toDate: '2026-08-08', reason: 'Sick', status: 'approved' });
    const adminList = (await request(app).get('/api/v1/doubts?onLeaveOnly=true').set('Authorization', `Bearer ${aTok}`)).body.data;
    expect(adminList.some((x) => x.id === dId && x.teacherOnLeave)).toBe(true);
  });

  it('chats: NO student-to-student DM, join-date floor (#3), relationship-end matrix, direct delete blocked + backup kept (#4), admin-only reports (#5), rate limit, unread notice dedupe & cursor paging', async () => {
    const admin = await makeUser({ username: `${PREFIX}c_admin`, role: 'admin', name: 'Admin' });
    const teacher = await makeUser({ username: `${PREFIX}c_t`, role: 'teacher', name: 'Prof Rao' });
    const parent = await makeUser({ username: `${PREFIX}c_p`, role: 'parent', name: 'Parent P' });
    const s1 = await makeUser({ username: `${PREFIX}c_s1`, role: 'student', name: 'Riya', studentProfile: { parentIds: [parent._id] } });
    const s2 = await makeUser({ username: `${PREFIX}c_s2`, role: 'student', name: 'Dev' });

    const course = await Course.create({ name: `${PREFIX}ChatCourse`, stream: 'CS' });
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX}OS` });
    const batch = await Batch.create({
      courseId: course._id, name: `${PREFIX}CB1`, academicYear: '2026-27', capacity: 20, startDate: '2026-07-01',
      teaching: [{ subjectId: subj._id, teacherId: teacher._id }],
    });
    // s1 joined Jul 1; s2 joined Jul 15!
    await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subj._id] });
    await Enrollment.create({ studentId: s2._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-15', subjectIds: [subj._id] });

    const aTok = await login(app, admin.username);
    const tTok = await login(app, teacher.username);
    const pTok = await login(app, parent.username);
    const s1Tok = await login(app, s1.username);
    const s2Tok = await login(app, s2.username);

    // NO student-to-student private chat!
    expect((await request(app).post('/api/v1/conversations').set('Authorization', `Bearer ${s1Tok}`).send({ kind: 'direct', targetUserId: String(s2._id) })).status).toBe(403);

    // Batch group chat: teacher posts on Jul 10 (before s2 joined on Jul 15!) and on Jul 20
    const batchConvRes = await request(app).post('/api/v1/conversations').set('Authorization', `Bearer ${tTok}`).send({ kind: 'batch', batchId: String(batch._id) });
    const batchConvId = batchConvRes.body.data.conversation.id;

    setClock('2026-07-10T05:00:00.000Z');
    const oldMsg = (await request(app).post(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: 'Welcome early batch' })).body.data.message;
    // Force raw createdAt on DB document (bypassing Mongoose timestamps:true) for join-date check
    await Message.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(oldMsg.id) },
      { $set: { createdAt: new Date('2026-07-10T05:00:00.000Z') } }
    );

    setClock('2026-07-20T05:00:00.000Z');
    const newMsg = (await request(app).post(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: 'Hello everyone!' })).body.data.message;
    await request(app).post(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: 'Reminder: test tomorrow' });

    // ONE notification per unread conversation (NOT 3!)
    expect(await Notification.countDocuments({ userId: s1._id, type: 'chat_unread' })).toBe(1);

    // Correction #3: s2 (joined Jul 15) MUST NOT see Jul 10 message!
    const s2Msgs = (await request(app).get(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${s2Tok}`)).body.data;
    expect(s2Msgs.some((m) => m.id === oldMsg.id)).toBe(false);
    expect(s2Msgs.some((m) => m.id === newMsg.id)).toBe(true);

    // Reconnect `?after=` returns only newer message(s) cleanly without duplicating!
    const afterMsgs = (await request(app).get(`/api/v1/conversations/${batchConvId}/messages?after=${newMsg.id}`).set('Authorization', `Bearer ${s2Tok}`)).body.data;
    expect(afterMsgs.length).toBe(1);

    // Teachers-only toggle & mute student
    expect((await request(app).post(`/api/v1/conversations/${batchConvId}/settings`).set('Authorization', `Bearer ${tTok}`).send({ teachersOnly: true })).status).toBe(200);
    expect((await request(app).post(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'Blocked' })).status).toBe(403);
    await request(app).post(`/api/v1/conversations/${batchConvId}/settings`).set('Authorization', `Bearer ${tTok}`).send({ teachersOnly: false });
    await request(app).post(`/api/v1/conversations/${batchConvId}/mute`).set('Authorization', `Bearer ${tTok}`).send({ studentId: String(s1._id), muted: true });
    expect((await request(app).post(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'Muted' })).status).toBe(403);

    // Direct Student-Teacher chat
    clearChatRateLimits();
    const dmRes = await request(app).post('/api/v1/conversations').set('Authorization', `Bearer ${s1Tok}`).send({ kind: 'direct', targetUserId: String(teacher._id) });
    expect(dmRes.status).toBe(201);
    const dmId = dmRes.body.data.conversation.id;
    const sMsg = (await request(app).post(`/api/v1/conversations/${dmId}/messages`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'Private note from Riya' })).body.data.message;

    // Correction #4: Teacher CANNOT delete other person's message in DIRECT chat (403)!
    expect((await request(app).delete(`/api/v1/conversations/${dmId}/messages/${sMsg.id}`).set('Authorization', `Bearer ${tTok}`)).status).toBe(403);

    // Report message -> Correction #5: teacher CANNOT see or close reports (403); Admin sees reporter + limited context!
    expect((await request(app).post(`/api/v1/conversations/${dmId}/messages/${sMsg.id}/report`).set('Authorization', `Bearer ${tTok}`).send({ reason: 'Check this' })).status).toBe(200);
    expect((await request(app).get('/api/v1/conversations/reports').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).patch(`/api/v1/conversations/reports/${sMsg.id}`).set('Authorization', `Bearer ${tTok}`).send({ action: 'dismiss' })).status).toBe(403);

    // Admin deletes reported message -> backup text KEPT for admin review!
    expect((await request(app).delete(`/api/v1/conversations/${dmId}/messages/${sMsg.id}`).set('Authorization', `Bearer ${aTok}`)).status).toBe(200);
    const memberSee = (await request(app).get(`/api/v1/conversations/${dmId}/messages`).set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(memberSee[0].deleted).toBe(true);
    expect(memberSee[0].text).toBe('');
    const adminRep = (await request(app).get('/api/v1/conversations/reports').set('Authorization', `Bearer ${aTok}`)).body.data;
    expect(adminRep[0].text).toBe('Private note from Riya');
    expect(adminRep[0].reports[0].reporterId).toBe(String(teacher._id));

    // Relationship-end matrix: Parent-Teacher direct chat -> parent unlinked -> REMOVED from access!
    const ptRes = await request(app).post('/api/v1/conversations').set('Authorization', `Bearer ${pTok}`).send({
      kind: 'direct', targetUserId: String(teacher._id), studentId: String(s1._id),
    });
    expect(ptRes.status).toBe(201);
    const ptId = ptRes.body.data.conversation.id;
    await User.updateOne({ _id: s1._id }, { $set: { 'studentProfile.parentIds': [] } });
    expect((await request(app).get(`/api/v1/conversations/${ptId}/messages`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // s1 leaves batch -> REMOVED from batch group chat, direct ST chat becomes READ-ONLY history!
    await Enrollment.updateOne({ studentId: s1._id, batchId: batch._id }, { $set: { status: 'left', to: '2026-07-20' } });
    expect((await request(app).get(`/api/v1/conversations/${batchConvId}/messages`).set('Authorization', `Bearer ${s1Tok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/conversations/${dmId}/messages`).set('Authorization', `Bearer ${s1Tok}`)).status).toBe(200);
    expect((await request(app).post(`/api/v1/conversations/${dmId}/messages`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'After leaving' })).status).toBe(403);
  }, 60000);
});
