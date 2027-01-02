/**
 * ============================================================================
 * DEMO DATA SEED SCRIPT — STRICTLY FOR `learnnest_demo` DATABASE ONLY!
 * ============================================================================
 * - Refuses to run against ANY database other than `learnnest_demo`.
 * - ZERO hardcoded passwords in git: reads DEMO_PASSWORD from env or CLI
 *   (`--password=...`), otherwise generates a random one printed ONCE to stdout.
 * - Uses `@example.com` addresses only and sends ZERO real emails.
 * - Copies Std 10 (English + Gujarati) course/subject metadata read-only from
 *   `learnnest` with existing Cloudinary file publicIds (central delete guard
 *   prevents `learnnest_demo` from ever deleting `learnnest` Cloudinary assets).
 * - Repeatable / idempotent (safe to run multiple times).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function buildDbUri(baseUri, targetDb) {
  const m = String(baseUri || '').match(/^(mongodb(?:\+srv)?:\/\/[^/]+)\/[^?]*(\?.*)?$/i);
  if (!m) throw new Error('Invalid MONGODB_URI format');
  return `${m[1]}/${targetDb}${m[2] || ''}`;
}

function getDemoPassword() {
  const arg = process.argv.find((a) => a.startsWith('--password='));
  if (arg) return arg.slice(11);
  if (process.env.DEMO_PASSWORD) return process.env.DEMO_PASSWORD;
  return `Dm!${crypto.randomBytes(8).toString('hex')}`;
}

const mainUri = process.env.MONGODB_URI;
if (!mainUri) throw new Error('MONGODB_URI missing in server/.env');

const demoUri = buildDbUri(mainUri, 'learnnest_demo');
const targetDbName = demoUri.split('?')[0].split('/').pop();
if (targetDbName !== 'learnnest_demo') {
  throw new Error(`SAFETY REFUSAL: Expected learnnest_demo, got "${targetDbName}"`);
}

const demoPassword = getDemoPassword();
const generatedRandom = !process.env.DEMO_PASSWORD && !process.argv.some((a) => a.startsWith('--password='));
const passwordHash = await bcrypt.hash(demoPassword, 10);

// 1. Read-only copy of Std 10 (both mediums) metadata from `learnnest` (ZERO writes to `learnnest`!)
const srcConn = await mongoose.createConnection(buildDbUri(mainUri, 'learnnest'), { readPreference: 'secondaryPreferred' }).asPromise();
const srcCourses = await srcConn.db.collection('courses').find({ name: 'Std 10', status: 'active' }).toArray();
const srcCourseIds = srcCourses.map((c) => c._id);
const srcSubjects = srcCourseIds.length
  ? await srcConn.db.collection('subjects').find({ courseId: { $in: srcCourseIds }, status: 'active' }).toArray()
  : [];
await srcConn.close();

// 2. Connect strictly to `learnnest_demo`
await mongoose.connect(demoUri);
if (mongoose.connection.name !== 'learnnest_demo') {
  throw new Error(`SAFETY REFUSAL: Connected to wrong DB "${mongoose.connection.name}"`);
}

const { User } = await import('../src/models/User.js');
const { Setting } = await import('../src/models/Setting.js');
const { Course } = await import('../src/models/Course.js');
const { Subject } = await import('../src/models/Subject.js');
const { Batch } = await import('../src/models/Batch.js');
const { Enrollment } = await import('../src/models/Enrollment.js');
const { FeePlan } = await import('../src/models/FeePlan.js');
const { Invoice } = await import('../src/models/Invoice.js');
const { Payment } = await import('../src/models/Payment.js');
const { Lecture } = await import('../src/models/Lecture.js');
const { Attendance } = await import('../src/models/Attendance.js');
const { Question } = await import('../src/models/Question.js');
const { Test } = await import('../src/models/Test.js');
const { Attempt } = await import('../src/models/Attempt.js');
const { Doubt } = await import('../src/models/Doubt.js');
const { SharedDoubt } = await import('../src/models/SharedDoubt.js');
const { Competition } = await import('../src/models/Competition.js');
const { PtmSlot } = await import('../src/models/PtmSlot.js');
const { StudentIdCard } = await import('../src/models/StudentIdCard.js');
const { Salary } = await import('../src/models/Salary.js');
const { Refund } = await import('../src/models/Refund.js');
const { Backup } = await import('../src/models/Backup.js');
const { Announcement } = await import('../src/models/Announcement.js');
const { toISTDateString } = await import('../src/utils/date.js');

const todayIST = toISTDateString(new Date());

// Institute settings (DEMO label clearly visible!)
await Setting.findOneAndUpdate(
  { key: 'institute' },
  {
    $set: {
      instituteName: 'LearnNest Demo Academy',
      academicYear: '2026-27',
      websiteTagline: 'Demo environment showcasing Std 10 English & Gujarati tuition workflows.',
      aboutText: 'Sample demo data only. Uses example.com accounts and sends no real emails.',
      timingsText: 'Mon–Sat, 7:00 AM – 8:00 PM',
      address: 'Demo Campus, Ahmedabad',
      contactPhone: '+91 00000 00000',
      contactEmail: 'demo@example.com',
      aiEnabled: false,
    },
  },
  { upsert: true }
);

// Upsert repeatable demo users (all @example.com, never real emails!)
async function upsertUser({ username, name, role, email, phone, studentProfile, teacherProfile }) {
  const existing = await User.findOne({ username }).lean();
  if (existing) {
    await User.updateOne({ _id: existing._id }, { $set: { passwordHash, status: 'active', mustChangePassword: false } });
    return existing;
  }
  return (await User.create({
    username,
    name,
    role,
    email,
    phone,
    passwordHash,
    status: 'active',
    mustChangePassword: false,
    studentProfile,
    teacherProfile,
  })).toObject();
}

const admin = await upsertUser({ username: 'demo_admin', name: 'Demo Admin', role: 'admin', email: 'admin@example.com' });
const accountant = await upsertUser({ username: 'demo_accountant', name: 'Demo Accountant', role: 'accountant', email: 'accountant@example.com' });
const teacher = await upsertUser({ username: 'demo_teacher', name: 'Prof. Mehta (Demo)', role: 'teacher', email: 'teacher@example.com' });
const parent = await upsertUser({ username: 'demo_parent', name: 'Mrs. Shah (Demo)', role: 'parent', email: 'parent@example.com', phone: '9000000001' });
const student = await upsertUser({
  username: 'demo_student',
  name: 'Riya Shah (Demo)',
  role: 'student',
  email: 'student@example.com',
  phone: '9000000002',
  studentProfile: {
    admissionNo: 'LN2026-D001',
    dob: '2011-05-12',
    gender: 'female',
    parentIds: [parent._id],
    remarks: [{ teacherId: teacher._id, text: 'Great consistency in classwork (demo).', visibleToParent: true, at: new Date() }],
  },
});
const student2 = await upsertUser({
  username: 'demo_student2',
  name: 'Aarav Patel (Demo)',
  role: 'student',
  email: 'student2@example.com',
  phone: '9000000003',
  studentProfile: {
    admissionNo: 'LN2026-D002',
    dob: '2011-08-20',
    gender: 'male',
    parentIds: [],
  },
});

// Copy Std 10 courses & subjects read-only (keeping original library publicIds untouched!)
const courseMap = new Map();
for (const c of srcCourses) {
  let doc = await Course.findOne({ name: c.name, stream: c.stream || '', medium: c.medium || 'English' }).lean();
  if (!doc) {
    doc = (await Course.create({ name: c.name, stream: c.stream || '', medium: c.medium || 'English', status: 'active' })).toObject();
  }
  courseMap.set(String(c._id), doc);
}

const demoSubjects = [];
for (const s of srcSubjects) {
  const newCourse = courseMap.get(String(s.courseId));
  if (!newCourse) continue;
  let doc = await Subject.findOne({ courseId: newCourse._id, name: s.name }).lean();
  if (!doc) {
    doc = (await Subject.create({
      courseId: newCourse._id,
      name: s.name,
      status: 'active',
      revision: 1,
      syllabus: { version: 1, file: null, uploadedAt: new Date(), uploadedBy: admin._id },
      units: (s.units || []).map((u) => ({
        _id: new mongoose.Types.ObjectId(),
        title: u.title,
        order: u.order ?? 0,
        status: 'active',
        file: u.file || null, // READ-ONLY reference to library PDF (delete guard blocks deletion from demo DB!)
        topics: (u.topics || []).map((t) => ({
          _id: new mongoose.Types.ObjectId(),
          name: t.name,
          order: t.order ?? 0,
          estimatedClasses: t.estimatedClasses || 2,
          status: 'active',
        })),
      })),
      books: (s.books || []).map((b) => ({
        _id: new mongoose.Types.ObjectId(),
        title: b.title,
        file: b.file || null, // READ-ONLY reference
        uploadedBy: admin._id,
        uploadedAt: new Date(),
      })),
    })).toObject();
  }
  demoSubjects.push(doc);
}

let primaryCourse = [...courseMap.values()].find((c) => c.medium === 'English') || [...courseMap.values()][0];
let primarySubject = demoSubjects.find((s) => String(s.courseId) === String(primaryCourse?._id)) || demoSubjects[0];

// Fallback: if `learnnest` source DB had no Std 10 courses, reuse courses/subjects already in `learnnest_demo`.
if (!primaryCourse || !primarySubject) {
  const existingCourses = await Course.find({ status: 'active' }).lean();
  const existingSubjects = await Subject.find({ status: 'active' }).lean();
  primaryCourse = existingCourses.find((c) => c.name === 'Std 10' && c.medium === 'English') || existingCourses[0];
  primarySubject = existingSubjects.find((s) => String(s.courseId) === String(primaryCourse?._id)) || existingSubjects[0];
}

if (!primaryCourse || !primarySubject) {
  throw new Error('Could not find Std 10 library course/subject to mirror into learnnest_demo.');
}

// Qualify teacher
await User.updateOne({ _id: teacher._id }, { $set: { 'teacherProfile.subjectIds': [primarySubject._id] } });

// Batch & enrollment (idempotent)
let batch = await Batch.findOne({ name: 'Demo Std 10 Morning', academicYear: '2026-27' }).lean();
if (!batch) {
  batch = (await Batch.create({
    courseId: primaryCourse._id,
    name: 'Demo Std 10 Morning',
    academicYear: '2026-27',
    capacity: 30,
    activeCount: 1,
    status: 'active',
    startDate: todayIST,
    generatedThrough: todayIST,
    teaching: [{ subjectId: primarySubject._id, teacherId: teacher._id }],
    slots: [{
      _id: new mongoose.Types.ObjectId(),
      day: 1,
      startMin: 600,
      endMin: 660,
      subjectId: primarySubject._id,
      validFrom: todayIST,
    }],
  })).toObject();
}

let enr = await Enrollment.findOne({ studentId: student._id, academicYear: '2026-27', status: 'active' }).lean();
if (!enr) {
  enr = (await Enrollment.create({
    studentId: student._id,
    batchId: batch._id,
    academicYear: '2026-27',
    status: 'active',
    from: todayIST,
    subjectIds: [],
  })).toObject();
}

// Fee plan + Invoice + Payment (idempotent)
let plan = await FeePlan.findOne({ batchId: batch._id, name: 'Demo Standard Plan' }).lean();
if (!plan) {
  plan = (await FeePlan.create({
    batchId: batch._id,
    name: 'Demo Standard Plan',
    total: 1000000,
    instalments: [
      { no: 1, label: 'Term 1', amount: 500000, dueDate: todayIST },
      { no: 2, label: 'Term 2', amount: 500000, dueDate: '2027-02-01' },
    ],
    lateFinePerDay: 2000,
    maxFine: 50000,
    status: 'active',
  })).toObject();
}
if (!enr.feePlanId) {
  await Enrollment.updateOne({ _id: enr._id }, { $set: { feePlanId: plan._id } });
}

let inv1 = await Invoice.findOne({ enrollmentId: enr._id, instalmentNo: 1 }).lean();
if (!inv1) {
  inv1 = (await Invoice.create({
    studentId: student._id,
    enrollmentId: enr._id,
    planId: plan._id,
    instalmentNo: 1,
    label: 'Term 1',
    amount: 500000,
    discount: 0,
    paidAmount: 500000,
    dueDate: todayIST,
    status: 'paid',
  })).toObject();
}
const hasPay = await Payment.exists({ receiptNo: 'DEMO-FY2627-0001' });
if (!hasPay) {
  await Payment.create({
    studentId: student._id,
    allocations: [{ invoiceId: inv1._id, amount: 500000, fine: 0 }],
    kind: 'payment',
    amount: 500000,
    method: 'upi',
    status: 'success',
    paidAt: new Date(),
    paidDate: todayIST,
    receiptNo: 'DEMO-FY2627-0001',
    recordedBy: admin._id,
    note: 'Demo payment record',
  });
}

// One logged lecture + attendance + doubt + announcement
const firstTopicId = primarySubject.units?.[0]?.topics?.[0]?._id || new mongoose.Types.ObjectId();
let lec = await Lecture.findOne({ batchId: batch._id, date: todayIST }).lean();
if (!lec) {
  lec = (await Lecture.create({
    batchId: batch._id,
    subjectId: primarySubject._id,
    teacherId: teacher._id,
    date: todayIST,
    startMin: 600,
    endMin: 660,
      startAt: new Date(Date.now() - 3600_000),
      endAt: new Date(Date.now() - 1200_000),
      status: 'completed',
      attendanceMarked: true,
      coverageLogged: true,
      topics: [{ topicId: firstTopicId, status: 'completed' }],
  })).toObject();
}
await Attendance.updateOne(
  { lectureId: lec._id, studentId: student._id },
  {
    $setOnInsert: {
      lectureId: lec._id,
      studentId: student._id,
      batchId: batch._id,
      subjectId: primarySubject._id,
      date: todayIST,
      status: 'present',
      confirmed: true,
    },
  },
  { upsert: true }
);

const hasDoubt = await Doubt.exists({ studentId: student._id, title: 'Demo Doubt: Unit 1 Overview' });
if (!hasDoubt) {
  await Doubt.create({
    studentId: student._id,
    batchId: batch._id,
    subjectId: primarySubject._id,
    topicId: firstTopicId,
    title: 'Demo Doubt: Unit 1 Overview',
    text: 'Can we review the key formula from Unit 1?',
    assignedTo: teacher._id,
    status: 'assigned',
  });
}

const hasAnn = await Announcement.exists({ title: 'Welcome to LearnNest Demo Academy' });
if (!hasAnn) {
  await Announcement.create({
    authorId: admin._id,
    title: 'Welcome to LearnNest Demo Academy',
    body: 'This is a separate demo database (learnnest_demo). All accounts use example.com and no real emails are sent.',
    batchIds: [],
    roles: [],
    pinned: true,
    pinnedAt: new Date(),
  });
}

// One closed demo test + attempt
let q = await Question.findOne({ subjectId: primarySubject._id, text: 'Demo Question: Which number is prime?' }).lean();
if (!q) {
  const o1 = new mongoose.Types.ObjectId();
  const o2 = new mongoose.Types.ObjectId();
  q = (await Question.create({
    subjectId: primarySubject._id,
    topicId: firstTopicId,
    type: 'single',
    difficulty: 'easy',
    text: 'Demo Question: Which number is prime?',
    normalizedText: 'demo question: which number is prime?',
    options: [{ _id: o1, text: '7' }, { _id: o2, text: '9' }],
    correct: [o1],
    explanation: '7 has only two positive divisors: 1 and 7.',
    marks: 2,
    negativeMarks: 0,
    source: 'manual',
    approved: true,
    createdBy: teacher._id,
  })).toObject();
}
let t = await Test.findOne({ title: 'Demo Closed Practice Test', batchIds: batch._id }).lean();
if (!t) {
  t = (await Test.create({
    title: 'Demo Closed Practice Test',
    kind: 'test',
    batchIds: [batch._id],
    subjectId: primarySubject._id,
    published: true,
    durationMin: 10,
    maxMarks: 2,
    opensAt: new Date(Date.now() - 2 * 86_400_000),
    closesAt: new Date(Date.now() - 86_400_000),
    negativeMarks: 0,
    items: [{ questionId: q._id, marks: 2 }],
    createdBy: teacher._id,
  })).toObject();
}
  await Attempt.updateOne(
    { testId: t._id, studentId: student._id },
    {
      $setOnInsert: {
        testId: t._id,
        studentId: student._id,
        batchId: batch._id,
        status: 'submitted',
        startedAt: new Date(Date.now() - 2 * 86_400_000),
        submittedAt: new Date(Date.now() - 2 * 86_400_000 + 300_000),
        score: 2,
      },
    },
    { upsert: true }
  );

  // =========================================================================
  // SECTION 9 DEMO DATA (9.1, 9.2, 9.3, 9.4, 9.6, 9.7 — idempotent!)
  // =========================================================================

  // 9.1: Answered doubt + cleaned SharedDoubt copy (zero student info)
  let solvedDoubt = await Doubt.findOne({ studentId: student._id, title: 'Demo Solved Doubt: Quadratic Roots' }).lean();
  if (!solvedDoubt) {
    const replyAt = new Date(Date.now() - 45 * 60_000);
    solvedDoubt = (await Doubt.create({
      studentId: student._id,
      batchId: batch._id,
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      title: 'Demo Solved Doubt: Quadratic Roots',
      text: 'How do we find the discriminant of a quadratic equation?',
      assignedTo: teacher._id,
      status: 'answered',
      assignedAt: new Date(Date.now() - 60 * 60_000),
      lastAnsweredAt: replyAt,
      replies: [{
        userId: teacher._id,
        text: 'Use D = b^2 - 4ac. If D > 0, there are two distinct real roots.',
        at: replyAt,
      }],
    })).toObject();
  }
  const hasShared = await SharedDoubt.exists({ sourceDoubtId: solvedDoubt._id });
  if (!hasShared) {
    await SharedDoubt.create({
      sourceDoubtId: solvedDoubt._id,
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      title: 'Quadratic equation discriminant formula',
      questionText: 'How do we find the discriminant of a quadratic equation?',
      answerText: 'Use D = b^2 - 4ac. If D > 0, two distinct real roots exist.',
      tokens: ['quadratic', 'equation', 'discriminant', 'formula'],
      sharedBy: teacher._id,
    });
  }

  // 9.2: Second batch + student2 + Batch Competition (provisional/active)
  let batch2 = await Batch.findOne({ name: 'Demo Std 10 Afternoon', academicYear: '2026-27' }).lean();
  if (!batch2) {
    batch2 = (await Batch.create({
      courseId: primaryCourse._id,
      name: 'Demo Std 10 Afternoon',
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: todayIST,
      generatedThrough: todayIST,
      teaching: [{ subjectId: primarySubject._id, teacherId: teacher._id }],
      slots: [],
    })).toObject();
  }
  const enr2 = await Enrollment.findOne({ studentId: student2._id, academicYear: '2026-27', status: 'active' }).lean();
  if (!enr2) {
    await Enrollment.create({
      studentId: student2._id,
      batchId: batch2._id,
      academicYear: '2026-27',
      status: 'active',
      from: todayIST,
      subjectIds: [],
    });
  }
  const compEnd = toISTDateString(new Date(Date.now() + 7 * 86_400_000));
  const hasComp = await Competition.exists({ title: 'Demo Std 10 XP Challenge' });
  if (!hasComp) {
    await Competition.create({
      title: 'Demo Std 10 XP Challenge',
      courseId: primaryCourse._id,
      academicYear: '2026-27',
      batchIds: [batch._id, batch2._id],
      startDate: todayIST,
      endDate: compEnd,
      status: 'active',
      createdBy: admin._id,
    });
  }

  // 9.3: PTM slots (1 available, 1 booked) + Student ID Card with random QR token
  const ptmDate = toISTDateString(new Date(Date.now() + 3 * 86_400_000));
  const ptmStart = new Date(Date.now() + 3 * 86_400_000);
  const ptmEnd = new Date(ptmStart.getTime() + 20 * 60_000);
  const hasPtmAvail = await PtmSlot.exists({ teacherId: teacher._id, date: ptmDate, startMin: 1020 });
  if (!hasPtmAvail) {
    await PtmSlot.create({
      teacherId: teacher._id,
      date: ptmDate,
      startMin: 1020,
      endMin: 1040,
      startAt: ptmStart,
      endAt: ptmEnd,
      mode: 'in_person',
      locationOrLink: 'Room 101',
      status: 'available',
      createdBy: teacher._id,
    });
  }
  const hasPtmBooked = await PtmSlot.exists({ teacherId: teacher._id, date: ptmDate, startMin: 1050 });
  if (!hasPtmBooked) {
    await PtmSlot.create({
      teacherId: teacher._id,
      date: ptmDate,
      startMin: 1050,
      endMin: 1070,
      startAt: new Date(ptmStart.getTime() + 30 * 60_000),
      endAt: new Date(ptmEnd.getTime() + 30 * 60_000),
      mode: 'online',
      locationOrLink: 'https://example.com/demo-ptm',
      status: 'booked',
      booking: {
        parentId: parent._id,
        studentId: student._id,
        batchId: batch._id,
        note: 'Discuss Unit 1 progress',
        bookedAt: new Date(),
      },
      createdBy: teacher._id,
    });
  }
  const hasCard = await StudentIdCard.exists({ studentId: student._id, status: 'active' });
  if (!hasCard) {
    await StudentIdCard.create({
      studentId: student._id,
      token: crypto.randomBytes(32).toString('hex'),
      status: 'active',
      courseId: primaryCourse._id,
      batchId: batch._id,
      academicYear: '2026-27',
      issuedBy: admin._id,
    });
  }

  // 9.4: Sectioned test (numerical + fill_blank + descriptive) + pending manual-marking attempt
  let qNum = await Question.findOne({ subjectId: primarySubject._id, text: 'Demo Numerical: What is 2.5 + 1.5?' }).lean();
  if (!qNum) {
    qNum = (await Question.create({
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      type: 'numerical',
      difficulty: 'easy',
      text: 'Demo Numerical: What is 2.5 + 1.5?',
      normalizedText: 'demo numerical: what is 2.5 + 1.5?',
      numericalAnswer: '4',
      numericalTolerance: '0',
      marks: 2,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacher._id,
    })).toObject();
  }
  let qFill = await Question.findOne({ subjectId: primarySubject._id, text: 'Demo Blank: Capital of Gujarat is ___.' }).lean();
  if (!qFill) {
    qFill = (await Question.create({
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      type: 'fillblank',
      difficulty: 'easy',
      text: 'Demo Blank: Capital of Gujarat is ___.',
      normalizedText: 'demo blank: capital of gujarat is ___.',
      acceptedAnswers: ['Gandhinagar', 'gandhinagar'],
      caseSensitive: false,
      marks: 2,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacher._id,
    })).toObject();
  }
  let qDesc = await Question.findOne({ subjectId: primarySubject._id, text: 'Demo Descriptive: Explain one property of prime numbers.' }).lean();
  if (!qDesc) {
    qDesc = (await Question.create({
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      type: 'descriptive',
      difficulty: 'medium',
      text: 'Demo Descriptive: Explain one property of prime numbers.',
      normalizedText: 'demo descriptive: explain one property of prime numbers.',
      modelAnswer: 'A prime number greater than 1 has exactly two positive divisors: 1 and itself.',
      marks: 5,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacher._id,
    })).toObject();
  }
  let secTest = await Test.findOne({ title: 'Demo Sectioned Exam (FE5)', batchIds: batch._id }).lean();
  if (!secTest) {
    const secAId = new mongoose.Types.ObjectId();
    const secBId = new mongoose.Types.ObjectId();
    secTest = (await Test.create({
      title: 'Demo Sectioned Exam (FE5)',
      kind: 'test',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      published: true,
      durationMin: 30,
      maxMarks: 9,
      opensAt: new Date(Date.now() - 2 * 86_400_000),
      closesAt: new Date(Date.now() - 3600_000),
      negativeMarks: 0,
      sections: [
        { _id: secAId, title: 'Section A: Objective', order: 0 },
        { _id: secBId, title: 'Section B: Written', order: 1 },
      ],
      items: [
        { questionId: qNum._id, marks: 2, sectionId: secAId },
        { questionId: qFill._id, marks: 2, sectionId: secAId },
        { questionId: qDesc._id, marks: 5, sectionId: secBId },
      ],
      createdBy: teacher._id,
    })).toObject();
  }
  await Attempt.updateOne(
    { testId: secTest._id, studentId: student._id },
    {
      $setOnInsert: {
        testId: secTest._id,
        studentId: student._id,
        batchId: batch._id,
        status: 'submitted',
        gradingStatus: 'pending',
        startedAt: new Date(Date.now() - 2 * 86_400_000),
        submittedAt: new Date(Date.now() - 2 * 86_400_000 + 600_000),
        answers: [
          { questionId: qNum._id, topicId: firstTopicId, numericAnswer: '4', isCorrect: true, marksAwarded: 2 },
          { questionId: qFill._id, topicId: firstTopicId, textAnswer: 'Gandhinagar', isCorrect: true, marksAwarded: 2 },
          { questionId: qDesc._id, topicId: firstTopicId, textAnswer: 'A prime number is divisible only by 1 and itself.', isCorrect: null, marksAwarded: null },
        ],
      },
    },
    { upsert: true }
  );

  // 9.6: Accountant role (created above) + paid & draft Salary records
  const curMonth = todayIST.slice(0, 7);
  const [yr, mo] = curMonth.split('-').map(Number);
  const prevMonth = mo === 1 ? `${yr - 1}-12` : `${yr}-${String(mo - 1).padStart(2, '0')}`;
  const hasPaidSal = await Salary.exists({ teacherId: teacher._id, month: prevMonth, status: 'paid' });
  if (!hasPaidSal) {
    await Salary.create({
      teacherId: teacher._id,
      month: prevMonth,
      base: 2500000,
      additions: [{ label: 'Extra batch bonus', amount: 250000 }],
      deductions: [{ label: 'Leave deduction', amount: 50000 }],
      net: 2700000,
      status: 'paid',
      paidDate: `${curMonth}-01`,
      paidAt: new Date(),
      paidMethod: 'bank',
      paymentReference: 'DEMO-SAL-REF',
      paidBy: accountant._id,
      slipNo: `DEMO-SAL-${prevMonth}-0001`,
      createdBy: accountant._id,
    });
  }
  const hasDraftSal = await Salary.exists({ teacherId: teacher._id, month: curMonth, status: 'draft' });
  if (!hasDraftSal) {
    await Salary.create({
      teacherId: teacher._id,
      month: curMonth,
      base: 2500000,
      additions: [],
      deductions: [],
      net: 2500000,
      status: 'draft',
      note: 'Demo draft salary record',
      createdBy: accountant._id,
    });
  }

  // 9.7: Demo flagged dashboard refund & backup status records (no live gateway/Cloudinary calls)
  const demoPay = await Payment.findOne({ receiptNo: 'DEMO-FY2627-0001' }).lean();
  if (demoPay) {
    const hasDemoRef = await Refund.exists({ receiptTag: 'ln_dash_demo_98' });
    if (!hasDemoRef) {
      await Refund.create({
        paymentId: demoPay._id,
        studentId: student._id,
        origin: 'dashboard',
        razorpayPaymentId: 'pay_demo_98',
        razorpayRefundId: 'rfnd_demo_dash_98',
        receiptTag: 'ln_dash_demo_98',
        amount: 25000,
        scope: 'external',
        status: 'processed',
        reason: 'Demo dashboard refund example (flagged for manual review)',
        needsManualReconcile: true,
        reconcileNote: 'Demo record only — no real money moved.',
        requestedAt: new Date(),
        processedAt: new Date(),
        processedDate: todayIST,
      });
    }
  }
  const hasDemoBk = await Backup.exists({ backupId: 'bk_demo_2027-01-02_03-00-00' });
  if (!hasDemoBk) {
    await Backup.create({
      backupId: 'bk_demo_2027-01-02_03-00-00',
      dbName: 'learnnest_demo',
      trigger: 'scheduled',
      status: 'success',
      dayIST: todayIST,
      startedAt: new Date(),
      finishedAt: new Date(),
      durationMs: 1200,
      snapshotMode: 'snapshot',
      collectionCount: 35,
      documentCount: 40,
      rawBytes: 18000,
      compressedBytes: 5200,
      encryptedBytes: 5233,
      chunkCount: 1,
      chunks: [{ partIndex: 1, publicId: 'learnnest/learnnest_demo/backups/bk_demo_2027-01-02_03-00-00/part_001.enc', bytes: 5233, sha256: '0'.repeat(64) }],
      manifestPublicId: 'learnnest/learnnest_demo/backups/bk_demo_2027-01-02_03-00-00/manifest.enc',
      keyFingerprint: 'demo0000',
    });
  }

console.log(JSON.stringify({
  db: mongoose.connection.name,
  coursesMirrored: courseMap.size,
  subjectsMirrored: demoSubjects.length,
  primaryCourse: `${primaryCourse.name} (${primaryCourse.medium})`,
  primarySubject: primarySubject.name,
  accounts: ['demo_admin', 'demo_accountant', 'demo_teacher', 'demo_student', 'demo_student2', 'demo_parent'],
  emailDomain: 'example.com',
  passwordSource: generatedRandom ? 'generated_once' : 'env_or_cli',
  ...(generatedRandom ? { oneTimePassword: demoPassword } : {}),
}, null, 2));

await mongoose.disconnect();
