import mongoose from 'mongoose';
import { Attempt } from '../models/Attempt.js';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { User } from '../models/User.js';
import { getNow } from '../utils/clock.js';
import { toISTDateString } from '../utils/date.js';
import { buildCsvDocument } from './feeReports.service.js';
import { getEffectiveMaxMarks, toCents } from './tests.service.js';

export const UTF8_BOM = '\uFEFF';

async function getTeacherScope(teacherId) {
  const batches = await Batch.find({
    status: 'active',
    'teaching.teacherId': teacherId,
  })
    .select('_id name academicYear courseId teaching')
    .lean();
  const batchIds = batches.map((b) => b._id);
  const subjectIdsByBatch = new Map();
  const allSubjectIds = new Set();
  for (const b of batches) {
    const sids = (b.teaching || [])
      .filter((t) => String(t.teacherId) === String(teacherId))
      .map((t) => String(t.subjectId));
    subjectIdsByBatch.set(String(b._id), new Set(sids));
    for (const s of sids) allSubjectIds.add(s);
  }
  return { batches, batchIds, subjectIdsByBatch, allSubjectIds };
}

/**
 * Students report (K5).
 * Correction #3: Teacher view NEVER includes dob, address, phone, email, parent contacts,
 * documents, consent, concession, or any fee fields.
 */
export async function buildStudentsReport({ actor, filters = {} }) {
  const isAdmin = actor.role === 'admin';
  const batchFilter = {};
  if (filters.batchId) batchFilter._id = new mongoose.Types.ObjectId(filters.batchId);
  if (filters.academicYear) batchFilter.academicYear = filters.academicYear;

  let allowedBatchIds = null;
  if (!isAdmin) {
    const scope = await getTeacherScope(actor._id);
    allowedBatchIds = scope.batchIds;
    if (filters.batchId && !allowedBatchIds.some((id) => String(id) === String(filters.batchId))) {
      return { rows: [], isTeacher: true };
    }
    if (!filters.batchId) batchFilter._id = { $in: allowedBatchIds };
  }

  const batches = await Batch.find(batchFilter)
    .select('_id name academicYear courseId')
    .lean();
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const courseIds = [...new Set(batches.map((b) => String(b.courseId)).filter(Boolean))];
  const courses = courseIds.length
    ? await Course.find({ _id: { $in: courseIds } }).select('_id name stream medium').lean()
    : [];
  const courseMap = new Map(courses.map((c) => [String(c._id), c]));

  const filteredBatchIds = batches
    .filter((b) => {
      const c = courseMap.get(String(b.courseId));
      if (filters.courseId && String(b.courseId) !== String(filters.courseId)) return false;
      if (filters.medium && (c?.medium || 'English') !== filters.medium) return false;
      return true;
    })
    .map((b) => b._id);

  const enrFilter = { status: filters.enrollmentStatus || 'active' };
  if (filteredBatchIds.length || filters.batchId || filters.courseId || filters.medium || filters.academicYear || !isAdmin) {
    enrFilter.batchId = { $in: filteredBatchIds };
  }
  const enrollments = await Enrollment.find(enrFilter)
    .select(isAdmin ? 'studentId batchId academicYear status from to concessionPercent' : 'studentId batchId academicYear status from')
    .lean();

  const studentIds = [...new Set(enrollments.map((e) => e.studentId))];
  const userSelect = isAdmin
    ? 'name username email phone status studentProfile.admissionNo studentProfile.dob studentProfile.gender studentProfile.address studentProfile.parentIds'
    : 'name username status studentProfile.admissionNo';
  const students = studentIds.length
    ? await User.find({ _id: { $in: studentIds }, role: 'student' }).select(userSelect).lean()
    : [];
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  let parentMap = new Map();
  if (isAdmin) {
    const parentIds = [
      ...new Set(students.flatMap((s) => (s.studentProfile?.parentIds || []).map(String))),
    ];
    if (parentIds.length) {
      const parents = await User.find({ _id: { $in: parentIds } }).select('name phone email').lean();
      parentMap = new Map(parents.map((p) => [String(p._id), p]));
    }
  }

  const rows = [];
  for (const enr of enrollments) {
    const s = studentMap.get(String(enr.studentId));
    if (!s) continue;
    if (filters.status && s.status !== filters.status) continue;
    const b = batchMap.get(String(enr.batchId));
    const c = b ? courseMap.get(String(b.courseId)) : null;

    if (isAdmin) {
      const primaryParent = (s.studentProfile?.parentIds || []).map((pid) => parentMap.get(String(pid))).find(Boolean);
      rows.push({
        studentId: String(s._id),
        admissionNo: s.studentProfile?.admissionNo || '',
        name: s.name,
        username: s.username,
        status: s.status,
        batchName: b?.name || '',
        courseName: c ? [c.name, c.stream].filter(Boolean).join(' ') : '',
        medium: c?.medium || 'English',
        academicYear: enr.academicYear,
        phone: s.phone || '',
        email: s.email || '',
        dob: s.studentProfile?.dob || '',
        address: s.studentProfile?.address || '',
        parentName: primaryParent?.name || '',
        parentPhone: primaryParent?.phone || '',
        concessionPercent: enr.concessionPercent ?? 0,
      });
    } else {
      // STRICT teacher fields — ZERO private contacts, dob, address, parent contacts, or concession!
      rows.push({
        studentId: String(s._id),
        admissionNo: s.studentProfile?.admissionNo || '',
        name: s.name,
        username: s.username,
        status: s.status,
        batchName: b?.name || '',
        courseName: c ? [c.name, c.stream].filter(Boolean).join(' ') : '',
        medium: c?.medium || 'English',
        academicYear: enr.academicYear,
      });
    }
  }

  return { rows, isTeacher: !isAdmin };
}

