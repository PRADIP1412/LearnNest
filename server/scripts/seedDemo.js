/**
 * ============================================================================
 * DEMO DATA SEED SCRIPT — STRICTLY FOR `learnnest_demo` DATABASE ONLY!
 * ============================================================================
 * - Refuses to run against ANY database other than `learnnest_demo`.
 * - ZERO hardcoded passwords in git: reads DEMO_PASSWORD from env or CLI
 *   (`--password=...`), otherwise generates a random one printed ONCE to stdout.
 * - Uses `@example.com` addresses only and sends ZERO real emails.
 * - All dates are relative to TODAY (IST) and updated on rerun so re-seeding on
 *   another day always produces fresh, current demo data.
 * - Covers ALL v1.0 & Section 9 features so NO main screen is empty for any of
 *   the 5 roles: demo_admin, demo_teacher, demo_student, demo_parent, demo_accountant.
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
const generatedRandom =
  !process.env.DEMO_PASSWORD && !process.argv.some((a) => a.startsWith('--password='));
const passwordHash = await bcrypt.hash(demoPassword, 10);

// 1. Read-only copy of Std 10 (both mediums) metadata from `learnnest` (ZERO writes to `learnnest`!)
const srcConn = await mongoose
  .createConnection(buildDbUri(mainUri, 'learnnest'), { readPreference: 'secondaryPreferred' })
  .asPromise();
const srcCourses = await srcConn.db
  .collection('courses')
  .find({ name: 'Std 10', status: 'active' })
  .toArray();
const srcCourseIds = srcCourses.map((c) => c._id);
const srcSubjects = srcCourseIds.length
  ? await srcConn.db
      .collection('subjects')
      .find({ courseId: { $in: srcCourseIds }, status: 'active' })
      .toArray()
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
const { Event } = await import('../src/models/Event.js');
const { TeacherLeave } = await import('../src/models/TeacherLeave.js');
const { FeePlan } = await import('../src/models/FeePlan.js');
const { Invoice } = await import('../src/models/Invoice.js');
const { Payment } = await import('../src/models/Payment.js');
const { Lecture } = await import('../src/models/Lecture.js');
const { Attendance } = await import('../src/models/Attendance.js');
const { Material } = await import('../src/models/Material.js');
const { Assignment } = await import('../src/models/Assignment.js');
const { Submission } = await import('../src/models/Submission.js');
const { Question } = await import('../src/models/Question.js');
const { Test } = await import('../src/models/Test.js');
const { Attempt } = await import('../src/models/Attempt.js');
const { RevisionItem } = await import('../src/models/RevisionItem.js');
const { Doubt } = await import('../src/models/Doubt.js');
const { SharedDoubt } = await import('../src/models/SharedDoubt.js');
const { Conversation } = await import('../src/models/Conversation.js');
const { Message } = await import('../src/models/Message.js');
const { Announcement } = await import('../src/models/Announcement.js');
const { Notification } = await import('../src/models/Notification.js');
const { Ticket } = await import('../src/models/Ticket.js');
const { Competition } = await import('../src/models/Competition.js');
const { PtmSlot } = await import('../src/models/PtmSlot.js');
const { StudentIdCard } = await import('../src/models/StudentIdCard.js');
const { Salary } = await import('../src/models/Salary.js');
const { Refund } = await import('../src/models/Refund.js');
const { Backup } = await import('../src/models/Backup.js');
const { toISTDateString } = await import('../src/utils/date.js');
const { addDaysIST, getISTDayOfWeek, istMinutesToUTC } = await import('../src/utils/clock.js');

const now = new Date();
const todayIST = toISTDateString(now);
const yesterdayIST = addDaysIST(todayIST, -1);
const twoDaysAgoIST = addDaysIST(todayIST, -2);
const fiveDaysAgoIST = addDaysIST(todayIST, -5);
const tenDaysAgoIST = addDaysIST(todayIST, -10);
const threeDaysLaterIST = addDaysIST(todayIST, 3);
const fiveDaysLaterIST = addDaysIST(todayIST, 5);
const sevenDaysLaterIST = addDaysIST(todayIST, 7);
const todayDow = getISTDayOfWeek(todayIST);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function getNowMinutesIST(dt) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const rawH = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const min = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  const h = rawH === 24 ? 0 : rawH;
  return h * 60 + min;
}
const nowMinIST = getNowMinutesIST(now);
// Live-startable window right now (startMin clamped safely within 0..1379).
const liveStartMin = Math.max(0, Math.min(1370, nowMinIST - 5));
const liveEndMin = Math.min(1439, liveStartMin + 60);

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

// Upsert repeatable demo users (all @example.com, never real emails, mustChangePassword: false!)
async function upsertUser({ username, name, role, email, phone, studentProfile, teacherProfile }) {
  const existing = await User.findOne({ username }).lean();
  if (existing) {
    await User.updateOne(
      { _id: existing._id },
      {
        $set: {
          passwordHash,
          status: 'active',
          mustChangePassword: false,
          email,
          ...(phone ? { phone } : {}),
        },
      }
    );
    return existing;
  }
  return (
    await User.create({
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
    })
  ).toObject();
}

const admin = await upsertUser({
  username: 'demo_admin',
  name: 'Demo Admin',
  role: 'admin',
  email: 'admin@example.com',
});
const accountant = await upsertUser({
  username: 'demo_accountant',
  name: 'Demo Accountant',
  role: 'accountant',
  email: 'accountant@example.com',
});
const teacher = await upsertUser({
  username: 'demo_teacher',
  name: 'Prof. Mehta (Demo)',
  role: 'teacher',
  email: 'teacher@example.com',
  teacherProfile: {
    qualification: 'M.Sc., B.Ed.',
    experienceYears: 8,
    availability: [
      { day: 1, startMin: 480, endMin: 1200 },
      { day: 2, startMin: 480, endMin: 1200 },
      { day: 3, startMin: 480, endMin: 1200 },
      { day: 4, startMin: 480, endMin: 1200 },
      { day: 5, startMin: 480, endMin: 1200 },
      { day: 6, startMin: 480, endMin: 1200 },
      { day: 7, startMin: 480, endMin: 1200 },
    ],
  },
});
const parent = await upsertUser({
  username: 'demo_parent',
  name: 'Mrs. Shah (Demo)',
  role: 'parent',
  email: 'parent@example.com',
  phone: '9000000001',
});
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
    remarks: [
      {
        teacherId: teacher._id,
        text: 'Great consistency in classwork (demo).',
        visibleToParent: true,
        at: now,
      },
    ],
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

// Ensure parent link stays intact even on reruns
await User.updateOne(
  { _id: student._id },
  { $addToSet: { 'studentProfile.parentIds': parent._id } }
);

// Copy Std 10 courses & subjects read-only (keeping original library publicIds untouched!)
const courseMap = new Map();
for (const c of srcCourses) {
  let doc = await Course.findOne({
    name: c.name,
    stream: c.stream || '',
    medium: c.medium || 'English',
  }).lean();
  if (!doc) {
    doc = (
      await Course.create({
        name: c.name,
        stream: c.stream || '',
        medium: c.medium || 'English',
        status: 'active',
      })
    ).toObject();
  }
  courseMap.set(String(c._id), doc);
}

const demoSubjects = [];
for (const s of srcSubjects) {
  const newCourse = courseMap.get(String(s.courseId));
  if (!newCourse) continue;
  let doc = await Subject.findOne({ courseId: newCourse._id, name: s.name }).lean();
  if (!doc) {
    doc = (
      await Subject.create({
        courseId: newCourse._id,
        name: s.name,
        status: 'active',
        revision: 1,
        syllabus: { version: 1, file: null, uploadedAt: now, uploadedBy: admin._id },
        units: (s.units || []).map((u) => ({
          _id: new mongoose.Types.ObjectId(),
          title: u.title,
          order: u.order ?? 0,
          status: 'active',
          file: u.file || null,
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
          file: b.file || null,
          uploadedBy: admin._id,
          uploadedAt: now,
        })),
      })
    ).toObject();
  }
  demoSubjects.push(doc);
}

let primaryCourse =
  [...courseMap.values()].find((c) => c.medium === 'English') || [...courseMap.values()][0];
let primarySubject =
  demoSubjects.find((s) => String(s.courseId) === String(primaryCourse?._id)) || demoSubjects[0];

// Fallback: reuse courses/subjects already inside `learnnest_demo` if `learnnest` source DB had none.
if (!primaryCourse || !primarySubject) {
  const existingCourses = await Course.find({ status: 'active' }).lean();
  const existingSubjects = await Subject.find({ status: 'active' }).lean();
  primaryCourse =
    existingCourses.find((c) => c.name === 'Std 10' && c.medium === 'English') || existingCourses[0];
  primarySubject =
    existingSubjects.find(
      (s) => String(s.courseId) === String(primaryCourse?._id) && (s.units?.[0]?.topics?.length || 0) > 0
    ) ||
    existingSubjects.find((s) => String(s.courseId) === String(primaryCourse?._id)) ||
    existingSubjects[0];
}

if (!primaryCourse || !primarySubject) {
  throw new Error('Could not find Std 10 library course/subject to mirror into learnnest_demo.');
}

const firstUnit = primarySubject.units?.[0] || null;
const firstTopicId = firstUnit?.topics?.[0]?._id || new mongoose.Types.ObjectId();
const secondTopicId =
  firstUnit?.topics?.[1]?._id ||
  primarySubject.units?.[1]?.topics?.[0]?._id ||
  firstTopicId;

// Qualify teacher for primary subject
await User.updateOne(
  { _id: teacher._id },
  { $addToSet: { 'teacherProfile.subjectIds': primarySubject._id } }
);

// Batches (Morning for demo_student, Afternoon for demo_student2) — relative dates kept current!
let batch = await Batch.findOne({ name: 'Demo Std 10 Morning', academicYear: '2026-27' }).lean();
if (!batch) {
  batch = (
    await Batch.create({
      courseId: primaryCourse._id,
      name: 'Demo Std 10 Morning',
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: tenDaysAgoIST,
      endDate: addDaysIST(todayIST, 90),
      generatedThrough: todayIST,
      teaching: [{ subjectId: primarySubject._id, teacherId: teacher._id }],
      slots: [
        {
          _id: new mongoose.Types.ObjectId(),
          day: todayDow,
          startMin: 600,
          endMin: 660,
          subjectId: primarySubject._id,
          validFrom: tenDaysAgoIST,
        },
      ],
    })
  ).toObject();
} else {
  await Batch.updateOne(
    { _id: batch._id },
    {
      $set: {
        startDate: tenDaysAgoIST,
        endDate: addDaysIST(todayIST, 90),
        generatedThrough: todayIST,
        teaching: [{ subjectId: primarySubject._id, teacherId: teacher._id }],
      },
    }
  );
}

let batch2 = await Batch.findOne({ name: 'Demo Std 10 Afternoon', academicYear: '2026-27' }).lean();
if (!batch2) {
  batch2 = (
    await Batch.create({
      courseId: primaryCourse._id,
      name: 'Demo Std 10 Afternoon',
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: tenDaysAgoIST,
      endDate: addDaysIST(todayIST, 90),
      generatedThrough: todayIST,
      teaching: [{ subjectId: primarySubject._id, teacherId: teacher._id }],
      slots: [],
    })
  ).toObject();
} else {
  await Batch.updateOne(
    { _id: batch2._id },
    { $set: { startDate: tenDaysAgoIST, endDate: addDaysIST(todayIST, 90), generatedThrough: todayIST } }
  );
}

// Active enrollments (started 10 days ago so overdue/past tests/classes all count cleanly!)
let enr = await Enrollment.findOne({
  studentId: student._id,
  academicYear: '2026-27',
  status: 'active',
}).lean();
if (!enr) {
  enr = (
    await Enrollment.create({
      studentId: student._id,
      batchId: batch._id,
      academicYear: '2026-27',
      status: 'active',
      from: tenDaysAgoIST,
      subjectIds: [],
    })
  ).toObject();
} else {
  await Enrollment.updateOne({ _id: enr._id }, { $set: { batchId: batch._id, from: tenDaysAgoIST } });
}

let enr2 = await Enrollment.findOne({
  studentId: student2._id,
  academicYear: '2026-27',
  status: 'active',
}).lean();
if (!enr2) {
  enr2 = (
    await Enrollment.create({
      studentId: student2._id,
      batchId: batch2._id,
      academicYear: '2026-27',
      status: 'active',
      from: tenDaysAgoIST,
      subjectIds: [],
    })
  ).toObject();
} else {
  await Enrollment.updateOne({ _id: enr2._id }, { $set: { batchId: batch2._id, from: tenDaysAgoIST } });
}

// Calendar Event (+3d) & TeacherLeave (pending +5d, does NOT clash with today!)
await Event.findOneAndUpdate(
  { title: 'Demo Monthly Parent Orientation' },
  {
    $set: {
      kind: 'event',
      blocksClasses: false,
      fromDate: threeDaysLaterIST,
      toDate: threeDaysLaterIST,
      batchIds: [batch._id],
      description: 'Demo calendar event (classes run as scheduled).',
    },
  },
  { upsert: true }
);

await TeacherLeave.findOneAndUpdate(
  { teacherId: teacher._id, reason: 'Demo planned leave request (pending approval)' },
  {
    $set: {
      fromDate: fiveDaysLaterIST,
      toDate: fiveDaysLaterIST,
      status: 'pending',
    },
  },
  { upsert: true }
);

// Fee Plan + 1 PAID Invoice + 1 OVERDUE Invoice (with live fine!)
let plan = await FeePlan.findOne({ batchId: batch._id, name: 'Demo Standard Plan' }).lean();
if (!plan) {
  plan = (
    await FeePlan.create({
      batchId: batch._id,
      name: 'Demo Standard Plan',
      total: 1000000,
      instalments: [
        { no: 1, label: 'Term 1', amount: 500000, dueDate: tenDaysAgoIST },
        { no: 2, label: 'Term 2', amount: 500000, dueDate: fiveDaysAgoIST },
      ],
      lateFinePerDay: 2000, // ₹20/day
      maxFine: 50000,
      status: 'active',
    })
  ).toObject();
} else {
  await FeePlan.updateOne(
    { _id: plan._id },
    {
      $set: {
        instalments: [
          { no: 1, label: 'Term 1', amount: 500000, dueDate: tenDaysAgoIST },
          { no: 2, label: 'Term 2', amount: 500000, dueDate: fiveDaysAgoIST },
        ],
      },
    }
  );
}
await Enrollment.updateOne({ _id: enr._id }, { $set: { feePlanId: plan._id } });

let inv1 = await Invoice.findOne({ enrollmentId: enr._id, instalmentNo: 1 }).lean();
if (!inv1) {
  inv1 = (
    await Invoice.create({
      studentId: student._id,
      enrollmentId: enr._id,
      planId: plan._id,
      instalmentNo: 1,
      label: 'Term 1',
      amount: 500000,
      discount: 0,
      paidAmount: 500000,
      dueDate: tenDaysAgoIST,
      principalClearedDate: tenDaysAgoIST,
      lateFinePerDay: 2000,
      maxFine: 50000,
      status: 'paid',
    })
  ).toObject();
} else {
  await Invoice.updateOne(
    { _id: inv1._id },
    { $set: { dueDate: tenDaysAgoIST, principalClearedDate: tenDaysAgoIST, paidAmount: 500000, status: 'paid' } }
  );
}

// Paid Payment matching Term 1
const demoPay = await Payment.findOneAndUpdate(
  { receiptNo: 'DEMO-FY2627-0001' },
  {
    $setOnInsert: {
      studentId: student._id,
      allocations: [{ invoiceId: inv1._id, amount: 500000, fine: 0 }],
      kind: 'payment',
      amount: 500000,
      method: 'upi',
      status: 'success',
      paidAt: new Date(now.getTime() - 10 * DAY_MS),
      paidDate: tenDaysAgoIST,
      receiptNo: 'DEMO-FY2627-0001',
      recordedBy: admin._id,
      note: 'Demo Term 1 paid receipt',
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

// Overdue Invoice (Term 2 due 5 days ago, ₹5,000 + ₹100 live late fine!)
const existingInv2 = await Invoice.findOne({ enrollmentId: enr._id, instalmentNo: 2 }).lean();
if (!existingInv2) {
  await Invoice.create({
    studentId: student._id,
    enrollmentId: enr._id,
    planId: plan._id,
    instalmentNo: 2,
    label: 'Term 2 (Overdue Demo)',
    amount: 500000,
    discount: 0,
    paidAmount: 0,
    dueDate: fiveDaysAgoIST,
    lateFinePerDay: 2000,
    maxFine: 50000,
    status: 'pending',
  });
} else {
  await Invoice.updateOne(
    { _id: existingInv2._id },
    {
      $set: {
        dueDate: fiveDaysAgoIST,
        paidAmount: 0,
        status: 'pending',
        lateFinePerDay: 2000,
        maxFine: 50000,
      },
    }
  );
}

// =========================================================================
// LECTURES: (1) TODAY Live-Startable, (2) Completed Yesterday, (3) Missed 2d ago, (4) Recorded Video
// =========================================================================
await Lecture.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Live Class (Start Now)' },
  {
    $set: {
      subjectId: primarySubject._id,
      teacherId: teacher._id,
      isExtra: true,
      kind: 'class',
      mode: 'livekit',
      date: todayIST,
      startMin: liveStartMin,
      endMin: liveEndMin,
      startAt: new Date(now.getTime() - 5 * 60_000),
      endAt: new Date(now.getTime() + 55 * 60_000),
      status: 'scheduled',
      attendanceMarked: false,
      coverageLogged: false,
      liveEndedAt: null,
      liveStartedAt: null,
    },
  },
  { upsert: true }
);

const completedLec = await Lecture.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Completed Lecture (Present)' },
  {
    $set: {
      subjectId: primarySubject._id,
      teacherId: teacher._id,
      isExtra: true,
      kind: 'class',
      mode: 'offline',
      date: yesterdayIST,
      startMin: 600,
      endMin: 660,
      startAt: istMinutesToUTC(yesterdayIST, 600),
      endAt: istMinutesToUTC(yesterdayIST, 660),
      status: 'completed',
      attendanceMarked: true,
      attendanceMarkedBy: teacher._id,
      attendanceMarkedAt: istMinutesToUTC(yesterdayIST, 665),
      coverageLogged: true,
      loggedBy: teacher._id,
      loggedAt: istMinutesToUTC(yesterdayIST, 670),
      topics: [{ topicId: firstTopicId, status: 'completed' }],
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

await Attendance.findOneAndUpdate(
  { lectureId: completedLec._id, studentId: student._id },
  {
    $set: {
      batchId: batch._id,
      subjectId: primarySubject._id,
      date: yesterdayIST,
      status: 'present',
      confirmed: true,
    },
  },
  { upsert: true }
);

// Past absent lecture -> populates Missed Topics!
const missedLec = await Lecture.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Past Lecture (Missed Topic)' },
  {
    $set: {
      subjectId: primarySubject._id,
      teacherId: teacher._id,
      isExtra: true,
      kind: 'class',
      mode: 'offline',
      date: twoDaysAgoIST,
      startMin: 600,
      endMin: 660,
      startAt: istMinutesToUTC(twoDaysAgoIST, 600),
      endAt: istMinutesToUTC(twoDaysAgoIST, 660),
      status: 'completed',
      attendanceMarked: true,
      attendanceMarkedBy: teacher._id,
      attendanceMarkedAt: istMinutesToUTC(twoDaysAgoIST, 665),
      coverageLogged: true,
      loggedBy: teacher._id,
      loggedAt: istMinutesToUTC(twoDaysAgoIST, 670),
      topics: [{ topicId: secondTopicId, status: 'completed' }],
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

await Attendance.findOneAndUpdate(
  { lectureId: missedLec._id, studentId: student._id },
  {
    $set: {
      batchId: batch._id,
      subjectId: primarySubject._id,
      date: twoDaysAgoIST,
      status: 'absent',
      confirmed: true,
    },
  },
  { upsert: true }
);

// Uploaded standalone recorded video (Google official YouTube IFrame API demo video — embeddable!)
await Lecture.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Recorded Session (Unit 1)' },
  {
    $set: {
      subjectId: primarySubject._id,
      teacherId: teacher._id,
      kind: 'video',
      mode: 'upload',
      date: yesterdayIST,
      startMin: 600,
      endMin: 630,
      startAt: istMinutesToUTC(yesterdayIST, 600),
      endAt: istMinutesToUTC(yesterdayIST, 630),
      status: 'completed',
      topicIds: [firstTopicId],
      uploadedBy: teacher._id,
      hidden: false,
      recordingParts: [
        {
          title: 'Part 1 — Demo Video',
          youtubeId: 'M7lc1UVf-VE',
          order: 0,
          addedBy: teacher._id,
          addedAt: now,
        },
      ],
    },
  },
  { upsert: true }
);

// Study Material (uses real mirrored read-only unit PDF publicId if available!)
const sampleUnitFile =
  primarySubject.units?.find((u) => u.file?.publicId)?.file || null;
await Material.findOneAndUpdate(
  { title: 'Demo Study Notes — Unit 1', subjectId: primarySubject._id },
  {
    $set: {
      batchIds: [batch._id],
      unitId: firstUnit?._id || null,
      topicId: firstTopicId,
      kind: 'note',
      files: sampleUnitFile ? [sampleUnitFile] : [],
      uploadedBy: teacher._id,
      createdDate: yesterdayIST,
      hidden: false,
    },
  },
  { upsert: true }
);

// Active Assignment (due +3d, unsubmitted) + Graded Assignment (for marks/feedback view)
await Assignment.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Homework: Unit 1 Practice' },
  {
    $set: {
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      teacherId: teacher._id,
      instructions: 'Solve questions 1 to 5 from Unit 1 and upload a photo or PDF.',
      files: [],
      dueAt: new Date(now.getTime() + 3 * DAY_MS),
      maxMarks: 20,
      status: 'active',
      createdDate: yesterdayIST,
    },
  },
  { upsert: true }
);

const gradedAsgn = await Assignment.findOneAndUpdate(
  { batchId: batch._id, title: 'Demo Graded Worksheet' },
  {
    $set: {
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      teacherId: teacher._id,
      instructions: 'Completed starter worksheet (demo graded submission).',
      files: [],
      dueAt: new Date(now.getTime() - DAY_MS),
      maxMarks: 10,
      status: 'active',
      createdDate: twoDaysAgoIST,
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

await Submission.findOneAndUpdate(
  { assignmentId: gradedAsgn._id, studentId: student._id },
  {
    $set: {
      files: sampleUnitFile ? [sampleUnitFile] : [],
      submittedAt: new Date(now.getTime() - 2 * DAY_MS),
      isLate: false,
      marks: 9,
      feedback: 'Clear, well-structured steps!',
      gradedBy: teacher._id,
      gradedAt: new Date(now.getTime() - DAY_MS),
      returnedAt: null,
    },
  },
  { upsert: true }
);

// =========================================================================
// QUESTIONS & TESTS:
//  - Completed Closed Test (with ranked attempts)
//  - OPEN Test right now (unattempted by demo_student!)
//  - Sectioned Exam with pending manual marking (FE5)
//  - Daily Quiz (today) + DPP (open +3d) + Published Offline Exam
// =========================================================================
let qSingle = await Question.findOne({
  subjectId: primarySubject._id,
  text: 'Demo Question: Which number is prime?',
}).lean();
if (!qSingle) {
  const o1 = new mongoose.Types.ObjectId();
  const o2 = new mongoose.Types.ObjectId();
  qSingle = (
    await Question.create({
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      type: 'single',
      difficulty: 'easy',
      text: 'Demo Question: Which number is prime?',
      normalizedText: 'demo question: which number is prime?',
      options: [
        { _id: o1, text: '7' },
        { _id: o2, text: '9' },
      ],
      correct: [o1],
      explanation: '7 has only two positive divisors: 1 and 7.',
      marks: 2,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacher._id,
    })
  ).toObject();
}

let qNum = await Question.findOne({
  subjectId: primarySubject._id,
  text: 'Demo Numerical: What is 2.5 + 1.5?',
}).lean();
if (!qNum) {
  qNum = (
    await Question.create({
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
    })
  ).toObject();
}

let qFill = await Question.findOne({
  subjectId: primarySubject._id,
  text: 'Demo Blank: Capital of Gujarat is ___.',
}).lean();
if (!qFill) {
  qFill = (
    await Question.create({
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
    })
  ).toObject();
}

let qDesc = await Question.findOne({
  subjectId: primarySubject._id,
  text: 'Demo Descriptive: Explain one property of prime numbers.',
}).lean();
if (!qDesc) {
  qDesc = (
    await Question.create({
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
    })
  ).toObject();
}

// Completed closed test
const closedTest = await Test.findOneAndUpdate(
  { title: 'Demo Closed Practice Test' },
  {
    $set: {
      kind: 'test',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      published: true,
      durationMin: 10,
      maxMarks: 2,
      opensAt: new Date(now.getTime() - 2 * DAY_MS),
      closesAt: new Date(now.getTime() - DAY_MS),
      negativeMarks: 0,
      items: [{ questionId: qSingle._id, marks: 2 }],
      createdBy: teacher._id,
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

await Attempt.findOneAndUpdate(
  { testId: closedTest._id, studentId: student._id },
  {
    $setOnInsert: {
      batchId: batch._id,
      status: 'submitted',
      gradingStatus: 'complete',
      startedAt: new Date(now.getTime() - 2 * DAY_MS),
      submittedAt: new Date(now.getTime() - 2 * DAY_MS + 300_000),
      score: 2,
      answers: [
        {
          questionId: qSingle._id,
          topicId: firstTopicId,
          selected: qSingle.correct,
          isCorrect: true,
          marksAwarded: 2,
        },
      ],
    },
  },
  { upsert: true }
);

// OPEN Test right now (unattempted so user can take it!)
await Test.findOneAndUpdate(
  { title: 'Demo Open Test (Take Now)' },
  {
    $set: {
      kind: 'test',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      published: true,
      durationMin: 15,
      maxMarks: 4,
      opensAt: new Date(now.getTime() - HOUR_MS),
      closesAt: new Date(now.getTime() + 3 * DAY_MS),
      negativeMarks: 0,
      items: [
        { questionId: qSingle._id, marks: 2 },
        { questionId: qNum._id, marks: 2 },
      ],
      createdBy: teacher._id,
    },
  },
  { upsert: true }
);

// Sectioned exam with answer waiting for manual marking (FE5)
let secTest = await Test.findOne({ title: 'Demo Sectioned Exam (FE5)', batchIds: batch._id }).lean();
if (!secTest) {
  const secAId = new mongoose.Types.ObjectId();
  const secBId = new mongoose.Types.ObjectId();
  secTest = (
    await Test.create({
      title: 'Demo Sectioned Exam (FE5)',
      kind: 'test',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      published: true,
      durationMin: 30,
      maxMarks: 9,
      opensAt: new Date(now.getTime() - 2 * DAY_MS),
      closesAt: new Date(now.getTime() - HOUR_MS),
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
    })
  ).toObject();
} else {
  await Test.updateOne(
    { _id: secTest._id },
    {
      $set: {
        opensAt: new Date(now.getTime() - 2 * DAY_MS),
        closesAt: new Date(now.getTime() - HOUR_MS),
      },
    }
  );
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
      startedAt: new Date(now.getTime() - 2 * DAY_MS),
      submittedAt: new Date(now.getTime() - 2 * DAY_MS + 600_000),
      answers: [
        { questionId: qNum._id, topicId: firstTopicId, numericAnswer: '4', isCorrect: true, marksAwarded: 2 },
        { questionId: qFill._id, topicId: firstTopicId, textAnswer: 'Gandhinagar', isCorrect: true, marksAwarded: 2 },
        {
          questionId: qDesc._id,
          topicId: firstTopicId,
          textAnswer: 'A prime number is divisible only by 1 and itself.',
          isCorrect: null,
          marksAwarded: null,
        },
      ],
    },
  },
  { upsert: true }
);

// Daily quiz (today) + DPP (+3d) + Published Offline Exam
await Test.findOneAndUpdate(
  { kind: 'daily', batchIds: { $in: [batch._id] }, subjectId: primarySubject._id, date: todayIST },
  {
    $set: {
      title: `Daily Quiz (${todayIST})`,
      batchIds: [batch._id],
      published: true,
      durationMin: 10,
      maxMarks: 2,
      opensAt: istMinutesToUTC(todayIST, 0),
      closesAt: istMinutesToUTC(todayIST, 1439),
      items: [{ questionId: qSingle._id, marks: 2 }],
      createdBy: teacher._id,
    },
  },
  { upsert: true }
);

await Test.findOneAndUpdate(
  { title: 'Demo DPP — Quick Practice' },
  {
    $set: {
      kind: 'dpp',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      published: true,
      durationMin: null,
      maxMarks: 2,
      opensAt: new Date(now.getTime() - HOUR_MS),
      closesAt: new Date(now.getTime() + 3 * DAY_MS),
      items: [{ questionId: qNum._id, marks: 2 }],
      createdBy: teacher._id,
    },
  },
  { upsert: true }
);

const offlineExam = await Test.findOneAndUpdate(
  { title: 'Demo Unit Test (Offline Marks)' },
  {
    $set: {
      kind: 'offline',
      batchIds: [batch._id],
      subjectId: primarySubject._id,
      date: yesterdayIST,
      published: true,
      durationMin: null,
      maxMarks: 25,
      opensAt: istMinutesToUTC(yesterdayIST, 540),
      closesAt: istMinutesToUTC(yesterdayIST, 600),
      items: [],
      createdBy: teacher._id,
    },
  },
  { upsert: true, returnDocument: 'after' }
).lean();

await Attempt.findOneAndUpdate(
  { testId: offlineExam._id, studentId: student._id },
  {
    $set: {
      batchId: batch._id,
      status: 'submitted',
      gradingStatus: 'complete',
      startedAt: istMinutesToUTC(yesterdayIST, 540),
      submittedAt: istMinutesToUTC(yesterdayIST, 600),
      score: 21,
      answers: [],
    },
  },
  { upsert: true }
);

// Revision loop item due today!
await RevisionItem.findOneAndUpdate(
  { studentId: student._id, topicId: firstTopicId },
  {
    $set: {
      batchId: batch._id,
      subjectId: primarySubject._id,
      wrongCount: 1,
      doubtCount: 1,
      level: 0,
      mastered: false,
      lastResult: 'pending',
      nextRevisionAt: new Date(now.getTime() - 3600_000),
    },
  },
  { upsert: true }
);

// Doubts + cleaned SharedDoubt (FE7)
await Doubt.findOneAndUpdate(
  { studentId: student._id, title: 'Demo Doubt: Unit 1 Overview' },
  {
    $setOnInsert: {
      batchId: batch._id,
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      text: 'Can we review the key formula from Unit 1?',
      assignedTo: teacher._id,
      status: 'assigned',
      assignedAt: new Date(now.getTime() - 2 * HOUR_MS),
    },
  },
  { upsert: true }
);

let solvedDoubt = await Doubt.findOne({
  studentId: student._id,
  title: 'Demo Solved Doubt: Quadratic Roots',
}).lean();
if (!solvedDoubt) {
  const replyAt = new Date(now.getTime() - 45 * 60_000);
  solvedDoubt = (
    await Doubt.create({
      studentId: student._id,
      batchId: batch._id,
      subjectId: primarySubject._id,
      topicId: firstTopicId,
      title: 'Demo Solved Doubt: Quadratic Roots',
      text: 'How do we find the discriminant of a quadratic equation?',
      assignedTo: teacher._id,
      status: 'answered',
      assignedAt: new Date(now.getTime() - HOUR_MS),
      lastAnsweredAt: replyAt,
      replies: [
        {
          userId: teacher._id,
          text: 'Use D = b^2 - 4ac. If D > 0, there are two distinct real roots.',
          at: replyAt,
        },
      ],
    })
  ).toObject();
}

if (!(await SharedDoubt.exists({ sourceDoubtId: solvedDoubt._id }))) {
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

// Conversations & Messages (batch group + direct student-teacher)
let batchConv = await Conversation.findOne({ kind: 'batch', batchId: batch._id }).lean();
if (!batchConv) {
  batchConv = (
    await Conversation.create({
      kind: 'batch',
      batchId: batch._id,
      memberIds: [teacher._id, student._id],
      lastMessageAt: now,
    })
  ).toObject();
}
if ((await Message.countDocuments({ conversationId: batchConv._id })) === 0) {
  await Message.create([
    {
      conversationId: batchConv._id,
      senderId: teacher._id,
      text: 'Welcome to Demo Std 10 Morning! Today’s live class is ready to start.',
    },
    {
      conversationId: batchConv._id,
      senderId: student._id,
      text: 'Thank you sir, I will join shortly!',
    },
  ]);
}

const directKey = [String(student._id), String(teacher._id)].sort().join(':');
let directConv = await Conversation.findOne({ directKey }).lean();
if (!directConv) {
  directConv = (
    await Conversation.create({
      kind: 'direct',
      directKey,
      studentId: student._id,
      memberIds: [teacher._id, student._id],
      lastMessageAt: now,
    })
  ).toObject();
}
if ((await Message.countDocuments({ conversationId: directConv._id })) === 0) {
  await Message.create({
    conversationId: directConv._id,
    senderId: teacher._id,
    text: 'Keep up the good work on Unit 1 practice!',
  });
}

// Announcements (pinned institute + batch)
if (!(await Announcement.exists({ title: 'Welcome to LearnNest Demo Academy' }))) {
  await Announcement.create({
    authorId: admin._id,
    title: 'Welcome to LearnNest Demo Academy',
    body: 'This is a separate demo database (learnnest_demo). All accounts use example.com and no real emails are sent.',
    batchIds: [],
    roles: [],
    pinned: true,
    pinnedAt: now,
  });
}
if (!(await Announcement.exists({ title: 'Demo Batch Reminder: Live Class Today' }))) {
  await Announcement.create({
    authorId: teacher._id,
    title: 'Demo Batch Reminder: Live Class Today',
    body: 'Today’s live session and open practice test are available now.',
    batchIds: [batch._id],
    roles: ['student', 'parent'],
    pinned: false,
  });
}

// Ticket (feedback/inquiry linked to demo_student)
await Ticket.findOneAndUpdate(
  { refNo: 'TKT-DEMO-0001' },
  {
    $setOnInsert: {
      refNo: 'TKT-DEMO-0001',
      kind: 'feedback',
      userId: student._id,
      name: student.name,
      email: student.email,
      message: 'Demo feedback ticket for manual admin queue check.',
      status: 'open',
    },
  },
  { upsert: true }
);

// Batch Competition (FE2 — today through +7d)
await Competition.findOneAndUpdate(
  { title: 'Demo Std 10 XP Challenge' },
  {
    $set: {
      courseId: primaryCourse._id,
      academicYear: '2026-27',
      batchIds: [batch._id, batch2._id],
      startDate: todayIST,
      endDate: sevenDaysLaterIST,
      status: 'active',
      createdBy: admin._id,
    },
  },
  { upsert: true }
);

// PTM Slots (FE3 — relative +3d!)
const ptmStart = istMinutesToUTC(threeDaysLaterIST, 1020);
const ptmEnd = istMinutesToUTC(threeDaysLaterIST, 1040);
await PtmSlot.findOneAndUpdate(
  { teacherId: teacher._id, mode: 'in_person', locationOrLink: 'Room 101 (Demo)' },
  {
    $set: {
      date: threeDaysLaterIST,
      startMin: 1020,
      endMin: 1040,
      startAt: ptmStart,
      endAt: ptmEnd,
      status: 'available',
      createdBy: teacher._id,
    },
  },
  { upsert: true }
);
await PtmSlot.findOneAndUpdate(
  { teacherId: teacher._id, mode: 'online', locationOrLink: 'https://example.com/demo-ptm' },
  {
    $set: {
      date: threeDaysLaterIST,
      startMin: 1050,
      endMin: 1070,
      startAt: istMinutesToUTC(threeDaysLaterIST, 1050),
      endAt: istMinutesToUTC(threeDaysLaterIST, 1070),
      status: 'booked',
      booking: {
        parentId: parent._id,
        studentId: student._id,
        batchId: batch._id,
        note: 'Discuss Unit 1 progress',
        bookedAt: now,
      },
      createdBy: teacher._id,
    },
  },
  { upsert: true }
);

// Active Student ID Card with random QR token (FE12)
if (!(await StudentIdCard.exists({ studentId: student._id, status: 'active' }))) {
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

// Teacher Salaries (FE4 — paid last month, draft current month)
const curMonth = todayIST.slice(0, 7);
const [yr, mo] = curMonth.split('-').map(Number);
const prevMonth = mo === 1 ? `${yr - 1}-12` : `${yr}-${String(mo - 1).padStart(2, '0')}`;
if (!(await Salary.exists({ teacherId: teacher._id, month: prevMonth, status: 'paid' }))) {
  await Salary.create({
    teacherId: teacher._id,
    month: prevMonth,
    base: 2500000,
    additions: [{ label: 'Extra batch bonus', amount: 250000 }],
    deductions: [{ label: 'Leave deduction', amount: 50000 }],
    net: 2700000,
    status: 'paid',
    paidDate: `${curMonth}-01`,
    paidAt: now,
    paidMethod: 'bank',
    paymentReference: 'DEMO-SAL-REF',
    paidBy: accountant._id,
    slipNo: `DEMO-SAL-${prevMonth}-0001`,
    createdBy: accountant._id,
  });
}
if (!(await Salary.exists({ teacherId: teacher._id, month: curMonth, status: 'draft' }))) {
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

// Flagged Dashboard Refund & Backup Status (FE10 — no live gateway/Cloudinary calls)
if (demoPay) {
  await Refund.findOneAndUpdate(
    { receiptTag: 'ln_dash_demo_98' },
    {
      $setOnInsert: {
        paymentId: demoPay._id,
        studentId: student._id,
        origin: 'dashboard',
        razorpayPaymentId: 'pay_demo_98',
        razorpayRefundId: 'rfnd_demo_dash_98',
        amount: 25000,
        scope: 'external',
        status: 'processed',
        reason: 'Demo dashboard refund example (flagged for manual review)',
        needsManualReconcile: true,
        reconcileNote: 'Demo record only — no real money moved.',
        requestedAt: now,
        processedAt: now,
        processedDate: todayIST,
      },
    },
    { upsert: true }
  );
}
await Backup.findOneAndUpdate(
  { backupId: 'bk_demo_2027-01-02_03-00-00' },
  {
    $set: {
      dbName: 'learnnest_demo',
      trigger: 'scheduled',
      status: 'success',
      dayIST: todayIST,
      startedAt: now,
      finishedAt: now,
      durationMs: 1200,
      snapshotMode: 'snapshot',
      collectionCount: 35,
      documentCount: 40,
      rawBytes: 18000,
      compressedBytes: 5200,
      encryptedBytes: 5233,
      chunkCount: 1,
      chunks: [
        {
          partIndex: 1,
          publicId: 'learnnest/learnnest_demo/backups/bk_demo_2027-01-02_03-00-00/part_001.enc',
          bytes: 5233,
          sha256: '0'.repeat(64),
        },
      ],
      manifestPublicId: 'learnnest/learnnest_demo/backups/bk_demo_2027-01-02_03-00-00/manifest.enc',
      keyFingerprint: 'demo0000',
    },
  },
  { upsert: true }
);

// Unread in-app Notification per role (idempotent via dedupeKey!)
const demoNotices = [
  { user: admin, type: 'announcement_new', title: 'Demo: Dashboard refund flagged', link: '/admin/fees' },
  { user: teacher, type: 'doubt_assigned', title: 'Demo: New doubt waiting for reply', link: '/teacher/doubts' },
  { user: student, type: 'test_published', title: 'Demo: Open test ready to attempt', link: '/student/tests' },
  { user: parent, type: 'fee_overdue', title: 'Demo: Term 2 fee is overdue', link: '/parent/fees' },
  { user: accountant, type: 'announcement_new', title: 'Demo: Draft salary ready for review', link: '/accountant/salaries' },
];
for (const n of demoNotices) {
  await Notification.updateOne(
    { dedupeKey: `demo_welcome:${n.user.role}` },
    {
      $setOnInsert: {
        userId: n.user._id,
        type: n.type,
        title: n.title,
        body: 'Seeded demo notification (no email sent).',
        link: n.link,
        dedupeKey: `demo_welcome:${n.user.role}`,
      },
    },
    { upsert: true }
  );
}

console.log(
  JSON.stringify(
    {
      db: mongoose.connection.name,
      todayIST,
      primaryCourse: `${primaryCourse.name} (${primaryCourse.medium})`,
      primarySubject: primarySubject.name,
      accounts: ['demo_admin', 'demo_accountant', 'demo_teacher', 'demo_student', 'demo_student2', 'demo_parent'],
      emailDomain: 'example.com',
      passwordSource: generatedRandom ? 'generated_once' : 'env_or_cli',
      ...(generatedRandom ? { oneTimePassword: demoPassword } : {}),
    },
    null,
    2
  )
);

await mongoose.disconnect();
