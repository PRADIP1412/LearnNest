import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Lecture } from '../src/models/Lecture.js';
import { Attendance } from '../src/models/Attendance.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Invoice } from '../src/models/Invoice.js';
import { Payment } from '../src/models/Payment.js';
import { Doubt } from '../src/models/Doubt.js';
import { Ticket } from '../src/models/Ticket.js';
import { TeacherLeave } from '../src/models/TeacherLeave.js';
import { Counter } from '../src/models/Counter.js';
import { Announcement } from '../src/models/Announcement.js';
import { RevisionItem } from '../src/models/RevisionItem.js';
import { getDashboardForUser } from '../src/services/dashboard.service.js';
import { getAttendanceReport } from '../src/services/attendance.service.js';
import { buildFeeReport } from '../src/services/feeReports.service.js';
import { getNeedsCoverList } from '../src/services/cover.service.js';
import { computeBatchProgress } from '../src/services/progress.service.js';
import { listNotBilledEnrollments } from '../src/modules/invoices/invoices.service.js';

const TAG = `d71_${Date.now()}`;
const app = createApp({ enableRateLimit: false });
let passwordHash;

function tok(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 },
    getEnv().JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Section 7.1 — Role Dashboards (K1–K3), Academic History (B3) & 500-student benchmark', () => {
  const createdUserIds = [];
  const createdCourseIds = [];
  const createdSubjectIds = [];
  const createdBatchIds = [];

  beforeAll(async () => {
    await connectDB(process.env.MONGODB_URI_TEST);
    passwordHash = await bcrypt.hash('TestPass@123', 6);
  });

  afterAll(async () => {
    resetClock();
    vi.restoreAllMocks();
    if (createdUserIds.length || createdBatchIds.length) {
      await Promise.all([
        Attendance.deleteMany({ $or: [{ studentId: { $in: createdUserIds } }, { batchId: { $in: createdBatchIds } }] }),
        Lecture.deleteMany({ batchId: { $in: createdBatchIds } }),
        Attempt.deleteMany({ studentId: { $in: createdUserIds } }),
        Test.deleteMany({ batchIds: { $in: createdBatchIds } }),
        Question.deleteMany({ subjectId: { $in: createdSubjectIds } }),
        Invoice.deleteMany({ studentId: { $in: createdUserIds } }),
        Payment.deleteMany({ studentId: { $in: createdUserIds } }),
        Doubt.deleteMany({ studentId: { $in: createdUserIds } }),
        RevisionItem.deleteMany({ studentId: { $in: createdUserIds } }),
        Ticket.deleteMany({ refNo: { $regex: `^${TAG}` } }),
        TeacherLeave.deleteMany({ teacherId: { $in: createdUserIds } }),
        Announcement.deleteMany({ title: { $regex: `^${TAG}` } }),
        Enrollment.deleteMany({ $or: [{ studentId: { $in: createdUserIds } }, { batchId: { $in: createdBatchIds } }] }),
        Batch.deleteMany({ _id: { $in: createdBatchIds } }),
        Subject.deleteMany({ _id: { $in: createdSubjectIds } }),
        Course.deleteMany({ _id: { $in: createdCourseIds } }),
        Counter.deleteMany({ key: { $regex: '^dash_' } }),
        User.deleteMany({ _id: { $in: createdUserIds } }),
      ]);
    }
    await disconnectDB();
  });

  it('handles empty institute cleanly and enforces all 6 corrections + parity + privacy', async () => {
    setClock(new Date('2026-09-10T06:00:00.000Z')); // 2026-09-10 11:30 IST (Thursday, day=4)

    const [admin, teacherA, teacherB, parent, otherParent] = await User.insertMany([
      { name: 'Admin 71', username: `${TAG}_adm`, passwordHash, role: 'admin', status: 'active', mustChangePassword: false },
      { name: 'Teacher A', username: `${TAG}_ta`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false },
      { name: 'Teacher B', username: `${TAG}_tb`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false },
      { name: 'Parent 71', username: `${TAG}_par`, passwordHash, role: 'parent', status: 'active', mustChangePassword: false },
      { name: 'Other Parent', username: `${TAG}_opar`, passwordHash, role: 'parent', status: 'active', mustChangePassword: false },
    ]);
    createdUserIds.push(admin._id, teacherA._id, teacherB._id, parent._id, otherParent._id);

    // Correction #1: Link student ONLY in parentProfile.childIds (NOT studentProfile.parentIds) -> MUST BE REFUSED!
    const student = await User.create({
      name: 'Riya 71',
      username: `${TAG}_stu`,
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: {
        admissionNo: 'LN2026-7101',
        parentIds: [parent._id],
        remarks: [
          { text: 'Parent visible praise', visibleToParent: true, teacherId: teacherA._id, at: new Date('2026-09-08T05:00:00Z') },
          { text: 'Staff only internal note', visibleToParent: false, teacherId: teacherA._id, at: new Date('2026-09-09T05:00:00Z') },
        ],
      },
    });
    const fakeChild = await User.create({
      name: 'Unlinked Kid',
      username: `${TAG}_fake`,
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: { parentIds: [] },
    });
    await User.updateOne({ _id: parent._id }, { $set: { 'parentProfile.childIds': [student._id, fakeChild._id] } });
    createdUserIds.push(student._id, fakeChild._id);

    // Correction #1 checks: parent cannot see fakeChild even though it's in parentProfile.childIds!
    const badDash = await request(app)
      .get(`/api/v1/dashboard?childId=${fakeChild._id}`)
      .set('Authorization', `Bearer ${tok(parent)}`);
    expect(badDash.status).toBe(403);
    const badHist = await request(app)
      .get(`/api/v1/users/${fakeChild._id}/history`)
      .set('Authorization', `Bearer ${tok(parent)}`);
    expect(badHist.status).toBe(403);
    const otherParDash = await request(app)
      .get(`/api/v1/dashboard?childId=${student._id}`)
      .set('Authorization', `Bearer ${tok(otherParent)}`);
    expect(otherParDash.status).toBe(403);

    // Clean empty-state dashboard check for fresh student (no batch yet)
    const emptyStu = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(fakeChild)}`);
    expect(emptyStu.status).toBe(200);
    expect(emptyStu.body.data.sections.attendance.data.overall.percentage).toBeNull();
    expect(emptyStu.body.data.sections.feeDues.data.totalDue).toBe(0);

    // Create course, 2 subjects (Math for Teacher A, Science for Teacher B), and 2 batches across years
    const course = await Course.create({ name: 'Std 10 71', medium: 'English', status: 'active' });
    createdCourseIds.push(course._id);

    const t1Id = new mongoose.Types.ObjectId();
    const t2Id = new mongoose.Types.ObjectId();
    const [subjMath, subjSci] = await Subject.insertMany([
      {
        courseId: course._id,
        name: 'Math 71',
        status: 'active',
        units: [{ _id: new mongoose.Types.ObjectId(), title: 'Unit 1', order: 0, status: 'active', topics: [{ _id: t1Id, name: 'Quadratics', order: 0, estimatedClasses: 2, status: 'active' }] }],
      },
      {
        courseId: course._id,
        name: 'Science 71',
        status: 'active',
        units: [{ _id: new mongoose.Types.ObjectId(), title: 'Unit 1', order: 0, status: 'active', topics: [{ _id: t2Id, name: 'Optics', order: 0, estimatedClasses: 2, status: 'active' }] }],
      },
    ]);
    createdSubjectIds.push(subjMath._id, subjSci._id);

    // Question for auto daily quiz
    const optA = new mongoose.Types.ObjectId();
    const optB = new mongoose.Types.ObjectId();
    const q1 = await Question.create({
      subjectId: subjMath._id,
      topicId: t1Id,
      type: 'single',
      difficulty: 'easy',
      text: '2 + 2 = ?',
      normalizedText: '2 + 2 = ?',
      options: [{ _id: optA, text: '4' }, { _id: optB, text: '5' }],
      correct: [optA],
      explanation: 'Secret answer explanation',
      marks: 1,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacherA._id,
    });

    // Previous year batch (2025-26) and current batch (2026-27)
    const oldBatch = await Batch.create({
      courseId: course._id,
      name: `${TAG}_OldBatch`,
      academicYear: '2025-26',
      capacity: 30,
      activeCount: 0,
      status: 'active',
      startDate: '2025-06-01',
      endDate: '2026-03-31',
      teaching: [{ subjectId: subjMath._id, teacherId: teacherA._id }],
    });
    const batch = await Batch.create({
      courseId: course._id,
      name: `${TAG}_CurrBatch`,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: '2026-09-01',
      endDate: '2027-03-31',
      generatedThrough: '2026-09-08', // behind today (2026-09-10) -> simulates server sleep!
      teaching: [
        { subjectId: subjMath._id, teacherId: teacherA._id },
        { subjectId: subjSci._id, teacherId: teacherB._id },
      ],
      slots: [
        { _id: new mongoose.Types.ObjectId(), day: 4, startMin: 600, endMin: 660, subjectId: subjMath._id, validFrom: '2026-09-01' }, // Thu 10:00 AM
      ],
      previouslyCovered: [{ subjectId: subjMath._id, topicId: t1Id, recordedBy: admin._id, recordedAt: new Date() }],
      autoDailyQuiz: [{ subjectId: subjMath._id, enabled: true, questionCount: 1, avoidRepeatDays: 7, difficulty: 'any', updatedBy: teacherA._id, updatedAt: new Date() }],
    });
    createdBatchIds.push(oldBatch._id, batch._id);

    await Enrollment.insertMany([
      { studentId: student._id, batchId: oldBatch._id, academicYear: '2025-26', status: 'promoted', from: '2025-06-01', to: '2026-03-31', subjectIds: [] },
      { studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-09-01', subjectIds: [] }, // unbilled!
    ]);

    // Seed attendance rows (1 Math present, 1 Science absent)
    const lecMathPast = await Lecture.create({
      batchId: batch._id, subjectId: subjMath._id, teacherId: teacherA._id, date: '2026-09-07',
      startMin: 600, endMin: 660, startAt: new Date('2026-09-07T04:30:00Z'), endAt: new Date('2026-09-07T05:30:00Z'),
      status: 'scheduled', attendanceMarked: true, coverageLogged: true, topics: [{ topicId: t1Id, status: 'completed' }],
    });
    const lecSciPast = await Lecture.create({
      batchId: batch._id, subjectId: subjSci._id, teacherId: teacherB._id, date: '2026-09-07',
      startMin: 720, endMin: 780, startAt: new Date('2026-09-07T06:30:00Z'), endAt: new Date('2026-09-07T07:30:00Z'),
      status: 'scheduled', attendanceMarked: true, coverageLogged: false,
    });
    await Attendance.insertMany([
      { lectureId: lecMathPast._id, studentId: student._id, batchId: batch._id, subjectId: subjMath._id, date: '2026-09-07', status: 'present', confirmed: true },
      { lectureId: lecSciPast._id, studentId: student._id, batchId: batch._id, subjectId: subjSci._id, date: '2026-09-07', status: 'absent', confirmed: true },
    ]);

    // Seed closed test (wrong answer -> creates revision item after dashboard catch-up!) + open test (MUST NOT leak answer!)
    const closedTest = await Test.create({
      title: 'Closed Math Test',
      kind: 'test',
      batchIds: [batch._id],
      subjectId: subjMath._id,
      published: true,
      durationMin: 15,
      maxMarks: 1,
      opensAt: new Date('2026-09-05T04:00:00Z'),
      closesAt: new Date('2026-09-06T04:00:00Z'),
      items: [{ questionId: q1._id, marks: 1, negativeMarks: 0 }],
      createdBy: teacherA._id,
    });
    await Attempt.create({
      testId: closedTest._id,
      studentId: student._id,
      batchId: batch._id,
      status: 'submitted',
      startedAt: new Date('2026-09-05T04:05:00Z'),
      deadlineAt: new Date('2026-09-05T04:20:00Z'),
      submittedAt: new Date('2026-09-05T04:10:00Z'),
      score: 0,
      answers: [{ questionId: q1._id, selected: [optB], isCorrect: false, topicId: t1Id }],
    });
    await Test.create({
      title: 'Open Secret Test',
      kind: 'test',
      batchIds: [batch._id],
      subjectId: subjMath._id,
      published: true,
      durationMin: 30,
      maxMarks: 1,
      opensAt: new Date('2026-09-10T04:00:00Z'),
      closesAt: new Date('2026-09-11T04:00:00Z'),
      items: [{ questionId: q1._id, marks: 1, negativeMarks: 0 }],
      createdBy: teacherA._id,
    });

    // Invoice + payment
    const inv = await Invoice.create({
      studentId: student._id,
      enrollmentId: (await Enrollment.findOne({ studentId: student._id, status: 'active' }))._id,
      planId: new mongoose.Types.ObjectId(),
      instalmentNo: 1,
      label: 'Term 1',
      amount: 100000,
      discount: 0,
      paidAmount: 40000,
      dueDate: '2026-09-05', // overdue!
      status: 'partial',
    });
    await Payment.create({
      studentId: student._id,
      allocations: [{ invoiceId: inv._id, amount: 40000, fine: 0 }],
      kind: 'payment',
      amount: 40000,
      method: 'cash',
      status: 'success',
      paidAt: new Date('2026-09-10T05:00:00Z'),
      paidDate: '2026-09-10',
      receiptNo: `${TAG}-RCP-1`,
      recordedBy: admin._id,
    });

    // Correction #2: Simulate server sleep catch-up on Student dashboard!
    await Counter.deleteMany({ key: { $regex: '^dash_' } });
    const stuDash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(student)}`);
    expect(stuDash.status).toBe(200);
    const sd = stuDash.body.data.sections;
    // Today's Thursday Math slot was generated automatically!
    expect(sd.todayClasses.data.items.some((c) => c.subjectName === 'Math 71')).toBe(true);
    const updatedBatch = await Batch.findById(batch._id).lean();
    expect(updatedBatch.generatedThrough).toBe('2026-09-10');
    // Auto daily quiz for 2026-09-10 was created automatically!
    const dailyQuizToday = await Test.exists({ kind: 'daily', batchIds: batch._id, subjectId: subjMath._id, date: '2026-09-10' });
    expect(Boolean(dailyQuizToday)).toBe(true);
    // Revision item synced from closed test!
    expect(sd.revisionLoop.data.totalCount).toBe(1);
    // No remarks, no secret explanations in student dashboard!
    const stuJson = JSON.stringify(stuDash.body.data);
    expect(stuJson).not.toContain('Staff only internal note');
    expect(stuJson).not.toContain('Parent visible praise');
    expect(stuJson).not.toContain('Secret answer explanation');

    // Parity checks: Dashboard MUST equal detail pages!
    const [attDetail, progDetail, feeReportToday, coverDetail, notBilledDetail] = await Promise.all([
      getAttendanceReport({ actor: student, query: {} }),
      computeBatchProgress({ batchId: batch._id, isStaff: false }),
      buildFeeReport({ view: 'daily', fromDate: '2026-09-10', toDate: '2026-09-10' }),
      getNeedsCoverList({ fromDate: '2026-09-10', toDate: '2026-10-10' }),
      listNotBilledEnrollments({}),
    ]);
    expect(sd.attendance.data.overall.percentage).toBe(attDetail.overall.percentage); // 50%
    expect(sd.syllabusProgress.data.subjects[0].percent).toBe(progDetail.subjects[0].progressPercent);

    // Admin dashboard parity + Correction #3 (Present/Absent only!)
    const admDash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(admin)}`);
    expect(admDash.status).toBe(200);
    const ad = admDash.body.data.sections;
    expect(ad.collectionsAndDues.data.collectedToday).toBe(feeReportToday.totals.netCollected);
    expect(ad.needsCover.data.count).toBe(coverDetail.needsCover.length);
    expect(ad.unbilledStudents.data.count).toBe(notBilledDetail.meta.total);
    for (const pt of ad.charts.data.attendancePresentAbsent) {
      expect(Object.keys(pt).sort()).toEqual(['absent', 'date', 'present']);
    }

    // Teacher dashboard: ZERO fee data anywhere!
    const tDash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(teacherA)}`);
    expect(tDash.status).toBe(200);
    const tJson = JSON.stringify(tDash.body.data).toLowerCase();
    for (const banned of ['feedues', 'collectedtoday', 'unbilled', 'concession', 'invoice', 'payment']) {
      expect(tJson).not.toContain(banned);
    }

    // Parent dashboard: strictly visibleToParent remarks ONLY!
    const pDash = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(parent)}`);
    expect(pDash.status).toBe(200);
    expect(pDash.body.data.sections.feedback.data.items.map((r) => r.text)).toEqual(['Parent visible praise']);

    // Correction #4: Teacher A sees Academic History ONLY for Math 71 (NOT Science 71, NOT 2025-26 promoted batch!)
    const tHist = await request(app)
      .get(`/api/v1/users/${student._id}/history`)
      .set('Authorization', `Bearer ${tok(teacherA)}`);
    expect(tHist.status).toBe(200);
    expect(tHist.body.data.scopedToTeacherSubjects).toBe(true);
    const tYears = tHist.body.data.years;
    expect(tYears.map((y) => y.academicYear)).toEqual(['2026-27']);
    expect(tYears[0].attendance.bySubject.map((s) => s.subjectName)).toEqual(['Math 71']);
    expect(tYears[0].attendance.total).toBe(1);
    expect(tYears[0].assessments.every((a) => a.subjectName === 'Math 71')).toBe(true);
    // Open test MUST NOT appear in history!
    expect(tYears[0].assessments.some((a) => a.title === 'Open Secret Test')).toBe(false);

    // Student history: full 2 years, NEVER remarks!
    const sHist = await request(app).get('/api/v1/users/me/history').set('Authorization', `Bearer ${tok(student)}`);
    expect(sHist.status).toBe(200);
    expect(sHist.body.data.years.map((y) => y.academicYear)).toEqual(['2026-27', '2025-26']);
    expect(sHist.body.data.remarks).toBeUndefined();

    // Parent history: full 2 years, visibleToParent remarks ONLY!
    const pHist = await request(app).get(`/api/v1/users/${student._id}/history`).set('Authorization', `Bearer ${tok(parent)}`);
    expect(pHist.status).toBe(200);
    expect(pHist.body.data.remarks.map((r) => r.text)).toEqual(['Parent visible praise']);

    // Correction #5: Failed section shows generic message only; real error logged server-side!
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const partial = await getDashboardForUser({
      user: admin,
      sectionOverrides: {
        attendance: async () => {
          throw new Error('DB_SECRET_CONN_ERROR_XYZ');
        },
      },
    });
    expect(partial.sections.attendance.ok).toBe(false);
    expect(partial.sections.attendance.error).not.toContain('DB_SECRET_CONN_ERROR_XYZ');
    expect(partial.sections.students.ok).toBe(true);
    expect(errSpy).toHaveBeenCalled();
  }, 60000);

  it('benchmark (Correction #6): 500 students warm & cold response times + payload sizes', async () => {
    setClock(new Date('2026-09-10T06:00:00.000Z'));

    const bAdmin = await User.create({ name: 'Bench Admin', username: `${TAG}_badm`, passwordHash, role: 'admin', status: 'active', mustChangePassword: false });
    const bTeacher = await User.create({ name: 'Bench Teacher', username: `${TAG}_bt`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false });
    const bParent = await User.create({ name: 'Bench Parent', username: `${TAG}_bp`, passwordHash, role: 'parent', status: 'active', mustChangePassword: false });
    createdUserIds.push(bAdmin._id, bTeacher._id, bParent._id);

    const bCourse = await Course.create({ name: 'Bench Std 10', medium: 'English', status: 'active' });
    createdCourseIds.push(bCourse._id);
    const bSubj = await Subject.create({ courseId: bCourse._id, name: 'Bench Math', status: 'active', units: [] });
    createdSubjectIds.push(bSubj._id);
    const bBatch = await Batch.create({
      courseId: bCourse._id,
      name: `${TAG}_BenchBatch`,
      academicYear: '2026-27',
      capacity: 600,
      activeCount: 500,
      status: 'active',
      startDate: '2026-09-01',
      generatedThrough: '2026-09-10',
      teaching: [{ subjectId: bSubj._id, teacherId: bTeacher._id }],
    });
    createdBatchIds.push(bBatch._id);

    // Seed 500 students + enrollments + attendance + invoices in bulk!
    const studentDocs = Array.from({ length: 500 }, (_, i) => ({
      name: `Bench Student ${i + 1}`,
      username: `${TAG}_bs_${i + 1}`,
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: { admissionNo: `LN2026-B${String(i + 1).padStart(4, '0')}`, parentIds: i === 0 ? [bParent._id] : [] },
    }));
    const insertedStudents = await User.insertMany(studentDocs, { ordered: false });
    createdUserIds.push(...insertedStudents.map((s) => s._id));

    const enrollments = await Enrollment.insertMany(
      insertedStudents.map((s) => ({
        studentId: s._id,
        batchId: bBatch._id,
        academicYear: '2026-27',
        status: 'active',
        from: '2026-09-01',
        subjectIds: [],
      })),
      { ordered: false }
    );

    const bLec = await Lecture.create({
      batchId: bBatch._id,
      subjectId: bSubj._id,
      teacherId: bTeacher._id,
      date: '2026-09-09',
      startMin: 600,
      endMin: 660,
      startAt: new Date('2026-09-09T04:30:00Z'),
      endAt: new Date('2026-09-09T05:30:00Z'),
      status: 'scheduled',
      attendanceMarked: true,
    });

    await Attendance.insertMany(
      insertedStudents.map((s, idx) => ({
        lectureId: bLec._id,
        studentId: s._id,
        batchId: bBatch._id,
        subjectId: bSubj._id,
        date: '2026-09-09',
        status: idx % 5 === 0 ? 'absent' : 'present',
        confirmed: true,
      })),
      { ordered: false }
    );

    await Invoice.insertMany(
      enrollments.map((e, idx) => ({
        studentId: e.studentId,
        enrollmentId: e._id,
        planId: new mongoose.Types.ObjectId(),
        instalmentNo: 1,
        label: 'Term 1',
        amount: 50000,
        discount: 0,
        paidAmount: idx % 2 === 0 ? 50000 : 20000,
        dueDate: '2026-09-05',
        status: idx % 2 === 0 ? 'paid' : 'partial',
      }))
    );

    const sampleStudent = insertedStudents[0];
    const results = {};
    for (const [label, user] of [
      ['admin', bAdmin],
      ['teacher', bTeacher],
      ['student', sampleStudent],
      ['parent', bParent],
    ]) {
      const t0 = performance.now();
      const cold = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(user)}`);
      const coldMs = Math.round(performance.now() - t0);
      expect(cold.status).toBe(200);

      const t1 = performance.now();
      const warm = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${tok(user)}`);
      const warmMs = Math.round(performance.now() - t1);
      expect(warm.status).toBe(200);

      const bytes = Buffer.byteLength(JSON.stringify(warm.body), 'utf8');
      results[label] = { coldMs, warmMs, payloadKB: Number((bytes / 1024).toFixed(2)) };
    }

    console.log('[500-student dashboard benchmark]', JSON.stringify(results));
    for (const [, m] of Object.entries(results)) {
      expect(m.warmMs).toBeLessThan(2000);
    }
  }, 120000);
});