export function studentsReportToCsv(report) {
  if (report.isTeacher) {
    const headers = ['Admission No', 'Name', 'Username', 'Status', 'Batch', 'Course', 'Medium', 'Academic Year'];
    const rows = report.rows.map((r) => [
      r.admissionNo, r.name, r.username, r.status, r.batchName, r.courseName, r.medium, r.academicYear,
    ]);
    return UTF8_BOM + buildCsvDocument(headers, rows);
  }
  const headers = [
    'Admission No', 'Name', 'Username', 'Status', 'Batch', 'Course', 'Medium', 'Academic Year',
    'Phone', 'Email', 'DOB', 'Address', 'Parent Name', 'Parent Phone', 'Concession %',
  ];
  const rows = report.rows.map((r) => [
    r.admissionNo, r.name, r.username, r.status, r.batchName, r.courseName, r.medium, r.academicYear,
    r.phone, r.email, r.dob, r.address, r.parentName, r.parentPhone, r.concessionPercent,
  ]);
  return UTF8_BOM + buildCsvDocument(headers, rows);
}

/**
 * Attendance report (Present & Absent only, confirmed non-cancelled classes).
 */
export async function buildAttendanceSummaryReport({ actor, filters = {} }) {
  const isAdmin = actor.role === 'admin';
  const match = { confirmed: true };
  if (filters.fromDate || filters.toDate) {
    match.date = {};
    if (filters.fromDate) match.date.$gte = filters.fromDate;
    if (filters.toDate) match.date.$lte = filters.toDate;
  }
  if (filters.batchId) match.batchId = new mongoose.Types.ObjectId(filters.batchId);
  if (filters.subjectId) match.subjectId = new mongoose.Types.ObjectId(filters.subjectId);

  if (!isAdmin) {
    const scope = await getTeacherScope(actor._id);
    if (!scope.batchIds.length) return { rows: [] };
    if (filters.batchId && !scope.batchIds.some((id) => String(id) === String(filters.batchId))) {
      return { rows: [] };
    }
    if (!filters.batchId) match.batchId = { $in: scope.batchIds };
    if (filters.subjectId && !scope.allSubjectIds.has(String(filters.subjectId))) {
      return { rows: [] };
    }
    if (!filters.subjectId) {
      match.subjectId = { $in: [...scope.allSubjectIds].map((id) => new mongoose.Types.ObjectId(id)) };
    }
  }

  const rawRows = await Attendance.find(match)
    .select('lectureId studentId batchId subjectId status')
    .lean();
  if (!rawRows.length) return { rows: [] };

  const lecIds = [...new Set(rawRows.map((r) => String(r.lectureId)))];
  const [lectures, students, batches, subjects] = await Promise.all([
    Lecture.find({ _id: { $in: lecIds } }).select('_id status').lean(),
    User.find({ _id: { $in: [...new Set(rawRows.map((r) => String(r.studentId)))] } })
      .select('_id name studentProfile.admissionNo')
      .lean(),
    Batch.find({ _id: { $in: [...new Set(rawRows.map((r) => String(r.batchId)))] } })
      .select('_id name academicYear')
      .lean(),
    Subject.find({ _id: { $in: [...new Set(rawRows.map((r) => String(r.subjectId)))] } })
      .select('_id name')
      .lean(),
  ]);

  const lecMap = new Map(lectures.map((l) => [String(l._id), l.status]));
  const sMap = new Map(students.map((s) => [String(s._id), s]));
  const bMap = new Map(batches.map((b) => [String(b._id), b]));
  const subMap = new Map(subjects.map((s) => [String(s._id), s.name]));

  const grouped = new Map();
  for (const r of rawRows) {
    if (lecMap.get(String(r.lectureId)) === 'cancelled') continue;
    const key = `${String(r.studentId)}:${String(r.batchId)}:${String(r.subjectId)}`;
    if (!grouped.has(key)) {
      const stu = sMap.get(String(r.studentId));
      const b = bMap.get(String(r.batchId));
      grouped.set(key, {
        studentId: String(r.studentId),
        admissionNo: stu?.studentProfile?.admissionNo || '',
        studentName: stu?.name || 'Student',
        batchName: b?.name || '',
        academicYear: b?.academicYear || '',
        subjectName: subMap.get(String(r.subjectId)) || 'Subject',
        present: 0,
        absent: 0,
        total: 0,
      });
    }
    const g = grouped.get(key);
    g.total += 1;
    if (r.status === 'present') g.present += 1;
    else g.absent += 1;
  }

  const rows = [...grouped.values()]
    .map((g) => ({
      ...g,
      percentage: g.total > 0 ? Math.round((g.present / g.total) * 1000) / 10 : null,
    }))
    .sort((a, b) => a.studentName.localeCompare(b.studentName));

  return { rows };
}

