import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Mock Cloudinary so real submission endpoints can verify uploaded test files cleanly.
vi.mock('cloudinary', async () => {
  const actual = await vi.importActual('cloudinary');
  return {
    ...actual,
    v2: {
      ...actual.v2,
      config: vi.fn(),
      api: {
        ...actual.v2.api,
        resource: vi.fn(async (publicId) => ({
          public_id: publicId,
          resource_type: 'raw',
          type: 'authenticated',
          format: 'pdf',
          bytes: 1024,
          secure_url: `https://res.cloudinary.com/mock/${publicId}`,
        })),
      },
      uploader: {
        ...actual.v2.uploader,
        destroy: vi.fn(async () => ({ result: 'ok' })),
      },
      utils: {
        ...actual.v2.utils,
        api_sign_request: vi.fn(() => 'mock-sig'),
        private_download_url: vi.fn((publicId) => `https://res.cloudinary.com/dl/${publicId}`),
      },
    },
  };
});

// Mock download buffer verification (magic PDF header) so submission endpoint accepts mock PDFs.
vi.mock('../src/services/studyFiles.service.js', async () => {
  const actual = await vi.importActual('../src/services/studyFiles.service.js');
  return {
    ...actual,
    verifyStudyFileList: vi.fn(async ({ files = [] }) => ({
      verifiedFiles: files.map((f) => ({
        publicId: f.publicId,
        url: `https://res.cloudinary.com/mock/${f.publicId}`,
        type: f.type || 'application/pdf',
        name: f.name || 'homework.pdf',
        size: f.size || 1024,
      })),
    })),
    deleteStudyFilesBatch: vi.fn(async () => ({})),
  };
});

import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import {
  computeAverageXp,
  computeMergedEnrollmentIntervals,
  evaluateBadgesPure,
  isEligibleForCompetition,
  scoreAttemptForXpPure,
} from '../src/services/gamification.service.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Lecture } from '../src/models/Lecture.js';
import { Attendance } from '../src/models/Attendance.js';
import { Assignment } from '../src/models/Assignment.js';
import { Submission } from '../src/models/Submission.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Competition } from '../src/models/Competition.js';
import { ActivityLog } from '../src/models/ActivityLog.js';

const PREFIX = `e92_${Date.now()}`;

