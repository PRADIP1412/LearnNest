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
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Bookmark } from '../src/models/Bookmark.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { setStudyFileAdapterOverride } from '../src/services/studyFiles.service.js';
import {
  gradeAttemptPure,
  runAutoSubmitAttemptsSweep,
} from '../src/services/tests.service.js';
import { sanitizeDownloadFilename } from '../src/utils/zipCheck.js';

const PREFIX = 't52_';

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

describe('Section 5.2 — Question bank, CSV import, tests, attempts, regrade & zero-leak bookmarks', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let deletedIds;
  let admin;
  let adminTok;

  async function cleanup() {
    await Promise.all([
      Bookmark.deleteMany({}),
      Attempt.deleteMany({}),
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
      Course.syncIndexes(),
      Subject.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      Question.syncIndexes(),
      Test.syncIndexes(),
      Attempt.syncIndexes(),
      Bookmark.syncIndexes(),
      Notification.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    setStudyFileAdapterOverride(null);
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-07-10T04:00:00.000Z'); // 09:30 IST
    deletedIds = [];
    setStudyFileAdapterOverride({
      async verifyFile({ publicId, originalName }) {
        return {
          url: `authenticated://image/${publicId}`,
          publicId,
          type: 'image/png',
          name: sanitizeDownloadFilename(originalName, 'png'),
          size: 2048,
        };
      },
      async deleteFile(fileObj) {
        deletedIds.push(fileObj.publicId);
        return { deleted: true };
      },
      getDownloadUrl(fileObj, { ttlSec }) {
        return {
          url: `https://signed.example/${fileObj.publicId}?ttl=${ttlSec}`,
          filename: fileObj.name,
          expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
        };
      },
    });
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Test Admin' });
    adminTok = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
    setStudyFileAdapterOverride(null);
  });

  it('pure scoring: exact integer hundredths, multiple exact-match, negative cap, floor at 0, voided & all-voided notScored (#1)', () => {
    const q1 = new mongoose.Types.ObjectId();
    const q2 = new mongoose.Types.ObjectId();
    const q3 = new mongoose.Types.ObjectId();
    const o1a = new mongoose.Types.ObjectId();
    const o1b = new mongoose.Types.ObjectId();
    const o2a = new mongoose.Types.ObjectId();
    const o2b = new mongoose.Types.ObjectId();
    const o2c = new mongoose.Types.ObjectId();
    const o3a = new mongoose.Types.ObjectId();
    const o3b = new mongoose.Types.ObjectId();
    const tid = new mongoose.Types.ObjectId();

    const qMap = new Map([
      [String(q1), { _id: q1, topicId: tid, type: 'single', correct: [o1a] }],
      [String(q2), { _id: q2, topicId: tid, type: 'multiple', correct: [o2a, o2b] }],
      [String(q3), { _id: q3, topicId: tid, type: 'truefalse', correct: [o3a] }],
    ]);

    // Exact hundredths arithmetic: 0.33 + 0.33 + 0.34 = 1.00 (no float error!)
    const g1 = gradeAttemptPure({
      test: {
        negativeMarks: 2, // Higher than q1 marks (0.33) -> must be capped at 0.33!
        items: [
          { questionId: q1, marks: 0.33, voided: false },
          { questionId: q2, marks: 0.33, voided: false },
          { questionId: q3, marks: 0.34, voided: false },
        ],
      },
      questionsById: qMap,
      answers: [
        { questionId: q1, selected: [o1a] }, // +0.33
        { questionId: q2, selected: [o2a, o2b] }, // exact match +0.33
        { questionId: q3, selected: [o3a] }, // +0.34
      ],
    });
    expect(g1.score).toBe(1);
    expect(g1.effectiveMaxMarks).toBe(1);
    expect(g1.notScored).toBe(false);

    // Partial multiple = wrong; negative capped at qMarks; total floored at 0
    const g2 = gradeAttemptPure({
      test: {
        negativeMarks: 5,
        items: [
          { questionId: q1, marks: 1, voided: false },
          { questionId: q2, marks: 2, voided: false },
          { questionId: q3, marks: 1, voided: false },
        ],
      },
      questionsById: qMap,
      answers: [
        { questionId: q1, selected: [o1b] }, // wrong: capped -1 (not -5!)
        { questionId: q2, selected: [o2a] }, // partial multiple = WRONG: -2
        { questionId: q3, selected: [] }, // unanswered: 0
      ],
    });
    expect(g2.score).toBe(0);
    expect(g2.gradedAnswers[0].marks).toBe(-1);
    expect(g2.gradedAnswers[1].marks).toBe(-2);
    expect(g2.gradedAnswers[2].marks).toBe(0);
    expect(g2.gradedAnswers[2].isCorrect).toBeNull();

    // All voided -> notScored: true, score: null (Confirmation #1)
    const gVoid = gradeAttemptPure({
      test: {
        negativeMarks: 0,
        items: [
          { questionId: q1, marks: 2, voided: true },
          { questionId: q2, marks: 3, voided: true },
        ],
      },
      questionsById: qMap,
      answers: [{ questionId: q1, selected: [o1a] }],
    });
    expect(gVoid.notScored).toBe(true);
    expect(gVoid.score).toBeNull();
    expect(gVoid.effectiveMaxMarks).toBe(0);
  });

  it('question bank: active batch.teaching scope (#3), draft in-place vs published retire+copy (#2), shared image safe delete & CSV 500-row limit/preview/dup', async () => {
    const course = await Course.create({ name: `${PREFIX}Course`, stream: 'Sci' });
    const tp1Id = new mongoose.Types.ObjectId();
    const subject = await Subject.create({
      courseId: course._id,
      name: `${PREFIX}Math`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'Algebra', order: 1, status: 'active', topics: [{ _id: tp1Id, name: 'Linear Equations', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    const tActive = await makeUser({ username: `${PREFIX}t_act`, role: 'teacher', teacherProfile: { subjectIds: [subject._id] } });
    const tUnassigned = await makeUser({ username: `${PREFIX}t_un`, role: 'teacher', teacherProfile: { subjectIds: [subject._id] } });
    const stu = await makeUser({ username: `${PREFIX}s_qb`, role: 'student' });

    const batch = await Batch.create({
      courseId: course._id,
      name: `${PREFIX}B1`,
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-07-01',
      teaching: [{ subjectId: subject._id, teacherId: tActive._id }],
    });

    const tActTok = await login(app, tActive.username);
    const tUnTok = await login(app, tUnassigned.username);
    const sTok = await login(app, stu.username);

    // Confirmation #3: unassigned teacher (even with qualification!) gets 403; student gets 403!
    expect((await request(app).get('/api/v1/questions').set('Authorization', `Bearer ${sTok}`)).status).toBe(403);
    expect((await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tUnTok}`).send({
      subjectId: String(subject._id), topicId: String(tp1Id), type: 'single', text: 'Blocked?', options: ['A', 'B'], correctIndices: [0],
    })).status).toBe(403);

    // Create question with private image
    const qRes = await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tActTok}`).send({
      subjectId: String(subject._id),
      topicId: String(tp1Id),
      type: 'single',
      text: '2 + 2 = ?',
      options: ['3', '4', '5'],
      correctIndices: [1],
      explanation: 'Basic addition.',
      image: { publicId: `learnnest/questions/${tActive._id}/q1.png`, name: 'sum.png' },
    });
    expect(qRes.status).toBe(201);
    const qId = qRes.body.data.question.id;

    // Staff image URL works; student gets 403!
    expect((await request(app).get(`/api/v1/questions/${qId}/image`).set('Authorization', `Bearer ${tActTok}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/questions/${qId}/image`).set('Authorization', `Bearer ${sTok}`)).status).toBe(403);

    // Put in DRAFT test (unpublished) -> Confirmation #2: editing updates IN PLACE!
    const draftRes = await request(app).post('/api/v1/tests').set('Authorization', `Bearer ${tActTok}`).send({
      title: 'Draft Math',
      batchIds: [String(batch._id)],
      subjectId: String(subject._id),
      opensAt: '2026-07-10T05:00:00.000Z',
      closesAt: '2026-07-10T07:00:00.000Z',
      durationMin: 30,
      items: [{ questionId: qId, marks: 2 }],
    });
    expect(draftRes.status).toBe(201);
    const draftTestId = draftRes.body.data.test.id;

    const editInPlace = await request(app).patch(`/api/v1/questions/${qId}`).set('Authorization', `Bearer ${tActTok}`).send({
      text: '2 + 2 equals?',
    });
    expect(editInPlace.status).toBe(200);
    expect(editInPlace.body.data.cloned).toBe(false);
    expect(editInPlace.body.data.question.id).toBe(qId);

    // Publish test -> now editing RETIRES old Q & creates a copy WITHOUT deleting shared image!
    expect((await request(app).post(`/api/v1/tests/${draftTestId}/publish`).set('Authorization', `Bearer ${tActTok}`)).status).toBe(200);
    const editCopy = await request(app).patch(`/api/v1/questions/${qId}`).set('Authorization', `Bearer ${tActTok}`).send({
      text: 'What is 2 + 2?',
    });
    expect(editCopy.status).toBe(200);
    expect(editCopy.body.data.cloned).toBe(true);
    expect(editCopy.body.data.retiredQuestionId).toBe(qId);
    expect(editCopy.body.data.question.id).not.toBe(qId);
    expect(deletedIds).toEqual([]); // Shared image MUST stay alive!

    // CSV template & preview/commit with duplicate + error
    const tpl = await request(app).get('/api/v1/questions/template').set('Authorization', `Bearer ${tActTok}`);
    expect(tpl.status).toBe(200);
    expect(tpl.text).toContain('optionA');

    const csv = [
      'topic,type,text,optionA,optionB,optionC,correct,difficulty,explanation',
      'Linear Equations,single,"Solve x + 1 = 3",1,2,3,B,easy,"x = 2"',
      'Linear Equations,single,"Solve x + 1 = 3",1,2,3,B,easy,"dup in csv"',
      'Linear Equations,single,"What is 2 + 2?",3,4,5,B,easy,"dup in db"',
      'Bad Topic,single,"No topic?",A,B,,A,easy,"err"',
    ].join('\n');

    const prev = await request(app).post('/api/v1/questions/import').set('Authorization', `Bearer ${tActTok}`).send({
      subjectId: String(subject._id), csvText: csv, mode: 'preview',
    });
    expect(prev.status).toBe(200);
    expect(prev.body.data.validCount).toBe(1);
    expect(prev.body.data.duplicateCount).toBe(2);
    expect(prev.body.data.errorCount).toBe(1);

    const comm = await request(app).post('/api/v1/questions/import').set('Authorization', `Bearer ${tActTok}`).send({
      subjectId: String(subject._id), csvText: csv, mode: 'commit',
    });
    expect(comm.status).toBe(200);
    expect(comm.body.data.importedCount).toBe(1);

    // 501 rows rejected!
    const tooBig = ['topic,type,text,optionA,optionB,correct']
      .concat(Array.from({ length: 501 }, (_, i) => `Linear Equations,single,"Q${i}",A,B,A`))
      .join('\n');
    expect((await request(app).post('/api/v1/questions/import').set('Authorization', `Bearer ${tActTok}`).send({
      subjectId: String(subject._id), csvText: tooBig, mode: 'preview',
    })).status).toBe(400);
  });

  it('full lifecycle: unpublish/edit notices (#4), extend before close only (#1), shuffle+clientSeq resume (#2), 5s grace (#3), left-student finish (#5), regrade & cross-test zero-leak (#6)', async () => {
    const course = await Course.create({ name: `${PREFIX}CS`, stream: 'Eng' });
    const tpId = new mongoose.Types.ObjectId();
    const subject = await Subject.create({
      courseId: course._id,
      name: `${PREFIX}DBMS`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'SQL', order: 1, status: 'active', topics: [{ _id: tpId, name: 'Joins', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    const teacher = await makeUser({ username: `${PREFIX}t_test`, role: 'teacher' });
    const parent = await makeUser({ username: `${PREFIX}p_test`, role: 'parent' });
    const s1 = await makeUser({ username: `${PREFIX}s1`, role: 'student', studentProfile: { admissionNo: 'LN5201', parentIds: [parent._id] } });
    const sLate = await makeUser({ username: `${PREFIX}s_late`, role: 'student', studentProfile: { admissionNo: 'LN5202' } });

    const batch = await Batch.create({
      courseId: course._id,
      name: `${PREFIX}B2`,
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-07-01',
      teaching: [{ subjectId: subject._id, teacherId: teacher._id }],
    });
    await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subject._id] });
    // Late joiner joined on 2026-07-12 (after opensAt 2026-07-10)
    await Enrollment.create({ studentId: sLate._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-12', subjectIds: [subject._id] });

    const tTok = await login(app, teacher.username);
    const s1Tok = await login(app, s1.username);
    const sLateTok = await login(app, sLate.username);
    const pTok = await login(app, parent.username);

    const q1Res = await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(subject._id), topicId: String(tpId), type: 'single', text: 'Shared Join Q?', options: ['INNER', 'OUTER', 'CROSS'], correctIndices: [0], explanation: 'INNER returns matching rows.',
      image: { publicId: `learnnest/questions/${teacher._id}/shared.png`, name: 'join.png' },
    });
    const q1 = q1Res.body.data.question;
    const q2Res = await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(subject._id), topicId: String(tpId), type: 'truefalse', text: 'LEFT JOIN keeps left rows.', correctIndices: [0], explanation: 'True!',
    });
    const q2 = q2Res.body.data.question;

    // Window validation: duration > window rejected!
    expect((await request(app).post('/api/v1/tests').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Bad Window', batchIds: [String(batch._id)], subjectId: String(subject._id),
      opensAt: '2026-07-10T04:00:00.000Z', closesAt: '2026-07-10T04:20:00.000Z', durationMin: 30,
      items: [{ questionId: q1.id, marks: 2 }],
    })).status).toBe(400);

    // Create Test A (opens 04:00, closes 06:00, 30 min duration, shuffle: true)
    const testARes = await request(app).post('/api/v1/tests').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Test A', batchIds: [String(batch._id)], subjectId: String(subject._id),
      opensAt: '2026-07-10T04:00:00.000Z', closesAt: '2026-07-10T06:00:00.000Z', durationMin: 30, negativeMarks: 0.5, shuffle: true,
      items: [{ questionId: q1.id, marks: 2 }, { questionId: q2.id, marks: 2 }],
    });
    const testAId = testARes.body.data.test.id;

    // Publish -> Correction #4: edit & unpublish while 0 attempts notifies students!
    expect((await request(app).post(`/api/v1/tests/${testAId}/publish`).set('Authorization', `Bearer ${tTok}`)).status).toBe(200);
    expect(await Notification.countDocuments({ userId: s1._id, type: 'test_published' })).toBe(1);

    expect((await request(app).patch(`/api/v1/tests/${testAId}`).set('Authorization', `Bearer ${tTok}`).send({ title: 'Test A Revised' })).status).toBe(200);
    expect(await Notification.countDocuments({ userId: s1._id, type: 'test_updated' })).toBe(1);

    expect((await request(app).patch(`/api/v1/tests/${testAId}`).set('Authorization', `Bearer ${tTok}`).send({ published: false })).status).toBe(200);
    expect(await Notification.countDocuments({ userId: s1._id, type: 'test_updated' })).toBe(2);

    // Re-publish for attempts
    expect((await request(app).post(`/api/v1/tests/${testAId}/publish`).set('Authorization', `Bearer ${tTok}`)).status).toBe(200);

    // Late joiner sees it as Optional (never Missed)
    const lateList = (await request(app).get('/api/v1/tests').set('Authorization', `Bearer ${sLateTok}`)).body.data;
    expect(lateList[0].isOptional).toBe(true);
    expect(lateList[0].displayStatus).toBe('optional');

    // Start Test A at 04:05 (deadlineAt = 04:35)
    setClock('2026-07-10T04:05:00.000Z');
    const start1 = (await request(app).post(`/api/v1/tests/${testAId}/attempts`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    expect(start1.deadlineAt).toBe('2026-07-10T04:35:00.000Z');
    expect(start1.questions[0].correct).toBeUndefined(); // NEVER leak before close!
    expect(start1.questions[0].explanation).toBeUndefined();

    // Image link works during active attempt
    expect((await request(app).get(`/api/v1/tests/${testAId}/questions/${q1.id}/image`).set('Authorization', `Bearer ${s1Tok}`)).status).toBe(200);

    const savedOrder = start1.questions.map((x) => x.questionId);
    // Test lock after first attempt: cannot change title/duration!
    expect((await request(app).patch(`/api/v1/tests/${testAId}`).set('Authorization', `Bearer ${tTok}`).send({ title: 'Blocked' })).status).toBe(409);

    // Correction #1: extend closesAt BEFORE it has passed -> succeeds!
    expect((await request(app).patch(`/api/v1/tests/${testAId}`).set('Authorization', `Bearer ${tTok}`).send({ closesAt: '2026-07-10T06:30:00.000Z' })).status).toBe(200);

    // Out-of-order autosave: Device A sends seq=2 (q1=INNER), then slow packet seq=1 (q1=OUTER) arrives later -> ignored!
    await request(app).patch(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${s1Tok}`).send({
      updates: [{ questionId: q1.id, selected: [q1.options[0].id], clientSeq: 2 }],
    });
    const staleRes = await request(app).patch(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${s1Tok}`).send({
      updates: [{ questionId: q1.id, selected: [q1.options[1].id], clientSeq: 1 }],
    });
    expect(staleRes.body.data.ignored.length).toBe(1);

    // Correction #2: Resume / 2nd device returns SAME shuffle order + saved answer + exact clientSeq=2!
    const resume = (await request(app).post(`/api/v1/tests/${testAId}/attempts`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    expect(resume.questions.map((x) => x.questionId)).toEqual(savedOrder);
    const rQ1 = resume.questions.find((x) => x.questionId === q1.id);
    expect(rQ1.selected).toEqual([q1.options[0].id]);
    expect(rQ1.clientSeq).toBe(2);

    // Correction #5: Transfer/withdraw student MID-ATTEMPT -> may still autosave & finish!
    await Enrollment.updateOne({ studentId: s1._id, batchId: batch._id }, { $set: { status: 'left', to: '2026-07-10' } });

    // Correction #3: +4 seconds after deadline (04:35:04) -> ACCEPTED (5s grace!)
    setClock('2026-07-10T04:35:04.000Z');
    const graceSave = await request(app).patch(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${s1Tok}`).send({
      updates: [{ questionId: q2.id, selected: [q2.options[0].id], clientSeq: 3 }],
    });
    expect(graceSave.status).toBe(200);
    expect(graceSave.body.data.applied.length).toBe(1);

    // Double submit within grace -> exact score 4/4, safe repeat!
    const sub1 = (await request(app).post(`/api/v1/attempts/${start1.id}/submit`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    const sub2 = (await request(app).post(`/api/v1/attempts/${start1.id}/submit`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    expect(sub1.score).toBe(4);
    expect(sub2.score).toBe(4);
    expect(sub1.reviewUnlocked).toBe(false); // Before 06:30 close: NO answers yet!
    expect(sub1.questions).toEqual([]);

    // Parent sees score before close, NO answers!
    const pView = (await request(app).get(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${pTok}`)).body.data.attempt;
    expect(pView.score).toBe(4);
    expect(pView.questions).toEqual([]);

    // Cannot save question before test closes!
    expect((await request(app).post('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`).send({ kind: 'question', refId: q1.id })).status).toBe(403);

    // After close (07:00): Correction #1 — extending closesAt AFTER it passed is BLOCKED!
    setClock('2026-07-10T07:00:00.000Z');
    expect((await request(app).patch(`/api/v1/tests/${testAId}`).set('Authorization', `Bearer ${tTok}`).send({ closesAt: '2026-07-10T08:00:00.000Z' })).status).toBe(409);

    // Now review is unlocked! Save q1 privately!
    const rev1 = (await request(app).get(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    expect(rev1.reviewUnlocked).toBe(true);
    expect(rev1.questions.find((x) => x.questionId === q1.id).correct).toEqual([q1.options[0].id]);
    expect((await request(app).post('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`).send({ kind: 'question', refId: q1.id })).status).toBe(201);

    // Wrong key correction on q1 -> changes s1 score from 4 to 1.5 (q2 +2, q1 -0.5) & notifies!
    const reg = await request(app).post(`/api/v1/tests/${testAId}/regrade`).set('Authorization', `Bearer ${tTok}`).send({
      action: 'correct_key', questionId: q1.id, correctedCorrect: [q1.options[1].id], reason: 'Typo in key', alsoUpdateBank: false,
    });
    expect(reg.status).toBe(200);
    expect(reg.body.data.changedScores).toBe(1);
    expect(await Notification.countDocuments({ userId: s1._id, type: 'test_regraded' })).toBe(1);

    // Correction #6: Publish Test B (currently OPEN) containing the SAME q1 for s1's re-activated enrollment!
    await Enrollment.updateOne({ studentId: s1._id, batchId: batch._id }, { $set: { status: 'active' } });
    const testBRes = await request(app).post('/api/v1/tests').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Test B Open', batchIds: [String(batch._id)], subjectId: String(subject._id),
      opensAt: '2026-07-10T06:50:00.000Z', closesAt: '2026-07-10T09:00:00.000Z', durationMin: 30,
      items: [{ questionId: q1.id, marks: 2 }],
    });
    await request(app).post(`/api/v1/tests/${testBRes.body.data.test.id}/publish`).set('Authorization', `Bearer ${tTok}`);

    // Now Test A review AND saved bookmarks MUST withhold q1's answer & explanation!
    const revLeaked = (await request(app).get(`/api/v1/attempts/${start1.id}`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    const rq1After = revLeaked.questions.find((x) => x.questionId === q1.id);
    expect(rq1After.correct).toBeUndefined();
    expect(rq1After.explanation).toBeUndefined();
    expect(rq1After.answerWithheldReason).toBeTruthy();

    const savedList = (await request(app).get('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`).query({ kind: 'question' })).body.data;
    expect(savedList[0].question.correct).toBeUndefined();
    expect(savedList[0].question.explanation).toBeUndefined();
    expect(savedList[0].question.answerWithheldReason).toBeTruthy();

    // Auto-submit sweep past grace period (Test B + late joiner attempt started at 07:00, deadline 07:30)
    const lateStart = (await request(app).post(`/api/v1/tests/${testBRes.body.data.test.id}/attempts`).set('Authorization', `Bearer ${sLateTok}`)).body.data.attempt;
    setClock('2026-07-10T07:30:06.000Z'); // +6s past deadline -> auto-submit!
    const lateSaveBlocked = await request(app).patch(`/api/v1/attempts/${lateStart.id}`).set('Authorization', `Bearer ${sLateTok}`).send({
      updates: [{ questionId: q1.id, selected: [q1.options[0].id], clientSeq: 1 }],
    });
    expect(lateSaveBlocked.status).toBe(409);

    // Confirm background sweep works too
    const sweep = await runAutoSubmitAttemptsSweep(new Date('2026-07-10T07:31:00.000Z'));
    expect(sweep.submittedCount).toBe(0); // already auto-submitted lazily above!
  });
});