export function attendanceReportToCsv(report) {
  const headers = ['Admission No', 'Student', 'Batch', 'Academic Year', 'Subject', 'Present', 'Absent', 'Total', 'Percentage'];
  const rows = report.rows.map((r) => [
    r.admissionNo, r.studentName, r.batchName, r.academicYear, r.subjectName,
    r.present, r.absent, r.total, r.percentage !== null ? `${r.percentage}%` : 'No classes yet',
  ]);
  return UTF8_BOM + buildCsvDocument(headers, rows);
}

/**
 * Performance report (K5).
 * Correction #5: Strictly CLOSED and PUBLISHED work only (never draft, open, or unpublished offline exams).
 */
export async function buildPerformanceExportReport({ actor, filters = {} }) {
  const now = getNow();
  const isAdmin = actor.role === 'admin';

  const testFilter = {
    published: true,
    $or: [{ kind: 'offline' }, { closesAt: { $lte: now } }],
  };
  if (filters.batchId) testFilter.batchIds = new mongoose.Types.ObjectId(filters.batchId);
  if (filters.subjectId) testFilter.subjectId = new mongoose.Types.ObjectId(filters.subjectId);

  if (!isAdmin) {
    const scope = await getTeacherScope(actor._id);
    if (!scope.batchIds.length) return { rows: [] };
    if (filters.batchId && !scope.batchIds.some((id) => String(id) === String(filters.batchId))) {
      return { rows: [] };
    }
    if (!filters.batchId) testFilter.batchIds = { $in: scope.batchIds };
    if (filters.subjectId && !scope.allSubjectIds.has(String(filters.subjectId))) {
      return { rows: [] };
    }
    if (!filters.subjectId) {
      testFilter.subjectId = { $in: [...scope.allSubjectIds].map((id) => new mongoose.Types.ObjectId(id)) };
    }
  }

  const closedTests = await Test.find(testFilter)
    .select('_id title kind subjectId batchIds date opensAt closesAt maxMarks items')
    .sort({ opensAt: -1 })
    .lean();
  if (!closedTests.length) return { rows: [] };

  const [attempts, subjects, batches] = await Promise.all([
    Attempt.find({
      testId: { $in: closedTests.map((t) => t._id) },
      status: { $in: ['submitted', 'auto_submitted', 'absent'] },
    })
      .select('testId studentId status gradingStatus score notScored')
      .lean(),
    Subject.find({ _id: { $in: [...new Set(closedTests.map((t) => String(t.subjectId)))] } })
      .select('_id name')
      .lean(),
    Batch.find({ _id: { $in: [...new Set(closedTests.flatMap((t) => (t.batchIds || []).map(String)))] } })
      .select('_id name')
      .lean(),
  ]);

  const sIds = [...new Set(attempts.map((a) => String(a.studentId)))];
  const students = sIds.length
    ? await User.find({ _id: { $in: sIds } }).select('_id name studentProfile.admissionNo').lean()
    : [];

  const testMap = new Map(closedTests.map((t) => [String(t._id), t]));
  const subMap = new Map(subjects.map((s) => [String(s._id), s.name]));
  const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const stuMap = new Map(students.map((s) => [String(s._id), s]));

  const rows = attempts.map((a) => {
    const t = testMap.get(String(a.testId));
    const stu = stuMap.get(String(a.studentId));
    const maxMarks = getEffectiveMaxMarks(t);
    const workDate = t.date || (t.opensAt ? toISTDateString(t.opensAt) : '');
    const isPending = a.gradingStatus === 'pending';
    const pct =
      !isPending && a.status !== 'absent' && !a.notScored && a.score != null && maxMarks > 0
        ? Math.round((toCents(a.score) / toCents(maxMarks)) * 1000) / 10
        : null;
    return {
      testTitle: t.title,
      kind: t.kind,
      date: workDate,
      subjectName: subMap.get(String(t.subjectId)) || 'Subject',
      batchName: bMap.get(String(t.batchIds?.[0])) || '',
      admissionNo: stu?.studentProfile?.admissionNo || '',
      studentName: stu?.name || 'Student',
      status: isPending ? 'marking_pending' : a.notScored ? 'not_scored' : a.status,
      score: !isPending && a.status !== 'absent' && !a.notScored ? a.score : null,
      maxMarks,
      percentage: pct,
    };
  });

  return { rows };
}

export function performanceReportToCsv(report) {
  const headers = ['Test / Exam', 'Type', 'Date', 'Subject', 'Batch', 'Admission No', 'Student', 'Status', 'Score', 'Max Marks', 'Percentage'];
  const rows = report.rows.map((r) => [
    r.testTitle, r.kind, r.date, r.subjectName, r.batchName, r.admissionNo, r.studentName,
    r.status, r.score ?? '', r.maxMarks, r.percentage !== null ? `${r.percentage}%` : '',
  ]);
  return UTF8_BOM + buildCsvDocument(headers, rows);
}