function tok(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 },
    getEnv().JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Section 9.2 — FE2: XP, Badges & Batch Competitions', () => {
  let app;
  const track = {
    users: [],
    courses: [],
    subjects: [],
    batches: [],
    enrollments: [],
    lectures: [],
    assignments: [],
    questions: [],
    tests: [],
    competitions: [],
  };

  let cachedHash;
  const makeUser = async (overrides) => {
    if (!cachedHash) cachedHash = await bcrypt.hash('Pass92!123', 4);
    const u = await User.create({
      username: `${PREFIX}_${track.users.length}_${Math.random().toString(36).slice(2, 6)}`,
      name: `User ${track.users.length}`,
      role: 'student',
      email: `${PREFIX}_${track.users.length}@example.com`,
      status: 'active',
      passwordHash: cachedHash,
      mustChangePassword: false,
      ...overrides,
    });
    track.users.push(u._id);
    return u;
  };

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI_TEST);
    }
    await Competition.createIndexes();
    app = createApp({
      clientUrl: 'http://localhost:5173',
      enableRateLimit: false,
      enableAuthRateLimit: false,
      enablePublicRateLimit: false,
    });
  });

  afterEach(() => {
    resetClock();
  });

  afterAll(async () => {
    resetClock();
    if (track.competitions.length) {
      await ActivityLog.deleteMany({ entityId: { $in: track.competitions } });
      await Competition.deleteMany({ _id: { $in: track.competitions } });
    }
    if (track.tests.length) {
      await Attempt.deleteMany({ testId: { $in: track.tests } });
      await Test.deleteMany({ _id: { $in: track.tests } });
    }
    if (track.questions.length) await Question.deleteMany({ _id: { $in: track.questions } });
    if (track.assignments.length) {
      await Submission.deleteMany({ assignmentId: { $in: track.assignments } });
      await Assignment.deleteMany({ _id: { $in: track.assignments } });
    }
    if (track.lectures.length) {
      await Attendance.deleteMany({ lectureId: { $in: track.lectures } });
      await Lecture.deleteMany({ _id: { $in: track.lectures } });
    }
    if (track.enrollments.length) await Enrollment.deleteMany({ _id: { $in: track.enrollments } });
    if (track.batches.length) await Batch.deleteMany({ _id: { $in: track.batches } });
    if (track.subjects.length) await Subject.deleteMany({ _id: { $in: track.subjects } });
    if (track.courses.length) await Course.deleteMany({ _id: { $in: track.courses } });
    if (track.users.length) await User.deleteMany({ _id: { $in: track.users } });
  });

  it('pure helpers: half-of-days eligibility, interval union, average XP rounding, zero-answered rule (#1) & badges', () => {
    // 10-day window [2027-01-01, 2027-01-10]: need >= 5 days
    const fourDays = computeMergedEnrollmentIntervals({
      enrollments: [{ from: '2027-01-07', to: null }],
      startDate: '2027-01-01',
      endDate: '2027-01-10',
    });
    expect(fourDays.enrolledDays).toBe(4);
    expect(isEligibleForCompetition(fourDays.enrolledDays, 10)).toBe(false);

    const fiveDays = computeMergedEnrollmentIntervals({
      enrollments: [{ from: '2027-01-06', to: null }],
      startDate: '2027-01-01',
      endDate: '2027-01-10',
    });
    expect(fiveDays.enrolledDays).toBe(5);
    expect(isEligibleForCompetition(fiveDays.enrolledDays, 10)).toBe(true);

    // Multiple overlapping enrollments in same batch never double-count days
    const unionDays = computeMergedEnrollmentIntervals({
      enrollments: [
        { from: '2027-01-01', to: '2027-01-04' }, // days 1,2,3 (exclusive to)
        { from: '2027-01-03', to: '2027-01-06' }, // days 3,4,5
      ],
      startDate: '2027-01-01',
      endDate: '2027-01-10',
    });
    expect(unionDays.enrolledDays).toBe(5);
    expect(isEligibleForCompetition(unionDays.enrolledDays, 10)).toBe(true);

    // 5-day window needs >= 3 days (exact integer check: 2*2=4 < 5, 3*2=6 >= 5)
    expect(isEligibleForCompetition(2, 5)).toBe(false);
    expect(isEligibleForCompetition(3, 5)).toBe(true);

    expect(computeAverageXp(100, 3)).toBe(33.33);
    expect(computeAverageXp(0, 0)).toBeNull();

    // Addition #1: empty manual submit AND empty auto submit earn 0 XP & unlock NO badges
    const closedTest = {
      kind: 'test',
      published: true,
      closesAt: new Date('2027-01-05T10:00:00Z'),
      items: [{ questionId: new mongoose.Types.ObjectId(), marks: 10, voided: false }],
    };
    const nowAfter = new Date('2027-01-06T10:00:00Z');

    const emptyManual = scoreAttemptForXpPure({
      attempt: { status: 'submitted', score: 0, notScored: false, answers: [{ selected: [] }] },
      test: closedTest,
      now: nowAfter,
    });
    expect(emptyManual.counted).toBe(false);
    expect(emptyManual.xp).toBe(0);

    const emptyAuto = scoreAttemptForXpPure({
      attempt: { status: 'auto_submitted', score: 0, notScored: false, answers: [] },
      test: closedTest,
      now: nowAfter,
    });
    expect(emptyAuto.counted).toBe(false);
    expect(emptyAuto.xp).toBe(0);

    // Unclosed test earns nothing
    const beforeClose = scoreAttemptForXpPure({
      attempt: { status: 'submitted', score: 10, notScored: false, hasAnswered: true },
      test: closedTest,
      now: new Date('2027-01-04T10:00:00Z'),
    });
    expect(beforeClose.xp).toBe(0);

    // Revision quiz earns nothing
    const revAttempt = scoreAttemptForXpPure({
      attempt: { status: 'submitted', score: 10, notScored: false, hasAnswered: true },
      test: { ...closedTest, kind: 'revision' },
      now: nowAfter,
    });
    expect(revAttempt.xp).toBe(0);

    // Perfect score gets base 20 + high 10 + top 15 = 45 XP
    const perfect = scoreAttemptForXpPure({
      attempt: { status: 'submitted', score: 10, notScored: false, hasAnswered: true },
      test: closedTest,
      now: nowAfter,
    });
    expect(perfect.xp).toBe(45);
    expect(perfect.isSharp).toBe(true);
    expect(perfect.isPerfect).toBe(true);

    // Voided all -> 0 XP
    const voided = scoreAttemptForXpPure({
      attempt: { status: 'submitted', score: 10, notScored: false, hasAnswered: true },
      test: { ...closedTest, items: [{ questionId: new mongoose.Types.ObjectId(), marks: 10, voided: true }] },
      now: nowAfter,
    });
    expect(voided.xp).toBe(0);

    const badges = evaluateBadgesPure({
      totalXp: 500,
      confirmedPresentCount: 10,
      onTimeAssignmentCount: 5,
      longestQuizStreak: 7,
      sharpScoreCount: 3,
      perfectScoreCount: 1,
    });
    expect(badges.find((b) => b.key === 'first_steps').earned).toBe(true);
    expect(badges.find((b) => b.key === 'regular_learner').earned).toBe(true);
    expect(badges.find((b) => b.key === 'attendance_star').earned).toBe(false);
    expect(badges.find((b) => b.key === 'on_time_pro').earned).toBe(true);
    expect(badges.find((b) => b.key === 'quiz_streak_7').earned).toBe(true);
    expect(badges.find((b) => b.key === 'sharp_scorer').earned).toBe(true);
    expect(badges.find((b) => b.key === 'perfect_score').earned).toBe(true);
    expect(badges.find((b) => b.key === 'xp_500').earned).toBe(true);
  });

  it('XP recalculation, real return->resubmit endpoints (#2), empty submit (#1), unclosed guard, transfer & privacy', async () => {
    setClock(new Date('2027-01-05T06:00:00.000Z')); // 11:30 IST

    const admin = await makeUser({ role: 'admin', name: 'Admin 92' });
    const teacherA = await makeUser({ role: 'teacher', name: 'Teacher A' });
    const teacherB = await makeUser({ role: 'teacher', name: 'Teacher B' });
    const parent = await makeUser({ role: 'parent', name: 'Parent 92' });
    const otherParent = await makeUser({ role: 'parent', name: 'Other Parent' });
    const student = await makeUser({
      role: 'student',
      name: 'Aarav Patel',
      studentProfile: { admissionNo: `${PREFIX}_ADM1`, parentIds: [parent._id] },
    });
    const classmate = await makeUser({
      role: 'student',
      name: 'Diya Shah',
      studentProfile: { admissionNo: `${PREFIX}_ADM2` },
    });

    const course = await Course.create({ name: `${PREFIX} Std 10`, medium: 'English', status: 'active' });
    track.courses.push(course._id);
    const subject = await Subject.create({ courseId: course._id, name: `${PREFIX} Maths`, status: 'active' });
    track.subjects.push(subject._id);

    const batchA = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} Batch A`,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      teaching: [{ subjectId: subject._id, teacherId: teacherA._id }],
    });
    const batchB = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} Batch B`,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 2,
      status: 'active',
      teaching: [{ subjectId: subject._id, teacherId: teacherB._id }],
    });
    track.batches.push(batchA._id, batchB._id);

    // Student transferred from Batch A (Jan 1–3) to Batch B (Jan 3 onward)
    const e1 = await Enrollment.create({
      studentId: student._id,
      batchId: batchA._id,
      academicYear: '2026-27',
      status: 'transferred',
      from: '2027-01-01',
      to: '2027-01-03',
    });
    const e2 = await Enrollment.create({
      studentId: student._id,
      batchId: batchB._id,
      academicYear: '2026-27',
      status: 'active',
      from: '2027-01-03',
    });
    const e3 = await Enrollment.create({
      studentId: classmate._id,
      batchId: batchB._id,
      academicYear: '2026-27',
      status: 'active',
      from: '2027-01-01',
    });
    track.enrollments.push(e1._id, e2._id, e3._id);

    // Lectures: Batch A Jan 2 (present confirmed = +5), Batch B Jan 4 (present confirmed = +5),
    // Batch B Jan 4 cancelled (+0), Batch B Jan 4 unconfirmed (+0)
    const [lecA, lecB, lecBCancel, lecBUnconf] = await Lecture.create([
      {
        batchId: batchA._id, subjectId: subject._id, teacherId: teacherA._id,
        date: '2027-01-02', startMin: 540, endMin: 600,
        startAt: new Date('2027-01-02T03:30:00Z'), endAt: new Date('2027-01-02T04:30:00Z'),
        status: 'completed', attendanceMarked: true,
      },
      {
        batchId: batchB._id, subjectId: subject._id, teacherId: teacherB._id,
        date: '2027-01-04', startMin: 540, endMin: 600,
        startAt: new Date('2027-01-04T03:30:00Z'), endAt: new Date('2027-01-04T04:30:00Z'),
        status: 'completed', attendanceMarked: true,
      },
      {
        batchId: batchB._id, subjectId: subject._id, teacherId: teacherB._id,
        date: '2027-01-04', startMin: 600, endMin: 660,
        startAt: new Date('2027-01-04T04:30:00Z'), endAt: new Date('2027-01-04T05:30:00Z'),
        status: 'cancelled', attendanceMarked: true,
      },
      {
        batchId: batchB._id, subjectId: subject._id, teacherId: teacherB._id,
        date: '2027-01-04', startMin: 660, endMin: 720,
        startAt: new Date('2027-01-04T05:30:00Z'), endAt: new Date('2027-01-04T06:30:00Z'),
        status: 'completed', attendanceMarked: true,
      },
    ]);
    track.lectures.push(lecA._id, lecB._id, lecBCancel._id, lecBUnconf._id);

    await Attendance.create([
      { lectureId: lecA._id, studentId: student._id, batchId: batchA._id, subjectId: subject._id, date: '2027-01-02', status: 'present', confirmed: true },
      { lectureId: lecB._id, studentId: student._id, batchId: batchB._id, subjectId: subject._id, date: '2027-01-04', status: 'present', confirmed: true },
      { lectureId: lecBCancel._id, studentId: student._id, batchId: batchB._id, subjectId: subject._id, date: '2027-01-04', status: 'present', confirmed: true },
      { lectureId: lecBUnconf._id, studentId: student._id, batchId: batchB._id, subjectId: subject._id, date: '2027-01-04', status: 'present', confirmed: false },
    ]);

    // Real Assignment return -> resubmit endpoints (Addition #2)
    const aOnTime = await Assignment.create({
      batchId: batchB._id, subjectId: subject._id, teacherId: teacherB._id,
      title: 'HW OnTime', dueAt: new Date('2027-01-06T12:00:00Z'), maxMarks: 20, createdDate: '2027-01-04',
    });
    const aLate = await Assignment.create({
      batchId: batchB._id, subjectId: subject._id, teacherId: teacherB._id,
      title: 'HW LateResub', dueAt: new Date('2027-01-05T10:00:00Z'), maxMarks: 20, createdDate: '2027-01-04',
    });
    track.assignments.push(aOnTime._id, aLate._id);

    const filePayload = { files: [{ publicId: `${PREFIX}/hw.pdf`, type: 'application/pdf', name: 'hw.pdf', size: 1024 }] };

    // 1. Submit HW OnTime -> +15 XP
    const sub1Res = await request(app)
      .put(`/api/v1/assignments/${aOnTime._id}/submission`)
      .set('Authorization', `Bearer ${tok(student)}`)
      .send(filePayload);
    expect(sub1Res.status).toBe(200);
    const sub1Id = sub1Res.body.data.submission.id;

    let me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.status).toBe(200);
    expect(me.body.data.totalXp).toBe(25); // 5 (A) + 5 (B) + 15 (HW1)
    expect(me.body.data.batchLeaderboard.label).toBe('XP in this batch');
    expect(me.body.data.batchLeaderboard.myEntry.xp).toBe(20); // Batch B only (5 + 15), NOT 25!

    // 2. Teacher returns HW OnTime -> XP drops to 10 (returnedAt != null)
    const ret1 = await request(app)
      .post(`/api/v1/submissions/${sub1Id}/return`)
      .set('Authorization', `Bearer ${tok(teacherB)}`)
      .send({ note: 'Add step 2' });
    expect(ret1.status).toBe(200);

    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(10); // returned submission earns 0 until resubmitted!

    // 3. Resubmit HW OnTime BEFORE dueAt -> clears returnedAt, XP is +15 ONCE (total 25, NOT 40)
    const resub1 = await request(app)
      .put(`/api/v1/assignments/${aOnTime._id}/submission`)
      .set('Authorization', `Bearer ${tok(student)}`)
      .send(filePayload);
    expect(resub1.status).toBe(200);
    const savedSub1 = await Submission.findById(sub1Id).lean();
    expect(savedSub1.returnedAt).toBeNull();
    expect(savedSub1.isLate).toBe(false);

    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(25);

    // 4. Submit HW LateResub on time -> return -> move clock past dueAt -> resubmit late -> 0 XP!
    const sub2Res = await request(app)
      .put(`/api/v1/assignments/${aLate._id}/submission`)
      .set('Authorization', `Bearer ${tok(student)}`)
      .send(filePayload);
    expect(sub2Res.status).toBe(200);
    const sub2Id = sub2Res.body.data.submission.id;

    const ret2 = await request(app)
      .post(`/api/v1/submissions/${sub2Id}/return`)
      .set('Authorization', `Bearer ${tok(teacherB)}`)
      .send({ note: 'Redo' });
    expect(ret2.status).toBe(200);

    setClock(new Date('2027-01-05T12:00:00.000Z')); // past 10:00Z dueAt
    const resub2 = await request(app)
      .put(`/api/v1/assignments/${aLate._id}/submission`)
      .set('Authorization', `Bearer ${tok(student)}`)
      .send(filePayload);
    expect(resub2.status).toBe(200);
    const savedSub2 = await Submission.findById(sub2Id).lean();
    expect(savedSub2.returnedAt).toBeNull();
    expect(savedSub2.isLate).toBe(true);

    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(25); // late resubmission earned 0 XP!

    // Privacy check on leaderboard: zero classmate IDs / emails / admission numbers
    const lbRow = me.body.data.batchLeaderboard.top[0];
    expect(Object.keys(lbRow).sort()).toEqual(['isMe', 'name', 'rank', 'xp']);

    // Unclosed test vs closed test + regrade recalculation + empty manual submit (#1)
    const optA = new mongoose.Types.ObjectId();
    const optB = new mongoose.Types.ObjectId();
    const q = await Question.create({
      subjectId: subject._id,
      topicId: new mongoose.Types.ObjectId(),
      type: 'single',
      text: '2+2?',
      normalizedText: '2+2?',
      options: [{ _id: optA, text: '4' }, { _id: optB, text: '5' }],
      correct: [optA],
      status: 'active',
      approved: true,
      createdBy: teacherB._id,
    });
    track.questions.push(q._id);

    const openTest = await Test.create({
      kind: 'test',
      title: 'Open Test',
      batchIds: [batchB._id],
      subjectId: subject._id,
      date: '2027-01-05',
      opensAt: new Date('2027-01-05T00:00:00Z'),
      closesAt: new Date('2027-01-06T00:00:00Z'),
      durationMin: 30,
      maxMarks: 10,
      published: true,
      items: [{ questionId: q._id, marks: 10, voided: false }],
      createdBy: teacherB._id,
    });
    const revQuiz = await Test.create({
      kind: 'revision',
      title: 'Rev Quiz',
      batchIds: [batchB._id],
      subjectId: subject._id,
      studentId: student._id,
      opensAt: new Date('2027-01-01T00:00:00Z'),
      closesAt: new Date('2027-01-02T00:00:00Z'),
      maxMarks: 10,
      published: true,
      items: [{ questionId: q._id, marks: 10, voided: false }],
      createdBy: teacherB._id,
    });
    track.tests.push(openTest._id, revQuiz._id);

    await Attempt.create([
      {
        testId: openTest._id, studentId: student._id, batchId: batchB._id,
        status: 'submitted', submittedAt: new Date('2027-01-05T06:00:00Z'), score: 10,
        answers: [{ questionId: q._id, topicId: q.topicId, selected: [optA], isCorrect: true, marks: 10 }],
      },
      {
        // Classmate submits MANUALLY with zero answered questions (#1)
        testId: openTest._id, studentId: classmate._id, batchId: batchB._id,
        status: 'submitted', submittedAt: new Date('2027-01-05T06:00:00Z'), score: 0,
        answers: [{ questionId: q._id, topicId: q.topicId, selected: [], isCorrect: null, marks: 0 }],
      },
      {
        // Revision quiz must NEVER grant XP
        testId: revQuiz._id, studentId: student._id, batchId: batchB._id,
        status: 'submitted', submittedAt: new Date('2027-01-01T10:00:00Z'), score: 10,
        answers: [{ questionId: q._id, topicId: q.topicId, selected: [optA], isCorrect: true, marks: 10 }],
      },
    ]);

    // While test is still open: score-based XP and perfect_score badge stay hidden!
    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(25);
    expect(me.body.data.badges.find((b) => b.key === 'perfect_score').earned).toBe(false);

    // Move clock past close -> +45 XP (20 base + 10 + 15) and perfect_score earned!
    setClock(new Date('2027-01-06T01:00:00.000Z'));
    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(70);
    expect(me.body.data.badges.find((b) => b.key === 'perfect_score').earned).toBe(true);

    // Classmate's manual empty submit earned 0 XP & NO badges (#1)!
    const cm = await request(app)
      .get(`/api/v1/gamification/students/${classmate._id}`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(cm.body.data.totalXp).toBe(0);
    expect(cm.body.data.earnedBadgeCount).toBe(0);

    // Regrade drops student score to 0 -> loses bonuses & perfect_score badge automatically!
    await Attempt.updateOne({ testId: openTest._id, studentId: student._id }, { $set: { score: 0 } });
    me = await request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(student)}`);
    expect(me.body.data.totalXp).toBe(45); // 25 + 20 base (no 75%/90% bonus)
    expect(me.body.data.badges.find((b) => b.key === 'perfect_score').earned).toBe(false);

    // Role & privacy checks (Answer #3: parent sees ONLY child's XP & badges)
    const pOk = await request(app)
      .get(`/api/v1/gamification/students/${student._id}`)
      .set('Authorization', `Bearer ${tok(parent)}`);
    expect(pOk.status).toBe(200);
    expect(pOk.body.data.batchLeaderboard).toBeUndefined();

    const pDenyOther = await request(app)
      .get(`/api/v1/gamification/students/${student._id}`)
      .set('Authorization', `Bearer ${tok(otherParent)}`);
    expect(pDenyOther.status).toBe(403);

    const pDenyLb = await request(app)
      .get(`/api/v1/gamification/batches/${batchB._id}/leaderboard`)
      .set('Authorization', `Bearer ${tok(parent)}`);
    expect(pDenyLb.status).toBe(403);

    const sDenyOther = await request(app)
      .get(`/api/v1/gamification/students/${classmate._id}`)
      .set('Authorization', `Bearer ${tok(student)}`);
    expect(sDenyOther.status).toBe(403);

    const tADenyB = await request(app)
      .get(`/api/v1/gamification/batches/${batchB._id}/leaderboard`)
      .set('Authorization', `Bearer ${tok(teacherA)}`);
    expect(tADenyB.status).toBe(403);

    const pDenyComp = await request(app)
      .get('/api/v1/competitions')
      .set('Authorization', `Bearer ${tok(parent)}`);
    expect(pDenyComp.status).toBe(403);
  });

  it('Competitions: validations (#4), half-days eligibility, unpublished offline block & auto-submit (#3), unmarked warning, double finalise race & immutable snapshot', async () => {
    setClock(new Date('2027-02-01T04:00:00.000Z')); // 09:30 IST

    const admin = await makeUser({ role: 'admin', name: 'Admin Comp' });
    const teacher1 = await makeUser({ role: 'teacher', name: 'T1' });
    const teacherOut = await makeUser({ role: 'teacher', name: 'T Outside' });
    const sA1 = await makeUser({ role: 'student', name: 'SA1' });
    const sA2Short = await makeUser({ role: 'student', name: 'SA2 Short' }); // enrolled only 4/10 days -> EXCLUDED!
    const sB1 = await makeUser({ role: 'student', name: 'SB1' });

    const course1 = await Course.create({ name: `${PREFIX} C1`, medium: 'English', status: 'active' });
    const course2 = await Course.create({ name: `${PREFIX} C2`, medium: 'English', status: 'active' });
    track.courses.push(course1._id, course2._id);
    const subj = await Subject.create({ courseId: course1._id, name: `${PREFIX} Phy`, status: 'active' });
    track.subjects.push(subj._id);

    const b1 = await Batch.create({
      courseId: course1._id, name: `${PREFIX} B1`, academicYear: '2026-27', capacity: 30, status: 'active',
      teaching: [{ subjectId: subj._id, teacherId: teacher1._id }],
    });
    const b2 = await Batch.create({
      courseId: course1._id, name: `${PREFIX} B2`, academicYear: '2026-27', capacity: 30, status: 'active',
      teaching: [],
    });
    const bDiffYear = await Batch.create({
      courseId: course1._id, name: `${PREFIX} B2027`, academicYear: '2027-28', capacity: 30, status: 'active',
    });
    const bDiffCourse = await Batch.create({
      courseId: course2._id, name: `${PREFIX} BOtherC`, academicYear: '2026-27', capacity: 30, status: 'active',
    });
    const bArchived = await Batch.create({
      courseId: course1._id, name: `${PREFIX} BArch`, academicYear: '2026-27', capacity: 30, status: 'archived',
    });
    track.batches.push(b1._id, b2._id, bDiffYear._id, bDiffCourse._id, bArchived._id);

    // Rejections (Addition #4 + core rules)
    expect(
      (await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(admin)}`).send({
        title: 'Past Start', courseId: course1._id, batchIds: [b1._id, b2._id],
        startDate: '2027-01-31', endDate: '2027-02-10',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(admin)}`).send({
        title: 'Diff Year', courseId: course1._id, batchIds: [b1._id, bDiffYear._id],
        startDate: '2027-02-01', endDate: '2027-02-10',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(admin)}`).send({
        title: 'Diff Course', courseId: course1._id, batchIds: [b1._id, bDiffCourse._id],
        startDate: '2027-02-01', endDate: '2027-02-10',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(admin)}`).send({
        title: 'Archived', courseId: course1._id, batchIds: [b1._id, bArchived._id],
        startDate: '2027-02-01', endDate: '2027-02-10',
      })).status
    ).toBe(400);

    expect(
      (await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(teacher1)}`).send({
        title: 'No Teacher', courseId: course1._id, batchIds: [b1._id, b2._id],
        startDate: '2027-02-01', endDate: '2027-02-10',
      })).status
    ).toBe(403);

    // Create valid 10-day competition [2027-02-01, 2027-02-10]
    const createRes = await request(app)
      .post('/api/v1/competitions')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({
        title: 'Feb Showdown',
        courseId: course1._id,
        batchIds: [b1._id, b2._id],
        startDate: '2027-02-01',
        endDate: '2027-02-10',
      });
    expect(createRes.status).toBe(201);
    const compId = createRes.body.data.id;
    track.competitions.push(compId);

    // Teacher outside cannot view
    expect(
      (await request(app).get(`/api/v1/competitions/${compId}`).set('Authorization', `Bearer ${tok(teacherOut)}`)).status
    ).toBe(403);
    // Teacher in B1 can view
    expect(
      (await request(app).get(`/api/v1/competitions/${compId}`).set('Authorization', `Bearer ${tok(teacher1)}`)).status
    ).toBe(200);

    // Enrollments:
    // sA1 in B1 for all 10 days (eligible)
    // sA2Short in B1 from Feb 7 -> 4 days (< 5, NOT eligible -> excluded from total AND average!)
    // sB1 in B2 for 5 days (Feb 6..10, >= 5, eligible!)
    const [en1, en2, en3] = await Enrollment.create([
      { studentId: sA1._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2027-02-01' },
      { studentId: sA2Short._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2027-02-07' },
      { studentId: sB1._id, batchId: b2._id, academicYear: '2026-27', status: 'active', from: '2027-02-06' },
    ]);
    track.enrollments.push(en1._id, en2._id, en3._id);

    // Lectures: B1 Feb 2 (marked), B1 Feb 8 (marked), B2 Feb 6 (unmarked warning!)
    const [l1, l2, lUnmarked] = await Lecture.create([
      {
        batchId: b1._id, subjectId: subj._id, teacherId: teacher1._id, date: '2027-02-02',
        startMin: 540, endMin: 600, startAt: new Date('2027-02-02T03:30:00Z'), endAt: new Date('2027-02-02T04:30:00Z'),
        status: 'completed', attendanceMarked: true,
      },
      {
        batchId: b1._id, subjectId: subj._id, teacherId: teacher1._id, date: '2027-02-08',
        startMin: 540, endMin: 600, startAt: new Date('2027-02-08T03:30:00Z'), endAt: new Date('2027-02-08T04:30:00Z'),
        status: 'completed', attendanceMarked: true,
      },
      {
        batchId: b2._id, subjectId: subj._id, teacherId: teacher1._id, date: '2027-02-06',
        startMin: 540, endMin: 600, startAt: new Date('2027-02-06T03:30:00Z'), endAt: new Date('2027-02-06T04:30:00Z'),
        status: 'completed', attendanceMarked: false,
      },
    ]);
    track.lectures.push(l1._id, l2._id, lUnmarked._id);

    await Attendance.create([
      { lectureId: l1._id, studentId: sA1._id, batchId: b1._id, subjectId: subj._id, date: '2027-02-02', status: 'present', confirmed: true },
      { lectureId: l2._id, studentId: sA2Short._id, batchId: b1._id, subjectId: subj._id, date: '2027-02-08', status: 'present', confirmed: true },
    ]);

    // Unpublished offline exam inside window blocks finalise (#3)
    const offlineDraft = await Test.create({
      kind: 'offline', title: 'Draft Offline', batchIds: [b1._id], subjectId: subj._id,
      date: '2027-02-05', opensAt: new Date('2027-02-05T03:00:00Z'), closesAt: new Date('2027-02-05T05:00:00Z'),
      maxMarks: 20, published: false, createdBy: admin._id,
    });
    // Online test with expired in_progress attempt (must auto-submit BEFORE finalise #3)
    const opt1 = new mongoose.Types.ObjectId();
    const q = await Question.create({
      subjectId: subj._id, topicId: new mongoose.Types.ObjectId(), type: 'single',
      text: 'Q92?', normalizedText: 'q92?', options: [{ _id: opt1, text: 'Yes' }], correct: [opt1],
      status: 'active', approved: true, createdBy: admin._id,
    });
    track.questions.push(q._id);
    const onlineTest = await Test.create({
      kind: 'daily', title: 'Quiz Feb 6', batchIds: [b2._id], subjectId: subj._id,
      date: '2027-02-06', opensAt: new Date('2027-02-06T00:00:00Z'), closesAt: new Date('2027-02-06T18:29:59Z'),
      durationMin: 10, maxMarks: 10, published: true,
      items: [{ questionId: q._id, marks: 10, voided: false }], createdBy: admin._id,
    });
    track.tests.push(offlineDraft._id, onlineTest._id);

    await Attempt.create({
      testId: onlineTest._id, studentId: sB1._id, batchId: b2._id,
      status: 'in_progress', startedAt: new Date('2027-02-06T05:00:00Z'), deadlineAt: new Date('2027-02-06T05:10:00Z'),
      answers: [{ questionId: q._id, topicId: q.topicId, selected: [opt1] }],
    });

    // Move clock to Feb 11 (past endDate), try finalise -> blocked by unpublished offline exam!
    setClock(new Date('2027-02-11T04:00:00.000Z'));
    const blockedRes = await request(app)
      .post(`/api/v1/competitions/${compId}/finalise`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(blockedRes.status).toBe(409);
    expect(blockedRes.body.error.fields.blockers.some((b) => b.code === 'UNPUBLISHED_OFFLINE_EXAMS')).toBe(true);

    // Check unmarked warning + note (#5)
    const detail = await request(app)
      .get(`/api/v1/competitions/${compId}`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(detail.body.data.warnings.unmarkedClassesCount).toBe(1);
    expect(detail.body.data.note.toLowerCase()).toContain('more classes or assigned work');

    // Publish offline exam -> now finalise succeeds; test concurrent double-finalise!
    await Test.updateOne({ _id: offlineDraft._id }, { $set: { published: true } });

    const [f1, f2] = await Promise.all([
      request(app).post(`/api/v1/competitions/${compId}/finalise`).set('Authorization', `Bearer ${tok(admin)}`),
      request(app).post(`/api/v1/competitions/${compId}/finalise`).set('Authorization', `Bearer ${tok(admin)}`),
    ]);
    const codes = [f1.status, f2.status].sort();
    expect(codes).toEqual([200, 409]);

    const finData = f1.status === 200 ? f1.body.data : f2.body.data;
    expect(finData.status).toBe('finalised');
    // sA2Short (4/10 days) MUST be excluded from BOTH totalXp and eligibleStudents!
    const b1Res = finData.batchResults.find((r) => r.batchId === String(b1._id));
    expect(b1Res.eligibleStudents).toBe(1);
    expect(b1Res.totalXp).toBe(5);
    expect(b1Res.averageXp).toBe(5);
    // sB1's expired in_progress attempt was auto-submitted BEFORE finalising: 10 base + 10 + 15 = 35 XP!
    const b2Res = finData.batchResults.find((r) => r.batchId === String(b2._id));
    expect(b2Res.eligibleStudents).toBe(1);
    expect(b2Res.totalXp).toBe(35);
    expect(b2Res.averageXp).toBe(35);
    expect(b2Res.isWinner).toBe(true);

    // Cancel after finalise returns 409
    expect(
      (await request(app).post(`/api/v1/competitions/${compId}/cancel`).set('Authorization', `Bearer ${tok(admin)}`).send({ reason: 'Late' })).status
    ).toBe(409);

    // Mutate attendance after finalise -> saved snapshot MUST remain immutable!
    await Attendance.deleteMany({ lectureId: l1._id });
    const afterMut = await request(app).get(`/api/v1/competitions/${compId}`).set('Authorization', `Bearer ${tok(admin)}`);
    expect(afterMut.body.data.batchResults.find((r) => r.batchId === String(b1._id)).totalXp).toBe(5);

    // Cancel flow on a second active competition
    const c2 = await request(app).post('/api/v1/competitions').set('Authorization', `Bearer ${tok(admin)}`).send({
      title: 'To Cancel', courseId: course1._id, batchIds: [b1._id, b2._id],
      startDate: '2027-02-12', endDate: '2027-02-15',
    });
    track.competitions.push(c2.body.data.id);
    const cancelRes = await request(app)
      .post(`/api/v1/competitions/${c2.body.data.id}/cancel`)
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ reason: 'Schedule shifted' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('cancelled');
  });

  it('500-student performance benchmark (#6): student XP, leaderboard & competition under 2s', async () => {
    setClock(new Date('2027-03-10T06:00:00.000Z'));
    if (!cachedHash) cachedHash = await bcrypt.hash('Pass92!123', 4);

    const admin = await makeUser({ role: 'admin', name: 'Bench Admin' });
    const course = await Course.create({ name: `${PREFIX} BenchC`, medium: 'English', status: 'active' });
    track.courses.push(course._id);
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX} BenchS`, status: 'active' });
    track.subjects.push(subj._id);

    const [b1, b2] = await Batch.create([
      { courseId: course._id, name: `${PREFIX} Bench1`, academicYear: '2026-27', capacity: 300, activeCount: 250, status: 'active' },
      { courseId: course._id, name: `${PREFIX} Bench2`, academicYear: '2026-27', capacity: 300, activeCount: 250, status: 'active' },
    ]);
    track.batches.push(b1._id, b2._id);

    const studentDocs = Array.from({ length: 500 }, (_, i) => ({
      username: `${PREFIX}_bs_${i}`,
      name: `Bench Student ${i}`,
      role: 'student',
      email: `${PREFIX}_bs_${i}@example.com`,
      status: 'active',
      passwordHash: cachedHash,
      mustChangePassword: false,
    }));
    const createdStudents = await User.insertMany(studentDocs, { ordered: false });
    track.users.push(...createdStudents.map((u) => u._id));

    const enrDocs = createdStudents.map((s, i) => ({
      studentId: s._id,
      batchId: i < 250 ? b1._id : b2._id,
      academicYear: '2026-27',
      status: 'active',
      from: '2027-03-01',
    }));
    const createdEnr = await Enrollment.insertMany(enrDocs, { ordered: false });
    track.enrollments.push(...createdEnr.map((e) => e._id));

    // Seed 2 marked lectures & 500 attendance rows
    const [l1, l2] = await Lecture.create([
      { batchId: b1._id, subjectId: subj._id, teacherId: admin._id, date: '2027-03-10', startMin: 540, endMin: 600, startAt: new Date('2027-03-10T03:30:00Z'), endAt: new Date('2027-03-10T04:30:00Z'), status: 'completed', attendanceMarked: true },
      { batchId: b2._id, subjectId: subj._id, teacherId: admin._id, date: '2027-03-10', startMin: 540, endMin: 600, startAt: new Date('2027-03-10T03:30:00Z'), endAt: new Date('2027-03-10T04:30:00Z'), status: 'completed', attendanceMarked: true },
    ]);
    track.lectures.push(l1._id, l2._id);

    await Attendance.insertMany(
      createdStudents.map((s, i) => ({
        lectureId: i < 250 ? l1._id : l2._id,
        studentId: s._id,
        batchId: i < 250 ? b1._id : b2._id,
        subjectId: subj._id,
        date: '2027-03-10',
        status: 'present',
        confirmed: true,
      })),
      { ordered: false }
    );

    const comp = await Competition.create({
      title: 'Bench Comp',
      courseId: course._id,
      academicYear: '2026-27',
      batchIds: [b1._id, b2._id],
      startDate: '2027-03-10',
      endDate: '2027-03-20',
      status: 'active',
      createdBy: admin._id,
    });
    track.competitions.push(comp._id);

    const sampleStudent = createdStudents[0];
    const measure = async (fn) => {
      const t0 = Date.now();
      const res = await fn();
      return { ms: Date.now() - t0, kb: Number((JSON.stringify(res.body).length / 1024).toFixed(2)), status: res.status };
    };

    const meCold = await measure(() => request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(sampleStudent)}`));
    const meWarm = await measure(() => request(app).get('/api/v1/gamification/me').set('Authorization', `Bearer ${tok(sampleStudent)}`));
    const lbWarm = await measure(() => request(app).get(`/api/v1/gamification/batches/${b1._id}/leaderboard`).set('Authorization', `Bearer ${tok(admin)}`));
    const compWarm = await measure(() => request(app).get(`/api/v1/competitions/${comp._id}`).set('Authorization', `Bearer ${tok(admin)}`));

    console.log('[500-student gamification benchmark]', JSON.stringify({ meCold, meWarm, lbWarm, compWarm }));
    expect(meWarm.status).toBe(200);
    expect(meWarm.ms).toBeLessThan(2000);
    expect(lbWarm.status).toBe(200);
    expect(lbWarm.ms).toBeLessThan(2000);
    expect(compWarm.status).toBe(200);
    expect(compWarm.ms).toBeLessThan(2000);
  });
});
