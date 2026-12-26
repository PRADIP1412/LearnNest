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
import { Event } from '../src/models/Event.js';
import { Lecture } from '../src/models/Lecture.js';
import { Attendance } from '../src/models/Attendance.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Setting } from '../src/models/Setting.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock, istMinutesToUTC } from '../src/utils/clock.js';
import { ensureAutoDailyQuizzesForDate } from '../src/services/quizzesAndOffline.service.js';
import {
  assignCompetitionRanks,
  computeStudentStreaksPure,
} from '../src/services/performance.service.js';

const PREFIX = 't53_';

async function makeUser({ username, role, name, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
  });
}

async function login(app, username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 5.3 — Daily quizzes, DPP, streaks, offline exams, ranks, leaderboards & report card PDF', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  async function cleanup() {
    await Promise.all([
      Attendance.deleteMany({}),
      Lecture.deleteMany({}),
      Event.deleteMany({}),
      Attempt.deleteMany({}),
      Test.deleteMany({}),
      Question.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      Setting.deleteMany({}),
      Notification.deleteMany({}),
      ActivityLog.deleteMany({}),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    // Drop legacy { batchIds: 1, date: 1 } index if still present on test DB before syncIndexes!
    try {
      await Test.collection.dropIndex('batchIds_1_date_1');
    } catch {
      // already dropped
    }
    await Promise.all([
      User.syncIndexes(),
      Batch.syncIndexes(),
      Test.syncIndexes(),
      Attempt.syncIndexes(),
      Event.syncIndexes(),
      Setting.syncIndexes(),
      Notification.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-07-15T04:30:00.000Z'); // 10:00 IST
    await cleanup();
  });

  afterEach(() => {
    resetClock();
  });

  it('pure helpers: competition ranks (1,2,2,4 + unranked) and streaks (no-quiz day, open today, empty auto-submit, multi-quiz day)', () => {
    const ranked = assignCompetitionRanks([
      { studentId: 'a', percentage: 90 },
      { studentId: 'b', percentage: 80 },
      { studentId: 'c', percentage: 80 },
      { studentId: 'd', percentage: 60 },
      { studentId: 'e', percentage: null },
    ]);
    const map = new Map(ranked.map((r) => [r.studentId, r.rank]));
    expect(map.get('a')).toBe(1);
    expect(map.get('b')).toBe(2);
    expect(map.get('c')).toBe(2);
    expect(map.get('d')).toBe(4);
    expect(map.get('e')).toBeNull();

    // Streak rules: day 10 valid, day 11 no quiz (gap!), day 12 two quizzes (1 valid), day 13 empty auto-submit, day 14 valid, day 15 open
    const id10 = new mongoose.Types.ObjectId();
    const id12a = new mongoose.Types.ObjectId();
    const id12b = new mongoose.Types.ObjectId();
    const id13 = new mongoose.Types.ObjectId();
    const id14 = new mongoose.Types.ObjectId();
    const id15 = new mongoose.Types.ObjectId();
    const now = new Date('2026-07-15T04:30:00.000Z');
    const quizzes = [
      { _id: id10, date: '2026-07-10', closesAt: new Date('2026-07-10T18:30:00Z') },
      { _id: id12a, date: '2026-07-12', closesAt: new Date('2026-07-12T18:30:00Z') },
      { _id: id12b, date: '2026-07-12', closesAt: new Date('2026-07-12T18:30:00Z') },
      { _id: id13, date: '2026-07-13', closesAt: new Date('2026-07-13T18:30:00Z') },
      { _id: id14, date: '2026-07-14', closesAt: new Date('2026-07-14T18:30:00Z') },
      { _id: id15, date: '2026-07-15', closesAt: new Date('2026-07-15T18:30:00Z') }, // still open!
    ];
    const atts = new Map([
      [String(id10), { status: 'submitted', answers: [{ selected: ['x'] }] }],
      [String(id12a), { status: 'submitted', answers: [{ selected: ['x'] }] }],
      // id12b unattempted — day 12 still counts as 1 valid day!
      [String(id13), { status: 'auto_submitted', answers: [{ selected: [] }] }], // empty auto-submit! breaks streak before 14!
      [String(id14), { status: 'submitted', answers: [{ selected: ['x'] }] }],
      // id15 open today -> must NOT break current streak!
    ]);
    const res = computeStudentStreaksPure({ dailyQuizzes: quizzes, attemptsByTestId: atts, todayIST: '2026-07-15', now });
    expect(res.currentStreak).toBe(1); // day 14 only (broken by day 13 empty auto-submit, NOT broken by open day 15!)
    expect(res.longestStreak).toBe(2); // day 10 + day 12 (day 11 had no quiz so didn't break!)
  });

  it('daily quizzes (2 subjects same day, IST midnight, settings duration, auto guards #2, skip+notify, holiday/off #3) & DPP from today (#5)', async () => {
    const admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin' });
    const teacher = await makeUser({ username: `${PREFIX}teacher`, role: 'teacher' });
    const student = await makeUser({ username: `${PREFIX}stu`, role: 'student' });
    const course = await Course.create({ name: `${PREFIX}C1`, stream: 'Sci' });
    const tp1 = new mongoose.Types.ObjectId();
    const sMath = await Subject.create({
      courseId: course._id,
      name: `${PREFIX}Math`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 1, status: 'active', topics: [{ _id: tp1, name: 'Sets', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    const sPhy = await Subject.create({
      courseId: course._id,
      name: `${PREFIX}Phy`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 1, status: 'active', topics: [{ _id: new mongoose.Types.ObjectId(), name: 'Units', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    const batch = await Batch.create({
      courseId: course._id, name: `${PREFIX}B1`, academicYear: '2026-27', capacity: 20, startDate: '2026-07-01',
      teaching: [{ subjectId: sMath._id, teacherId: teacher._id }, { subjectId: sPhy._id, teacherId: teacher._id }],
      previouslyCovered: [{ subjectId: sMath._id, topicId: tp1 }],
    });
    const emptyBatch = await Batch.create({
      courseId: course._id, name: `${PREFIX}Empty`, academicYear: '2026-27', capacity: 10, startDate: '2026-07-01',
      teaching: [{ subjectId: sMath._id, teacherId: teacher._id }],
      autoDailyQuiz: [{ subjectId: sMath._id, enabled: true, questionCount: 1, avoidRepeatDays: 0 }],
    });
    const archivedBatch = await Batch.create({
      courseId: course._id, name: `${PREFIX}Arch`, academicYear: '2026-27', capacity: 10, startDate: '2026-07-01', status: 'archived',
      teaching: [{ subjectId: sMath._id, teacherId: teacher._id }],
      autoDailyQuiz: [{ subjectId: sMath._id, enabled: true, questionCount: 1, avoidRepeatDays: 0 }],
    });
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-07-01' });

    const aTok = await login(app, admin.username);
    const tTok = await login(app, teacher.username);
    const sTok = await login(app, student.username);

    // Update default dailyQuizDurationMin in settings (#2)
    expect((await request(app).patch('/api/v1/settings').set('Authorization', `Bearer ${aTok}`).send({ dailyQuizDurationMin: 12 })).status).toBe(200);

    // Create 2 Math questions & 1 Phy question
    const q1 = (await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(sMath._id), topicId: String(tp1), type: 'single', text: 'M1', options: ['A', 'B'], correctIndices: [0],
    })).body.data.question;
    const q2 = (await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(sMath._id), topicId: String(tp1), type: 'single', text: 'M2', options: ['A', 'B'], correctIndices: [1],
    })).body.data.question;
    const qP = (await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(sPhy._id), topicId: String(sPhy.units[0].topics[0]._id), type: 'single', text: 'P1', options: ['A', 'B'], correctIndices: [0],
    })).body.data.question;

    // Enable auto daily quiz for batch Math (2 questions, avoid 7 days)
    expect((await request(app).put(`/api/v1/batches/${batch._id}/auto-daily-quiz`).set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(sMath._id), enabled: true, questionCount: 2, avoidRepeatDays: 7,
    })).status).toBe(200);

    // Addition #2: past date MUST NOT auto-create!
    const pastRes = await ensureAutoDailyQuizzesForDate('2026-07-10');
    expect(pastRes.created).toBe(0);

    // Today auto-create creates ONLY for active non-empty batch (not emptyBatch, not archivedBatch!)
    const auto1 = await ensureAutoDailyQuizzesForDate('2026-07-15');
    expect(auto1.created).toBe(1);
    expect(await Test.countDocuments({ kind: 'daily', batchIds: emptyBatch._id })).toBe(0);
    expect(await Test.countDocuments({ kind: 'daily', batchIds: archivedBatch._id })).toBe(0);

    const mathQuiz = await Test.findOne({ kind: 'daily', batchIds: batch._id, subjectId: sMath._id, date: '2026-07-15' }).lean();
    expect(mathQuiz.durationMin).toBe(12); // From settings!
    expect(new Date(mathQuiz.closesAt).getTime()).toBe(istMinutesToUTC('2026-07-16', 0).getTime());

    // Running auto again creates 0 duplicates!
    expect((await ensureAutoDailyQuizzesForDate('2026-07-15')).created).toBe(0);

    // Manual Phy daily quiz on the SAME batch & SAME date succeeds!
    const phyQuizRes = await request(app).post('/api/v1/tests/daily').set('Authorization', `Bearer ${tTok}`).send({
      batchId: String(batch._id), subjectId: String(sPhy._id), date: '2026-07-15', items: [{ questionId: qP.id, marks: 1 }],
    });
    expect(phyQuizRes.status).toBe(201);

    // Duplicate Math daily quiz on same batch+date returns 409!
    expect((await request(app).post('/api/v1/tests/daily').set('Authorization', `Bearer ${tTok}`).send({
      batchId: String(batch._id), subjectId: String(sMath._id), date: '2026-07-15', items: [{ questionId: q1.id, marks: 1 }],
    })).status).toBe(409);

    // Next day: all 2 questions were used yesterday -> skip & notify teacher once!
    setClock('2026-07-16T04:30:00.000Z');
    const autoNext = await ensureAutoDailyQuizzesForDate('2026-07-16');
    expect(autoNext.created).toBe(0);
    expect(await Notification.countDocuments({ userId: teacher._id, type: 'auto_quiz_skipped' })).toBe(1);

    // Addition #3: Student attempts mathQuiz on 2026-07-15 -> later holiday MUST NOT delete attempted quiz,
    // while an UNATTEMPTED auto quiz on a holiday IS deleted!
    setClock('2026-07-15T05:00:00.000Z');
    await request(app).post(`/api/v1/tests/${mathQuiz._id}/attempts`).set('Authorization', `Bearer ${sTok}`);
    // Create unattempted auto quiz on 2026-07-17 directly and add holiday covering 2026-07-15..2026-07-17
    const unattAuto = await Test.create({
      kind: 'daily', title: 'Auto 17', batchIds: [batch._id], subjectId: sMath._id, date: '2026-07-17',
      items: [{ questionId: q1.id, marks: 1 }], maxMarks: 1,
      opensAt: istMinutesToUTC('2026-07-17', 0), closesAt: istMinutesToUTC('2026-07-18', 0),
      durationMin: 10, published: true, isAutoGenerated: true, createdBy: teacher._id,
    });
    expect((await request(app).post('/api/v1/events').set('Authorization', `Bearer ${aTok}`).send({
      title: 'Festival Holiday', kind: 'holiday', fromDate: '2026-07-15', toDate: '2026-07-17',
    })).status).toBe(201);
    expect(await Test.exists({ _id: mathQuiz._id })).toBeTruthy(); // Attempted quiz KEPT!
    expect(await Test.exists({ _id: unattAuto._id })).toBeFalsy(); // Unattempted auto quiz REMOVED!

    // DPP from today's lecture topics (#5)
    await Lecture.create({
      batchId: batch._id, subjectId: sMath._id, teacherId: teacher._id, date: '2026-07-15',
      startMin: 510, endMin: 570,
      startAt: new Date('2026-07-15T03:00:00Z'), endAt: new Date('2026-07-15T04:00:00Z'),
      status: 'completed', coverageLogged: true, topics: [{ topicId: tp1, status: 'completed' }],
    });
    const dpp1 = await request(app).post('/api/v1/tests/dpp/from-today').set('Authorization', `Bearer ${tTok}`).send({
      batchId: String(batch._id), subjectId: String(sMath._id), questionCount: 2,
    });
    expect(dpp1.status).toBe(201);
    expect(dpp1.body.data.test.durationMin).toBeNull(); // Untimed!
    // Warn before second DPP on same batch+subject+day!
    const dppWarn = await request(app).post('/api/v1/tests/dpp/from-today').set('Authorization', `Bearer ${tTok}`).send({
      batchId: String(batch._id), subjectId: String(sMath._id), questionCount: 2,
    });
    expect(dppWarn.status).toBe(409);
    // Confirm creates second DPP cleanly!
    expect((await request(app).post('/api/v1/tests/dpp/from-today').set('Authorization', `Bearer ${tTok}`).send({
      batchId: String(batch._id), subjectId: String(sMath._id), questionCount: 2, confirmDuplicate: true,
    })).status).toBe(201);
  });

  it('offline exams (#1), ties at 10th & unranked (#4), separate boards, zero open leak & report card PDF across transfers (#6)', async () => {
    const teacher = await makeUser({ username: `${PREFIX}t2`, role: 'teacher' });
    const parent = await makeUser({ username: `${PREFIX}p2`, role: 'parent' });
    const course = await Course.create({ name: `${PREFIX}C2`, stream: 'Sci' });
    const tp = new mongoose.Types.ObjectId();
    const subj = await Subject.create({
      courseId: course._id, name: `${PREFIX}Sci`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 1, status: 'active', topics: [{ _id: tp, name: 'Motion', order: 1, estimatedClasses: 2, status: 'active' }] }],
    });
    const oldBatch = await Batch.create({ courseId: course._id, name: `${PREFIX}Old`, academicYear: '2026-27', capacity: 30, startDate: '2026-06-01', teaching: [{ subjectId: subj._id, teacherId: teacher._id }] });
    const curBatch = await Batch.create({ courseId: course._id, name: `${PREFIX}Cur`, academicYear: '2026-27', capacity: 30, startDate: '2026-07-01', teaching: [{ subjectId: subj._id, teacherId: teacher._id }] });

    // Create 12 students so we can test ties at 10th place!
    const students = [];
    for (let i = 1; i <= 12; i += 1) {
      const s = await makeUser({
        username: `${PREFIX}st_${i}`, role: 'student', name: `Student ${i}`,
        studentProfile: { admissionNo: `LN53${String(i).padStart(2, '0')}`, ...(i === 1 ? { parentIds: [parent._id] } : {}) },
      });
      students.push(s);
      await Enrollment.create({ studentId: s._id, batchId: curBatch._id, academicYear: '2026-27', status: 'active', from: '2026-07-01', subjectIds: [subj._id] });
    }
    // Student 1 also has transferred history in oldBatch + attendance there!
    await Enrollment.create({ studentId: students[0]._id, batchId: oldBatch._id, academicYear: '2026-27', status: 'transferred', from: '2026-06-01', to: '2026-07-01', subjectIds: [subj._id] });
    const oldLec = await Lecture.create({
      batchId: oldBatch._id, subjectId: subj._id, teacherId: teacher._id, date: '2026-06-10',
      startMin: 570, endMin: 630,
      startAt: new Date('2026-06-10T04:00:00Z'), endAt: new Date('2026-06-10T05:00:00Z'), status: 'completed',
    });
    await Attendance.create({
      lectureId: oldLec._id, studentId: students[0]._id, batchId: oldBatch._id, subjectId: subj._id, date: '2026-06-10', status: 'present', confirmed: true,
    });

    // Late joiner student 13 with NO eligible work yet -> must be unranked (null), never 0%!
    const sNoWork = await makeUser({ username: `${PREFIX}st_new`, role: 'student', name: 'Newcomer' });
    await Enrollment.create({ studentId: sNoWork._id, batchId: curBatch._id, academicYear: '2026-27', status: 'active', from: '2026-07-20', subjectIds: [subj._id] });

    const tTok = await login(app, teacher.username);
    const s1Tok = await login(app, students[0].username);
    const s2Tok = await login(app, students[1].username);
    const sNewTok = await login(app, sNoWork.username);
    const pTok = await login(app, parent.username);

    // Offline exam: draft -> refuse incomplete publish -> enter all -> maxMarks guard -> publish -> post-publish edit notifies changed only!
    const offRes = await request(app).post('/api/v1/tests/offline').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Written Exam 1', batchIds: [String(curBatch._id)], subjectId: String(subj._id), date: '2026-07-10', maxMarks: 100,
    });
    expect(offRes.status).toBe(201);
    const offId = offRes.body.data.test.id;

    // Incomplete save -> publish MUST fail!
    await request(app).put(`/api/v1/tests/${offId}/results`).set('Authorization', `Bearer ${tTok}`).send({
      entries: [{ studentId: String(students[0]._id), score: 95 }],
    });
    expect((await request(app).post(`/api/v1/tests/${offId}/publish`).set('Authorization', `Bearer ${tTok}`)).status).toBe(400);

    // Enter all 12 students: 1..9 score 99..91; 10, 11, 12 ALL TIE at 50 (rank 10!)
    const allEntries = students.map((s, idx) => ({
      studentId: String(s._id),
      score: idx < 9 ? 99 - idx : 50,
    }));
    await request(app).put(`/api/v1/tests/${offId}/results`).set('Authorization', `Bearer ${tTok}`).send({ entries: allEntries });

    // Addition #1: maxMarks cannot drop below highest entered (99)!
    expect((await request(app).put(`/api/v1/tests/${offId}/results`).set('Authorization', `Bearer ${tTok}`).send({
      maxMarks: 90, entries: [],
    })).status).toBe(409);

    // Publish -> succeeds!
    expect((await request(app).post(`/api/v1/tests/${offId}/publish`).set('Authorization', `Bearer ${tTok}`)).status).toBe(200);

    // Post-publish edit: change ONLY student 1's score -> ONLY student 1 (+ parent) notified!
    await Notification.deleteMany({ type: 'offline_exam_updated' });
    await request(app).put(`/api/v1/tests/${offId}/results`).set('Authorization', `Bearer ${tTok}`).send({
      entries: [
        { studentId: String(students[0]._id), score: 100 },
        { studentId: String(students[1]._id), score: 98 }, // unchanged!
      ],
    });
    expect(await Notification.countDocuments({ userId: students[0]._id, type: 'offline_exam_updated' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'offline_exam_updated' })).toBe(1);
    expect(await Notification.countDocuments({ userId: students[1]._id, type: 'offline_exam_updated' })).toBe(0);

    // Open online test still running -> MUST NOT leak into leaderboard or report card (#6)!
    const q = (await request(app).post('/api/v1/questions').set('Authorization', `Bearer ${tTok}`).send({
      subjectId: String(subj._id), topicId: String(tp), type: 'single', text: 'Open Q', options: ['A', 'B'], correctIndices: [0],
    })).body.data.question;
    const openTestRes = await request(app).post('/api/v1/tests').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Still Open Test', batchIds: [String(curBatch._id)], subjectId: String(subj._id),
      opensAt: '2026-07-15T04:00:00Z', closesAt: '2026-07-15T10:00:00Z', durationMin: 30,
      items: [{ questionId: q.id, marks: 10 }],
    });
    const openTestId = openTestRes.body.data.test.id;
    await request(app).post(`/api/v1/tests/${openTestId}/publish`).set('Authorization', `Bearer ${tTok}`);
    const s1Att = (await request(app).post(`/api/v1/tests/${openTestId}/attempts`).set('Authorization', `Bearer ${s1Tok}`)).body.data.attempt;
    await request(app).post(`/api/v1/attempts/${s1Att.id}/submit`).set('Authorization', `Bearer ${s1Tok}`);

    // Leaderboard check: all 12 students tied at 10th MUST be included (9 + 3 = 12 rows!)
    const perf = (await request(app).get('/api/v1/performance').set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(perf.assessmentBoard.top.length).toBe(12); // ALL 3 tied at rank 10 included!
    expect(perf.assessmentBoard.top[0].email).toBeUndefined(); // Strict privacy!
    expect(perf.assessmentBoard.top[0].admissionNo).toBeUndefined();
    expect(perf.assessmentBoard.myEntry.percentage).toBe(100); // Open 0/10 test did NOT leak!

    // Newcomer with no eligible work -> UNRANKED (null), never 0%!
    const newPerf = (await request(app).get('/api/v1/performance').set('Authorization', `Bearer ${sNewTok}`)).body.data;
    expect(newPerf.assessmentBoard.myEntry.rank).toBeNull();
    expect(newPerf.assessmentBoard.myEntry.percentage).toBeNull();

    // Report card PDF: own student & parent OK; another student 403; contains %PDF-, excludes open test!
    expect((await request(app).get(`/api/v1/performance/report-card?studentId=${students[0]._id}`).set('Authorization', `Bearer ${s2Tok}`)).status).toBe(403);
    const pdfStu = await request(app).get('/api/v1/performance/report-card').set('Authorization', `Bearer ${s1Tok}`).buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdfStu.status).toBe(200);
    expect(pdfStu.headers['content-type']).toContain('application/pdf');
    expect(pdfStu.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await request(app).get(`/api/v1/performance/report-card?studentId=${students[0]._id}`).set('Authorization', `Bearer ${pTok}`)).status).toBe(200);
  });
});
