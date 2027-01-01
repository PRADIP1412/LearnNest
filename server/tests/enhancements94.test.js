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
import { Lecture } from '../src/models/Lecture.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Competition } from '../src/models/Competition.js';
import { RevisionItem } from '../src/models/RevisionItem.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import {
  compareNumericalAnswer,
  descriptiveIsCorrect,
  isValidNumericalString,
  matchesFillBlankAnswer,
  parseDecimalToScaled,
} from '../src/utils/questionTypes.js';
import {
  gradeAttemptPure,
  runAutoSubmitAttemptsSweep,
} from '../src/services/tests.service.js';
import { ensureAutoDailyQuizzesForDate } from '../src/services/quizzesAndOffline.service.js';

const PREFIX = 't94_';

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
  expect(res.status).toBe(200);
  return res.body.data.token;
}

describe('Section 9.4 (FE5) — Numerical, fill-in-the-blank, descriptive & sectioned exams', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  async function cleanup() {
    await Promise.all([
      RevisionItem.deleteMany({}),
      Competition.deleteMany({}),
      Bookmark.deleteMany({}),
      Attempt.deleteMany({}),
      Test.deleteMany({}),
      Lecture.deleteMany({}),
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

  async function seedWorld() {
    const admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 94' });
    const parent = await makeUser({ username: `${PREFIX}parent`, role: 'parent', name: 'Parent 94' });
    const course = await Course.create({
      name: `${PREFIX}Course`,
      stream: 'General',
      medium: 'English',
      academicYear: '2026-27',
      status: 'active',
    });
    const topicId1 = new mongoose.Types.ObjectId();
    const topicId2 = new mongoose.Types.ObjectId();
    const subject = await Subject.create({
      name: `${PREFIX}Science`,
      courseId: course._id,
      status: 'active',
      units: [
        {
          _id: new mongoose.Types.ObjectId(),
          title: 'Unit 1',
          order: 0,
          status: 'active',
          topics: [
            { _id: topicId1, name: 'Motion', order: 0, estimatedClasses: 2, status: 'active' },
            { _id: topicId2, name: 'Optics', order: 1, estimatedClasses: 2, status: 'active' },
          ],
        },
      ],
    });
    const teacherA = await makeUser({
      username: `${PREFIX}teach_a`,
      role: 'teacher',
      name: 'Teacher A',
      teacherProfile: { qualifiedSubjectIds: [subject._id] },
    });
    const teacherB = await makeUser({
      username: `${PREFIX}teach_b`,
      role: 'teacher',
      name: 'Teacher B',
      teacherProfile: { qualifiedSubjectIds: [subject._id] },
    });
    const batchA = await Batch.create({
      name: `${PREFIX}BatchA`,
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2027-03-31',
      teaching: [{ subjectId: subject._id, teacherId: teacherA._id }],
    });
    const batchB = await Batch.create({
      name: `${PREFIX}BatchB`,
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2027-03-31',
      teaching: [{ subjectId: subject._id, teacherId: teacherB._id }],
    });
    const studentA = await makeUser({
      username: `${PREFIX}stu_a`,
      role: 'student',
      name: 'Student A',
      studentProfile: { admissionNo: 'LN2026-9401', parentIds: [parent._id] },
    });
    const studentB = await makeUser({
      username: `${PREFIX}stu_b`,
      role: 'student',
      name: 'Student B',
      studentProfile: { admissionNo: 'LN2026-9402', parentIds: [] },
    });
    await Enrollment.create([
      {
        studentId: studentA._id,
        courseId: course._id,
        batchId: batchA._id,
        academicYear: '2026-27',
        subjectIds: [subject._id],
        status: 'active',
        from: '2026-01-01',
      },
      {
        studentId: studentB._id,
        courseId: course._id,
        batchId: batchB._id,
        academicYear: '2026-27',
        subjectIds: [subject._id],
        status: 'active',
        from: '2026-01-01',
      },
    ]);

    const [adminTok, teachATok, teachBTok, stuATok, stuBTok, parentTok] = await Promise.all([
      login(app, admin.username),
      login(app, teacherA.username),
      login(app, teacherB.username),
      login(app, studentA.username),
      login(app, studentB.username),
      login(app, parent.username),
    ]);

    return {
      admin,
      parent,
      course,
      subject,
      topicId1,
      topicId2,
      teacherA,
      teacherB,
      batchA,
      batchB,
      studentA,
      studentB,
      adminTok,
      teachATok,
      teachBTok,
      stuATok,
      stuBTok,
      parentTok,
    };
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
  });

  beforeEach(async () => {
    setClock(new Date('2026-06-01T04:30:00.000Z')); // 10:00 IST
    await cleanup();
  });

  afterEach(() => {
    resetClock();
  });

  afterAll(async () => {
    await cleanup();
    await disconnectDB();
  });

  it('pure helpers: BigInt numerical, NFC Gujarati/Hindi fillblank, descriptive thresholds', () => {
    // BigInt scaled decimal parsing avoids float drift (0.3 == 0.300000)
    expect(parseDecimalToScaled('-12.500')).toBe(-12500000n);
    expect(isValidNumericalString('3.141592', { allowNegative: true })).toBe(true);
    expect(isValidNumericalString('3.1415926', { allowNegative: true })).toBe(false); // 7 decimals
    expect(isValidNumericalString('-', { allowNegative: true })).toBe(false);
    expect(isValidNumericalString('3.', { allowNegative: true })).toBe(false);
    expect(compareNumericalAnswer({ studentInput: '0.30', target: '0.3', tolerance: '0' })).toBe(true);
    expect(compareNumericalAnswer({ studentInput: '-12.4', target: '-12.5', tolerance: '0.1' })).toBe(true);
    expect(compareNumericalAnswer({ studentInput: '-12.39', target: '-12.5', tolerance: '0.1' })).toBe(false);
    expect(compareNumericalAnswer({ studentInput: '-', target: '-12.5', tolerance: '0.1' })).toBe(null); // incomplete -> unanswered
    expect(compareNumericalAnswer({ studentInput: 'abc', target: '5', tolerance: '1' })).toBe(null);

    // Unicode NFC + Gujarati/Hindi + ZWJ/ZWNJ + spaces
    const gujComposed = 'ગુજરાતી'.normalize('NFC');
    const gujDecomposed = 'ગુજરાતી'.normalize('NFD');
    expect(matchesFillBlankAnswer({ studentInput: `  ${gujDecomposed}  `, acceptedAnswers: [gujComposed], caseSensitive: false })).toBe(true);
    expect(matchesFillBlankAnswer({ studentInput: 'नई   दिल्ली', acceptedAnswers: ['नई दिल्ली'], caseSensitive: false })).toBe(true);
    expect(matchesFillBlankAnswer({ studentInput: 'new delhi', acceptedAnswers: ['New Delhi'], caseSensitive: false })).toBe(true);
    expect(matchesFillBlankAnswer({ studentInput: 'new delhi', acceptedAnswers: ['New Delhi'], caseSensitive: true })).toBe(false);
    expect(matchesFillBlankAnswer({ studentInput: '   ', acceptedAnswers: ['New Delhi'], caseSensitive: false })).toBe(null);
    // Preserve ZWJ / ZWNJ distinction
    expect(matchesFillBlankAnswer({ studentInput: 'क\u200dष', acceptedAnswers: ['कष'], caseSensitive: false })).toBe(false);

    // Answer #1: full = true, strictly below half = false, half to <full = null
    expect(descriptiveIsCorrect(1000, 1000)).toBe(true);
    expect(descriptiveIsCorrect(500, 1000)).toBe(null);
    expect(descriptiveIsCorrect(499, 1000)).toBe(false);
    expect(descriptiveIsCorrect(0, 1000)).toBe(false);
    expect(descriptiveIsCorrect(750, 1000)).toBe(null);
  });

  it('gradeAttemptPure: blank descriptive auto-0, zero negative marks, incomplete numerical = unanswered', () => {
    const qNumId = new mongoose.Types.ObjectId();
    const qFillId = new mongoose.Types.ObjectId();
    const qDescId = new mongoose.Types.ObjectId();
    const qDescBlankId = new mongoose.Types.ObjectId();
    const test = {
      negativeMarks: 2,
      items: [
        { questionId: qNumId, marks: 4, voided: false },
        { questionId: qFillId, marks: 3, voided: false },
        { questionId: qDescId, marks: 5, voided: false },
        { questionId: qDescBlankId, marks: 5, voided: false },
      ],
    };
    const questionsById = new Map([
      [String(qNumId), { _id: qNumId, type: 'numerical', numericalAnswer: '9.8', numericalTolerance: '0.1' }],
      [String(qFillId), { _id: qFillId, type: 'fillblank', acceptedAnswers: ['Newton'], caseSensitive: false }],
      [String(qDescId), { _id: qDescId, type: 'descriptive' }],
      [String(qDescBlankId), { _id: qDescBlankId, type: 'descriptive' }],
    ]);

    const res = gradeAttemptPure({
      test,
      questionsById,
      answers: [
        { questionId: qNumId, numericAnswer: '9.' }, // incomplete -> unanswered (0, NO negative!)
        { questionId: qFillId, textAnswer: '  newton ' }, // correct (+3)
        { questionId: qDescId, textAnswer: 'Force equals mass times acceleration.' }, // needs manual
        { questionId: qDescBlankId, textAnswer: '   ' }, // blank -> auto 0!
      ],
    });

    expect(res.gradingStatus).toBe('pending');
    expect(res.score).toBe(null);
    expect(res.pendingManualCount).toBe(1);
    const byId = new Map(res.gradedAnswers.map((a) => [String(a.questionId), a]));
    expect(byId.get(String(qNumId)).marks).toBe(0);
    expect(byId.get(String(qNumId)).isCorrect).toBe(null);
    expect(byId.get(String(qFillId)).marks).toBe(3);
    expect(byId.get(String(qDescBlankId)).needsManualGrading).toBe(false);
    expect(byId.get(String(qDescBlankId)).marks).toBe(0);
    expect(byId.get(String(qDescId)).needsManualGrading).toBe(true);
  });

  it('retire+copy preserves ALL new fields including modelAnswer (Add #6) + legacy 12-col & 18-col CSV import', async () => {
    const w = await seedWorld();
    // Create descriptive question
    const createRes = await request(app)
      .post('/api/v1/questions')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        subjectId: String(w.subject._id),
        topicId: String(w.topicId1),
        type: 'descriptive',
        text: 'Explain Newton first law',
        modelAnswer: 'An object remains at rest or uniform motion unless acted on by a net force.',
        maxLength: 1500,
        difficulty: 'medium',
      });
    expect(createRes.status).toBe(201);
    const descQ = createRes.body.data.question;
    expect(descQ.modelAnswer).toContain('net force');
    expect(descQ.maxLength).toBe(1500);

    // Put in published test so edit triggers retire + copy!
    const tRes = await request(app)
      .post('/api/v1/tests')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        title: 'Used Desc Test',
        subjectId: String(w.subject._id),
        batchIds: [String(w.batchA._id)],
        opensAt: '2026-06-01T05:00:00.000Z',
        closesAt: '2026-06-01T07:00:00.000Z',
        durationMin: 30,
        items: [{ questionId: descQ.id, marks: 5 }],
      });
    expect(tRes.status).toBe(201);
    await request(app)
      .post(`/api/v1/tests/${tRes.body.data.test.id}/publish`)
      .set('Authorization', `Bearer ${w.adminTok}`);

    // Edit text only without resending modelAnswer -> copy MUST retain modelAnswer & maxLength!
    const editRes = await request(app)
      .patch(`/api/v1/questions/${descQ.id}`)
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ text: 'State and explain Newton first law of motion.' });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.cloned).toBe(true);
    const clonedId = editRes.body.data.question.id;
    const clonedDoc = await Question.findById(clonedId).select('+modelAnswer').lean();
    expect(clonedDoc.modelAnswer).toContain('net force');
    expect(clonedDoc.maxLength).toBe(1500);

    // Legacy 12-col MCQ CSV still works
    const legacyCsv = [
      'topic,type,text,optionA,optionB,optionC,optionD,optionE,optionF,correct,difficulty,explanation',
      'Motion,single,Speed unit is?,m/s,kg,N,J,,,A,easy,SI unit',
    ].join('\n');
    const imp1 = await request(app)
      .post('/api/v1/questions/import')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ subjectId: String(w.subject._id), csvText: legacyCsv, mode: 'commit' });
    expect(imp1.status).toBe(200);
    expect(imp1.body.data.importedCount).toBe(1);

    // New 18-col CSV imports numerical, fillblank & descriptive
    const newCsv = [
      'topic,type,text,optionA,optionB,optionC,optionD,optionE,optionF,correct,difficulty,explanation,numericalAnswer,numericalTolerance,acceptedAnswers,caseSensitive,modelAnswer,maxLength',
      'Motion,numerical,Value of g?,,,,,,,,easy,Gravity,9.8,0.1,,,,',
      'Motion,fillblank,Capital of India?,,,,,,,,easy,City,,,New Delhi|નવી દિલ્હી,false,,',
      'Optics,descriptive,Define refraction,,,,,,,,medium,Bending,,,,,Bending of light across media,1200',
    ].join('\n');
    const imp2 = await request(app)
      .post('/api/v1/questions/import')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ subjectId: String(w.subject._id), csvText: newCsv, mode: 'commit' });
    expect(imp2.status).toBe(200);
    expect(imp2.body.data.importedCount).toBe(3);

    const impDesc = await Question.findOne({ text: 'Define refraction' }).select('+modelAnswer').lean();
    expect(impDesc.modelAnswer).toBe('Bending of light across media');
    expect(impDesc.maxLength).toBe(1200);
  });

  it('blocks descriptive in DPP/daily/auto/revision while allowing numerical & fillblank (Add #8 & Answer #3)', async () => {
    const w = await seedWorld();
    const [qDesc, qNum, qFill] = await Promise.all([
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId1,
        type: 'descriptive',
        text: 'Long answer motion',
        normalizedText: 'long answer motion',
        modelAnswer: 'Sample model',
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId1,
        type: 'numerical',
        text: 'Compute 2 + 2',
        normalizedText: 'compute 2 + 2',
        numericalAnswer: '4',
        numericalTolerance: '0',
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId1,
        type: 'fillblank',
        text: 'SI unit of force',
        normalizedText: 'si unit of force',
        acceptedAnswers: ['Newton'],
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
    ]);

    // POST /tests with kind='dpp' rejects descriptive
    const dppBlock = await request(app)
      .post('/api/v1/tests')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        kind: 'dpp',
        title: 'Bad DPP',
        subjectId: String(w.subject._id),
        batchIds: [String(w.batchA._id)],
        opensAt: '2026-06-01T05:00:00.000Z',
        closesAt: '2026-06-02T05:00:00.000Z',
        durationMin: 20,
        items: [{ questionId: String(qDesc._id), marks: 2 }],
      });
    expect(dppBlock.status).toBe(400);
    expect(dppBlock.body.error.code).toBe('DESCRIPTIVE_NOT_ALLOWED');

    // POST /tests/daily rejects descriptive
    const dailyBlock = await request(app)
      .post('/api/v1/tests/daily')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        batchId: String(w.batchA._id),
        subjectId: String(w.subject._id),
        items: [{ questionId: String(qDesc._id), marks: 2 }],
      });
    expect(dailyBlock.status).toBe(400);
    expect(dailyBlock.body.error.code).toBe('DESCRIPTIVE_NOT_ALLOWED');

    // POST /tests/daily ALLOWS numerical & fillblank!
    const dailyOk = await request(app)
      .post('/api/v1/tests/daily')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        batchId: String(w.batchA._id),
        subjectId: String(w.subject._id),
        date: '2026-06-02',
        items: [
          { questionId: String(qNum._id), marks: 1 },
          { questionId: String(qFill._id), marks: 1 },
        ],
      });
    expect(dailyOk.status).toBe(201);

    // Auto daily quiz with questionCount: 2 picks numerical & fillblank, skips descriptive
    // (First verify questionCount: 3 skips because descriptive is NOT eligible!)
    await Batch.updateOne(
      { _id: w.batchA._id },
      {
        $set: {
          autoDailyQuiz: [{ subjectId: w.subject._id, enabled: true, questionCount: 3, avoidRepeatDays: 0 }],
          previouslyCovered: [{ subjectId: w.subject._id, topicId: w.topicId1 }],
        },
      }
    );
    await ensureAutoDailyQuizzesForDate('2026-06-01');
    expect(await Test.findOne({ kind: 'daily', date: '2026-06-01' }).lean()).toBeNull();

    await Batch.updateOne(
      { _id: w.batchA._id },
      { $set: { 'autoDailyQuiz.0.questionCount': 2 } }
    );
    await ensureAutoDailyQuizzesForDate('2026-06-01');
    const autoQuiz = await Test.findOne({ kind: 'daily', date: '2026-06-01' }).lean();
    expect(autoQuiz).toBeTruthy();
    const autoQIds = autoQuiz.items.map((i) => String(i.questionId));
    expect(autoQIds).not.toContain(String(qDesc._id));
    expect(autoQIds).toContain(String(qNum._id));
    expect(autoQIds).toContain(String(qFill._id));

    // DPP from today skips descriptive
    await Lecture.create({
      batchId: w.batchA._id,
      subjectId: w.subject._id,
      teacherId: w.teacherA._id,
      date: '2026-06-01',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-06-01T03:30:00.000Z'),
      endAt: new Date('2026-06-01T04:30:00.000Z'),
      status: 'scheduled',
      coverageLogged: true,
      topics: [{ topicId: w.topicId1, status: 'completed' }],
    });
    const dppToday = await request(app)
      .post('/api/v1/tests/dpp/from-today')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ batchId: String(w.batchA._id), subjectId: String(w.subject._id), questionCount: 5 });
    expect(dppToday.status).toBe(201);
    const dppQIds = dppToday.body.data.test.items.map((i) => String(i.questionId));
    expect(dppQIds).not.toContain(String(qDesc._id));

    // Revision quiz & Revision DPP exclude descriptive
    await RevisionItem.create({
      studentId: w.studentA._id,
      batchId: w.batchA._id,
      subjectId: w.subject._id,
      topicId: w.topicId1,
      wrongCount: 1,
      level: 0,
      mastered: false,
      lastResult: 'pending',
      nextRevisionAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    const revQuiz = await request(app)
      .post('/api/v1/revision/quiz')
      .set('Authorization', `Bearer ${w.stuATok}`)
      .send({ topicIds: [String(w.topicId1)] });
    expect([200, 201]).toContain(revQuiz.status);
    if (revQuiz.body.data.testId) {
      const rqDoc = await Test.findById(revQuiz.body.data.testId).lean();
      expect(rqDoc.items.map((i) => String(i.questionId))).not.toContain(String(qDesc._id));
    }

    const revDpp = await request(app)
      .post('/api/v1/revision/dpp')
      .set('Authorization', `Bearer ${w.teachATok}`)
      .send({
        batchId: String(w.batchA._id),
        subjectId: String(w.subject._id),
        topicIds: [String(w.topicId1)],
        count: 5,
      });
    expect(revDpp.status).toBe(201);
    const revDppTestId = revDpp.body.data.testId;
    const revDppDoc = await Test.findById(revDppTestId).lean();
    expect(revDppDoc.items.map((i) => String(i.questionId))).not.toContain(String(qDesc._id));
    expect(revDppDoc.items.map((i) => String(i.questionId))).toContain(String(qNum._id));
    expect(revDppDoc.items.map((i) => String(i.questionId))).toContain(String(qFill._id));
  });

  it('sectioned exam end-to-end: shuffle inside section, incomplete numerical, zero leak, all submit paths, marking, concurrency, suppression & final score', async () => {
    const w = await seedWorld();
    const o1 = new mongoose.Types.ObjectId();
    const o2 = new mongoose.Types.ObjectId();
    const [qMcq, qNum, qFill, qDesc] = await Promise.all([
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId1,
        type: 'single',
        text: 'Pick A',
        normalizedText: 'pick a',
        options: [{ _id: o1, text: 'A' }, { _id: o2, text: 'B' }],
        correct: [o1],
        explanation: 'Secret MCQ exp',
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId1,
        type: 'numerical',
        text: 'What is 10 / 2?',
        normalizedText: 'what is 10 / 2?',
        numericalAnswer: '5',
        numericalTolerance: '0.1',
        explanation: 'Secret NUM exp',
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId2,
        type: 'fillblank',
        text: 'Light bounces: ____',
        normalizedText: 'light bounces:',
        acceptedAnswers: ['Reflection', 'પરાવર્તન'],
        explanation: 'Secret FILL exp',
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
      Question.create({
        subjectId: w.subject._id,
        topicId: w.topicId2,
        type: 'descriptive',
        text: 'Explain reflection laws.',
        normalizedText: 'explain reflection laws.',
        modelAnswer: 'Angle of incidence equals angle of reflection.',
        maxLength: 1000,
        status: 'active',
        approved: true,
        createdBy: w.admin._id,
      }),
    ]);

    // Create competition covering this window (Add #3: block finalise while marking pending!)
    const compRes = await request(app)
      .post('/api/v1/competitions')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        title: 'June Battle',
        courseId: String(w.course._id),
        academicYear: '2026-27',
        batchIds: [String(w.batchA._id), String(w.batchB._id)],
        startDate: '2026-06-01',
        endDate: '2026-06-01',
      });
    expect(compRes.status).toBe(201);
    const compId = compRes.body.data.id || compRes.body.data.competition?.id;

    // Create sectioned test for BOTH batches
    const tRes = await request(app)
      .post('/api/v1/tests')
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        title: 'Sectioned Exam 94',
        subjectId: String(w.subject._id),
        batchIds: [String(w.batchA._id), String(w.batchB._id)],
        opensAt: '2026-06-01T04:00:00.000Z',
        closesAt: '2026-06-01T06:00:00.000Z',
        durationMin: 60,
        negativeMarks: 1,
        shuffle: true,
        sections: [
          { key: 'secA', title: 'Section A — Objective', order: 0 },
          { key: 'secB', title: 'Section B — Written', order: 1 },
        ],
        items: [
          { questionId: String(qMcq._id), sectionId: 'secA', marks: 2 },
          { questionId: String(qNum._id), sectionId: 'secA', marks: 3 },
          { questionId: String(qFill._id), sectionId: 'secB', marks: 2 },
          { questionId: String(qDesc._id), sectionId: 'secB', marks: 5 },
        ],
      });
    expect(tRes.status).toBe(201);
    const testId = tRes.body.data.test.id;
    await request(app)
      .post(`/api/v1/tests/${testId}/publish`)
      .set('Authorization', `Bearer ${w.adminTok}`);

    // Student A starts attempt -> verify sections & zero leak
    const startA = await request(app)
      .post(`/api/v1/tests/${testId}/attempts`)
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(startA.status).toBe(200);
    const attA = startA.body.data.attempt;
    expect(attA.sections).toHaveLength(2);
    expect(attA.sections[0].maxMarks).toBe(5);
    expect(attA.sections[1].maxMarks).toBe(7);

    // Questions in Section A must precede Section B even with shuffle=true!
    const secIdA = attA.sections[0].id;
    const secIdB = attA.sections[1].id;
    expect(attA.questions[0].sectionId).toBe(secIdA);
    expect(attA.questions[1].sectionId).toBe(secIdA);
    expect(attA.questions[2].sectionId).toBe(secIdB);
    expect(attA.questions[3].sectionId).toBe(secIdB);

    // Zero leak of keys / modelAnswer / explanations during open test
    const rawStr = JSON.stringify(attA);
    expect(rawStr).not.toContain('Angle of incidence');
    expect(rawStr).not.toContain('numericalAnswer');
    expect(rawStr).not.toContain('acceptedAnswers');
    expect(rawStr).not.toContain('Secret ');

    // Student A autosaves incomplete numerical ("3.") + Gujarati fillblank + descriptive
    const saveA = await request(app)
      .patch(`/api/v1/attempts/${attA.id}`)
      .set('Authorization', `Bearer ${w.stuATok}`)
      .send({
        updates: [
          { questionId: String(qMcq._id), selected: [String(o1)], clientSeq: 1 },
          { questionId: String(qNum._id), numericAnswer: '3.', clientSeq: 1 }, // incomplete accepted!
          { questionId: String(qFill._id), textAnswer: 'પરાવર્તન', clientSeq: 1 },
          { questionId: String(qDesc._id), textAnswer: 'Incident equals reflected angle.', clientSeq: 1 },
        ],
      });
    expect(saveA.status).toBe(200);

    // Student A manual submit -> pending, score=null! (Add #5)
    const subA = await request(app)
      .post(`/api/v1/attempts/${attA.id}/submit`)
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(subA.status).toBe(200);
    expect(subA.body.data.attempt.gradingStatus).toBe('pending');
    expect(subA.body.data.attempt.score).toBe(null);

    // Student B starts & saves descriptive, then test closes -> cron sweep auto-submits as pending! (Add #5)
    const startB = await request(app)
      .post(`/api/v1/tests/${testId}/attempts`)
      .set('Authorization', `Bearer ${w.stuBTok}`);
    const attB = startB.body.data.attempt;
    await request(app)
      .patch(`/api/v1/attempts/${attB.id}`)
      .set('Authorization', `Bearer ${w.stuBTok}`)
      .send({
        updates: [
          { questionId: String(qDesc._id), textAnswer: 'Short answer', clientSeq: 1 },
        ],
      });

    // Add #2: Manual marking blocked BEFORE close!
    const preCloseQ = await request(app)
      .get(`/api/v1/tests/${testId}/manual-grading`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(preCloseQ.status).toBe(409);
    expect(preCloseQ.body.error.code).toBe('TEST_STILL_OPEN');

    // Advance past closesAt (06:00Z + 10s grace) and run cron sweep
    setClock(new Date('2026-06-01T06:00:20.000Z'));
    const sweep = await runAutoSubmitAttemptsSweep(new Date('2026-06-01T06:00:20.000Z'));
    expect(sweep.submittedCount).toBe(1);
    const attBDoc = await Attempt.findById(attB.id).lean();
    expect(attBDoc.status).toBe('auto_submitted');
    expect(attBDoc.gradingStatus).toBe('pending');
    expect(attBDoc.score).toBe(null);

    // Add #1: Teacher A sees ONLY Student A (batchA), cannot mark Student B (batchB)!
    const qTeachA = await request(app)
      .get(`/api/v1/tests/${testId}/manual-grading`)
      .set('Authorization', `Bearer ${w.teachATok}`);
    expect(qTeachA.status).toBe(200);
    expect(qTeachA.body.data.attempts).toHaveLength(1);
    expect(qTeachA.body.data.attempts[0].studentId).toBe(String(w.studentA._id));

    const forbidMarkB = await request(app)
      .patch(`/api/v1/attempts/${attB.id}/manual-grade`)
      .set('Authorization', `Bearer ${w.teachATok}`)
      .send({ expectedGradingRevision: 0, grades: [{ questionId: String(qDesc._id), marks: 2 }] });
    expect(forbidMarkB.status).toBe(403);

    // Add #3: While pending -> ranks/avg/leaderboard/XP/history/reports suppressed & competition finalise blocked!
    const resPending = await request(app)
      .get(`/api/v1/tests/${testId}/results`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(resPending.status).toBe(200);
    expect(resPending.body.data.hasPendingMarking).toBe(true);
    expect(resPending.body.data.summary.avgScore).toBe(null);
    expect(resPending.body.data.rows.every((r) => r.rank === null)).toBe(true);

    const perfPending = await request(app)
      .get(`/api/v1/performance?batchId=${w.batchA._id}`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(perfPending.status).toBe(200);
    expect(perfPending.body.data.assessmentBoard.top).toHaveLength(0);

    const xpPending = await request(app)
      .get('/api/v1/gamification/me')
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(xpPending.status).toBe(200);
    expect(xpPending.body.data.totalXp).toBe(0);

    const histPending = await request(app)
      .get(`/api/v1/users/${w.studentA._id}/history`)
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(histPending.status).toBe(200);
    expect(histPending.body.data.years[0].assessments[0].status).toBe('marking_pending');

    const repPending = await request(app)
      .get('/api/v1/reports/performance')
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(repPending.status).toBe(200);
    const rowA = repPending.body.data.report.rows.find((r) => r.studentName === 'Student A');
    expect(rowA.status).toBe('marking_pending');
    expect(rowA.score).toBe(null);

    // Move clock to next day so competition endDate passed, verify finalise BLOCKED!
    setClock(new Date('2026-06-02T04:00:00.000Z'));
    const finBlocked = await request(app)
      .post(`/api/v1/competitions/${compId}/finalise`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(finBlocked.status).toBe(409);
    expect(finBlocked.body.error.code).toBe('COMPETITION_NOT_READY');
    expect(JSON.stringify(finBlocked.body)).toMatch(/manual|pending/i);

    // Add #4: Concurrent manual grade vs manual grade -> one 200, one 409!
    const [mg1, mg2] = await Promise.all([
      request(app)
        .patch(`/api/v1/attempts/${attA.id}/manual-grade`)
        .set('Authorization', `Bearer ${w.teachATok}`)
        .send({ expectedGradingRevision: 0, grades: [{ questionId: String(qDesc._id), marks: 4, feedback: 'Good points' }] }),
      request(app)
        .patch(`/api/v1/attempts/${attA.id}/manual-grade`)
        .set('Authorization', `Bearer ${w.adminTok}`)
        .send({ expectedGradingRevision: 0, grades: [{ questionId: String(qDesc._id), marks: 3, feedback: 'Decent' }] }),
    ]);
    const mgStatuses = [mg1.status, mg2.status].sort();
    expect(mgStatuses).toEqual([200, 409]);

    // Student A got result ready notification (to student AND parent!)
    const notices = await Notification.find({ type: 'test_graded' }).lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual(
      [String(w.studentA._id), String(w.parent._id)].sort()
    );

    // Mark Student B (< half marks = 2/5 -> descriptiveIsCorrect === false)
    const mgB = await request(app)
      .patch(`/api/v1/attempts/${attB.id}/manual-grade`)
      .set('Authorization', `Bearer ${w.teachBTok}`)
      .send({ expectedGradingRevision: 0, grades: [{ questionId: String(qDesc._id), marks: 2, feedback: 'Missing law' }] });
    expect(mgB.status).toBe(200);
    expect(mgB.body.data.gradingStatus).toBe('complete');

    // Verify descriptiveIsCorrect & incomplete numerical = unanswered (NO negative!)
    const finalAttA = await Attempt.findById(attA.id).lean();
    expect(finalAttA.gradingStatus).toBe('complete');
    const winningDescMarks = mg1.status === 200 ? 4 : 3;
    // MCQ (+2) + Numerical incomplete (0, no -1!) + Fillblank Gujarati (+2) + Desc (4 or 3)
    expect(finalAttA.score).toBe(2 + 0 + 2 + winningDescMarks);

    const finalAttB = await Attempt.findById(attB.id).lean();
    const descAnsB = finalAttB.answers.find((a) => String(a.questionId) === String(qDesc._id));
    expect(descAnsB.isCorrect).toBe(false); // 2/5 < half!

    // Ranks now unlocked!
    const resDone = await request(app)
      .get(`/api/v1/tests/${testId}/results`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(resDone.body.data.hasPendingMarking).toBe(false);
    expect(resDone.body.data.rows.find((r) => r.studentId === String(w.studentA._id)).rank).toBe(1);

    // Regrade descriptive with correct_key MUST be rejected; regrade numerical key works!
    const badRegrade = await request(app)
      .post(`/api/v1/tests/${testId}/regrade`)
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ action: 'correct_key', questionId: String(qDesc._id), reason: 'bad' });
    expect(badRegrade.status).toBe(400);
    expect(badRegrade.body.error.code).toBe('DESCRIPTIVE_NO_KEY');

    const numRegrade = await request(app)
      .post(`/api/v1/tests/${testId}/regrade`)
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({
        action: 'correct_key',
        questionId: String(qNum._id),
        correctedNumericalAnswer: '5.5',
        correctedTolerance: '0.2',
        alsoUpdateBank: true,
      });
    expect(numRegrade.status).toBe(200);
    const clonedNum = await Question.findOne({ replacesQuestionId: qNum._id }).lean();
    expect(clonedNum.numericalAnswer).toBe('5.5');
    expect(clonedNum.numericalTolerance).toBe('0.2');

    // Stale manual grade after regrade MUST 409 (shared gradingRevision!)
    const staleAfterRegrade = await request(app)
      .patch(`/api/v1/attempts/${attA.id}/manual-grade`)
      .set('Authorization', `Bearer ${w.adminTok}`)
      .send({ expectedGradingRevision: 1, grades: [{ questionId: String(qDesc._id), marks: 5 }] });
    expect(staleAfterRegrade.status).toBe(409);
    expect(staleAfterRegrade.body.error.code).toBe('GRADING_REVISION_CONFLICT');

    // Competition finalise NOW succeeds!
    const finOk = await request(app)
      .post(`/api/v1/competitions/${compId}/finalise`)
      .set('Authorization', `Bearer ${w.adminTok}`);
    expect(finOk.status).toBe(200);
    expect(finOk.body.data.status || finOk.body.data.competition?.status).toBe('finalised');
  });

  it('bookmarks return new fields post-close and withhold them when question is in an open test', async () => {
    const w = await seedWorld();
    const qDesc = await Question.create({
      subjectId: w.subject._id,
      topicId: w.topicId1,
      type: 'descriptive',
      text: 'Define inertia',
      normalizedText: 'define inertia',
      modelAnswer: 'Secret inertia model answer',
      maxLength: 1000,
      status: 'active',
      approved: true,
      createdBy: w.admin._id,
    });
    const closedTest = await Test.create({
      kind: 'test',
      title: 'Closed Desc Test',
      batchIds: [w.batchA._id],
      subjectId: w.subject._id,
      items: [{ questionId: qDesc._id, marks: 5 }],
      maxMarks: 5,
      opensAt: new Date('2026-05-01T04:00:00.000Z'),
      closesAt: new Date('2026-05-01T06:00:00.000Z'),
      durationMin: 30,
      published: true,
      createdBy: w.admin._id,
    });
    await Attempt.create({
      testId: closedTest._id,
      batchId: w.batchA._id,
      studentId: w.studentA._id,
      status: 'submitted',
      gradingStatus: 'complete',
      score: 5,
      startedAt: new Date('2026-05-01T04:05:00.000Z'),
      deadlineAt: new Date('2026-05-01T04:35:00.000Z'),
      submittedAt: new Date('2026-05-01T04:20:00.000Z'),
      answers: [{ questionId: qDesc._id, topicId: w.topicId1, textAnswer: 'Inertia resists change.', marks: 5, isCorrect: true }],
    });

    const bmRes = await request(app)
      .post('/api/v1/bookmarks')
      .set('Authorization', `Bearer ${w.stuATok}`)
      .send({ kind: 'question', refId: String(qDesc._id) });
    expect(bmRes.status).toBe(201);

    const list1 = await request(app)
      .get('/api/v1/bookmarks?kind=question')
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(list1.status).toBe(200);
    expect(list1.body.data[0].question.modelAnswer).toBe('Secret inertia model answer');

    // Now reuse qDesc in an OPEN test -> bookmark MUST withhold modelAnswer!
    await Test.create({
      kind: 'test',
      title: 'Open Desc Test',
      batchIds: [w.batchA._id],
      subjectId: w.subject._id,
      items: [{ questionId: qDesc._id, marks: 5 }],
      maxMarks: 5,
      opensAt: new Date('2026-06-01T03:00:00.000Z'),
      closesAt: new Date('2026-06-01T08:00:00.000Z'),
      durationMin: 30,
      published: true,
      createdBy: w.admin._id,
    });
    const list2 = await request(app)
      .get('/api/v1/bookmarks?kind=question')
      .set('Authorization', `Bearer ${w.stuATok}`);
    expect(list2.status).toBe(200);
    expect(list2.body.data[0].question.modelAnswer).toBeUndefined();
    expect(list2.body.data[0].question.answerWithheldReason).toBeTruthy();
  });
});
