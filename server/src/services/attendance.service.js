import mongoose from 'mongoose';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Counter } from '../models/Counter.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { getInstituteSettings } from './settings.service.js';
import { computeCaughtUpLectureIds } from './recordings.service.js';

const HOURS_48_MS = 48 * 60 * 60 * 1000;

/**
 * Helper: true when a lecture has either syllabus coverage OR attendance marked.
 * Such classes are locked against reschedule, substitute change, report-cancelled,
 * holiday cancellation, and batch date shrinking.
 */
export function isLectureLockedByLogs(lecture) {
  return Boolean(lecture?.coverageLogged || lecture?.attendanceMarked);
}

function enrollmentActiveOnDate(enrollment, classDate) {
  // Half-open interval [from, to): on transfer/withdrawal day D, student belongs to new batch only.
  if (!enrollment?.from || enrollment.from > classDate) return false;
  if (enrollment.to && classDate >= enrollment.to) return false;
  return true;
}

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true; // Empty array means ALL subjects in the batch's course.
  return sids.some((id) => String(id) === String(subjectId));
}

function checkAttendanceEditPermission({ actor, lecture, now = getNow() }) {
  const isAdmin = actor.role === 'admin';
  const actualTeacherId = String(lecture.substituteTeacherId || lecture.teacherId);
  const isActualTeacher =
    actor.role === 'teacher' && String(actor._id) === actualTeacherId;

  if (!isAdmin && !isActualTeacher) {
    throw new AppError(
      'Only the assigned teacher (or substitute when assigned) or an admin can mark attendance.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }

  const windowClosesAt = new Date(new Date(lecture.endAt).getTime() + HOURS_48_MS);
  const windowExpired = now > windowClosesAt;
  const started = now >= new Date(lecture.startAt);
  const isCancelled = lecture.status === 'cancelled';

  const canEdit = !isCancelled && started && (isAdmin || !windowExpired);
  return { isAdmin, isActualTeacher, windowClosesAt, windowExpired, started, isCancelled, canEdit };
}

/**
 * Computes the student roster for a lecture:
 *  - Union of enrollments active in the batch & taking the subject on `lecture.date` (`[from, to)`)
 *  - PLUS any student who already has a saved `attendance` row for this lecture
 *    (so existing attendance rows are NEVER deleted or hidden by later transfer/withdrawal/subject change!).
 */
async function buildHistoricalRoster({ lecture, session = null }) {
  const enrQ = Enrollment.find({
    batchId: lecture.batchId,
    from: { $lte: lecture.date },
  })
    .select('studentId from to subjectIds status')
    .lean();
  if (session) enrQ.session(session);
  const enrollments = await enrQ;

  const attQ = Attendance.find({ lectureId: lecture._id }).lean();
  if (session) attQ.session(session);
  const existingRows = await attQ;
  const existingByStudent = new Map(existingRows.map((r) => [String(r.studentId), r]));

  const eligibleIds = new Set();
  const enrolledOnDateIds = new Set();
  for (const enr of enrollments) {
    if (enrollmentActiveOnDate(enr, lecture.date) && enrollmentTakesSubject(enr, lecture.subjectId)) {
      const sid = String(enr.studentId);
      eligibleIds.add(sid);
      enrolledOnDateIds.add(sid);
    }
  }
  // Keep every student who already has a saved attendance row for this lecture!
  for (const row of existingRows) {
    eligibleIds.add(String(row.studentId));
  }

  const allIds = [...eligibleIds];
  const userQ = allIds.length
    ? User.find({ _id: { $in: allIds } })
        .select('name username status studentProfile.admissionNo studentProfile.parentIds notificationPrefs')
        .sort({ name: 1 })
        .lean()
    : null;
  if (userQ && session) userQ.session(session);
  const users = userQ ? await userQ : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const roster = allIds
    .map((sid) => {
      const u = userMap.get(sid);
      const saved = existingByStudent.get(sid);
      const isConfirmed = Boolean(saved && saved.confirmed !== false);
      const isSuggestion = Boolean(saved && saved.confirmed === false && saved.source === 'live');
      return {
        studentId: sid,
        name: u?.name || 'Student',
        username: u?.username || '',
        admissionNo: u?.studentProfile?.admissionNo || '',
        accountStatus: u?.status || 'active',
        // null when unconfirmed live suggestion or backdated new student!
        savedStatus: isConfirmed ? saved.status : null,
        suggestedStatus: isSuggestion ? saved.status : null,
        suggestionSource: isSuggestion ? 'live' : null,
        joinedSec: saved?.joinedSec || 0,
        backdatedAdded: Boolean(lecture.attendanceMarked && !isConfirmed && !isSuggestion && enrolledOnDateIds.has(sid)),
        retainedHistory: Boolean(isConfirmed && !enrolledOnDateIds.has(sid)),
        editedAt: isConfirmed ? saved?.editedAt || null : null,
        _user: u,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return { roster, existingByStudent, userMap };
}

async function notifyStudentAndParentsInApp({ student, type, title, body, dedupeKey }) {
  if (!student) return;
  const recipients = [{ user: student, link: '/student/attendance' }];
  const parentIds = (student.studentProfile?.parentIds || []).map(String);
  if (parentIds.length > 0) {
    const parents = await User.find({
      _id: { $in: parentIds },
      role: 'parent',
      status: 'active',
    })
      .select('_id name email notificationPrefs')
      .lean();
    for (const p of parents) {
      recipients.push({ user: p, link: '/parent/attendance' });
    }
  }
  for (const r of recipients) {
    try {
      await notifyUserWithPrefs({
        user: r.user,
        type,
        title,
        body,
        link: r.link,
        dedupeKey: dedupeKey ? `${dedupeKey}:u:${r.user._id}` : undefined,
        emailCategory: 'attendance',
      });
    } catch {
      // Never break attendance save for notification error.
    }
  }
}

/**
 * Computes marked non-cancelled attendance percentage for (studentId, subjectId, academicYear)
 * and updates permanent `counters` alert state (NO `expiresAt`!).
 * Works identically even when the user has `notificationPrefs.inApp === false`.
 */
export async function recalculateLowAttendanceForPair({
  studentId,
  subjectId,
  academicYear,
  settings = null,
}) {
  const cfg = settings || (await getInstituteSettings());
  const threshold = cfg.lowAttendancePercent ?? 75;
  const minClasses = cfg.lowAttendanceMinClasses ?? 5;

  const yearBatchIds = await Batch.find({ academicYear }).distinct('_id');
  const activeLecIds = yearBatchIds.length
    ? await Lecture.find({
        batchId: { $in: yearBatchIds },
        subjectId: new mongoose.Types.ObjectId(subjectId),
        status: { $ne: 'cancelled' },
      }).distinct('_id')
    : [];

  const rows = activeLecIds.length
    ? await Attendance.find({
        studentId: new mongoose.Types.ObjectId(studentId),
        lectureId: { $in: activeLecIds },
        confirmed: true,
      })
        .select('status')
        .lean()
    : [];

  const total = rows.length;
  const present = rows.filter((r) => r.status === 'present').length;
  const percentage = total > 0 ? Math.round((present / total) * 1000) / 10 : null;

  // Permanent alert state stored in `counters` with NO expiresAt (never TTL-deleted!).
  const stateKey = `low_att_state:${studentId}:${subjectId}:${academicYear}`;
  const existingState = await Counter.findOne({ key: stateKey }).select('value').lean();
  const isCurrentlyAlerted = existingState?.value === 1;

  if (total >= minClasses && percentage !== null && percentage < threshold) {
    if (!isCurrentlyAlerted) {
      await Counter.findOneAndUpdate(
        { key: stateKey },
        { $set: { value: 1 } }, // Intentionally NO expiresAt!
        { upsert: true, returnDocument: 'after' }
      );
      const [student, subject] = await Promise.all([
        User.findById(studentId)
          .select('_id name notificationPrefs studentProfile.parentIds')
          .lean(),
        Subject.findById(subjectId).select('name').lean(),
      ]);
      await notifyStudentAndParentsInApp({
        student,
        type: 'low_attendance',
        title: `Low attendance alert: ${subject?.name || 'Subject'}`,
        body: `Attendance dropped to ${percentage}% (${present}/${total} classes), below the ${threshold}% threshold.`,
        // Include timestamp bucket only? No — counter gate guarantees one alert per dip below threshold!
      });
      return { total, present, percentage, alertAction: 'alerted' };
    }
    return { total, present, percentage, alertAction: 'already_alerted' };
  }

  // Recovery (or dropped below minClasses after cancellation) resets alert state to 0!
  if (isCurrentlyAlerted) {
    await Counter.updateOne({ key: stateKey }, { $set: { value: 0 } });
    return { total, present, percentage, alertAction: 'recovered' };
  }

  return { total, present, percentage, alertAction: 'none' };
}

/**
 * Recalculates low-attendance state for every student with saved rows on a cancelled/restored lecture.
 */
export async function recalculateLowAttendanceForLecture({ lectureId }) {
  const lecture = await Lecture.findById(lectureId)
    .select('_id batchId subjectId attendanceMarked')
    .lean();
  if (!lecture || !lecture.attendanceMarked) return;
  const batch = await Batch.findById(lecture.batchId).select('academicYear').lean();
  if (!batch) return;
  const studentIds = await Attendance.find({ lectureId: lecture._id }).distinct('studentId');
  const settings = await getInstituteSettings();
  for (const sid of studentIds) {
    await recalculateLowAttendanceForPair({
      studentId: sid,
      subjectId: lecture.subjectId,
      academicYear: batch.academicYear,
      settings,
    });
  }
}

export async function getLectureAttendanceView({ actor, lectureId }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.kind === 'video') {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const perm = checkAttendanceEditPermission({ actor, lecture });
  const { roster } = await buildHistoricalRoster({ lecture });
  const [batch, subject] = await Promise.all([
    Batch.findById(lecture.batchId).select('name academicYear').lean(),
    Subject.findById(lecture.subjectId).select('name').lean(),
  ]);

  return {
    lecture: {
      id: String(lecture._id),
      batchId: String(lecture.batchId),
      batchName: batch?.name || '',
      academicYear: batch?.academicYear || '',
      subjectId: String(lecture.subjectId),
      subjectName: subject?.name || '',
      date: lecture.date,
      startMin: lecture.startMin,
      endMin: lecture.endMin,
      status: lecture.status,
      attendanceMarked: Boolean(lecture.attendanceMarked),
      attendanceRevision: lecture.attendanceRevision ?? 0,
      attendanceMarkedAt: lecture.attendanceMarkedAt || null,
      liveSuggestionsIncomplete: Boolean(lecture.liveSuggestionsIncomplete),
      liveDurationSec: lecture.durationSec || 0,
    },
    canEdit: perm.canEdit,
    windowClosesAt: perm.windowClosesAt,
    windowExpired: perm.windowExpired,
    started: perm.started,
    students: roster.map(({ _user, ...rest }) => rest),
  };
}

export async function saveLectureAttendance({ actor, lectureId, data }) {
  const now = getNow();
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.kind === 'video') {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const perm = checkAttendanceEditPermission({ actor, lecture, now });
  if (perm.isCancelled) {
    throw new AppError('Cannot mark attendance on a cancelled class.', {
      statusCode: 400,
      code: 'LECTURE_CANCELLED',
    });
  }
  if (!perm.started) {
    throw new AppError('Attendance can only be marked after the class start time.', {
      statusCode: 400,
      code: 'CLASS_NOT_STARTED',
    });
  }
  if (!perm.isAdmin && perm.windowExpired) {
    throw new AppError(
      'The 48-hour teacher attendance edit window has closed. Contact an admin to make changes.',
      { statusCode: 403, code: 'ATTENDANCE_WINDOW_EXPIRED' }
    );
  }

  const batch = await Batch.findById(lecture.batchId).select('academicYear name').lean();
  const subject = await Subject.findById(lecture.subjectId).select('name').lean();

  const seenReq = new Set();
  for (const rec of data.records) {
    if (seenReq.has(rec.studentId)) {
      throw new AppError('Duplicate student in attendance list.', {
        statusCode: 400,
        code: 'DUPLICATE_STUDENT',
      });
    }
    seenReq.add(rec.studentId);
  }

  const session = await mongoose.startSession();
  let nextRevision = 0;
  let changes = [];
  let userMap = new Map();

  try {
    await session.withTransaction(async () => {
      // Optimistic concurrency guard: two simultaneous editors get 409!
      const bumped = await Lecture.findOneAndUpdate(
        {
          _id: lecture._id,
          status: { $ne: 'cancelled' },
          attendanceRevision: data.expectedRevision,
        },
        {
          $set: {
            attendanceMarked: true,
            // Preserve first-marked timestamp & marker on later edits so on-time entries never turn late (FE4 Addition #9).
            ...(lecture.attendanceMarked && lecture.attendanceMarkedAt
              ? {
                  attendanceEditedBy: actor._id,
                  attendanceEditedAt: now,
                }
              : {
                  attendanceMarkedBy: actor._id,
                  attendanceMarkedAt: now,
                }),
          },
          $inc: { attendanceRevision: 1 },
        },
        { returnDocument: 'after', session }
      ).lean();

      if (!bumped) {
        throw new AppError(
          'Attendance was updated by someone else. Refresh the page and review the latest saved list before saving again.',
          { statusCode: 409, code: 'REVISION_CONFLICT' }
        );
      }
      nextRevision = bumped.attendanceRevision;

      const built = await buildHistoricalRoster({ lecture: bumped, session });
      userMap = built.userMap;
      const rosterIds = new Set(built.roster.map((r) => r.studentId));

      for (const rec of data.records) {
        if (!rosterIds.has(rec.studentId)) {
          throw new AppError(
            'One or more students do not belong to this class roster at the time of the lecture.',
            { statusCode: 400, code: 'INVALID_ROSTER_STUDENT' }
          );
        }
      }
      for (const sid of rosterIds) {
        if (!seenReq.has(sid)) {
          throw new AppError(
            'Save the complete attendance list for all students in the class (including any newly added students).',
            { statusCode: 400, code: 'INCOMPLETE_ATTENDANCE_LIST' }
          );
        }
      }

      const ops = [];
      const diffBefore = {};
      const diffAfter = {};

      for (const rec of data.records) {
        const prev = built.existingByStudent.get(rec.studentId);
        const prevConfirmed = Boolean(prev && prev.confirmed !== false);
        const prevStatus = prevConfirmed ? prev.status : null;
        const statusChanged = prevStatus !== rec.status;
        if (statusChanged) {
          changes.push({ studentId: rec.studentId, prevStatus, nextStatus: rec.status });
          diffBefore[rec.studentId] = prevStatus || 'unmarked';
          diffAfter[rec.studentId] = rec.status;
        }

        const sourceValue =
          prev && prev.source === 'live' && prev.confirmed === false && prev.status === rec.status
            ? 'live'
            : 'manual';

        ops.push({
          updateOne: {
            filter: {
              lectureId: lecture._id,
              studentId: new mongoose.Types.ObjectId(rec.studentId),
            },
            update: {
              $set: {
                batchId: lecture.batchId,
                subjectId: lecture.subjectId,
                date: lecture.date,
                status: rec.status,
                source: sourceValue,
                confirmed: true,
                ...(prevConfirmed
                  ? statusChanged
                    ? { editedBy: actor._id, editedAt: now }
                    : {}
                  : { markedBy: actor._id }),
              },
              $setOnInsert: { joinedSec: 0 },
            },
            upsert: true,
          },
        });
      }

      if (ops.length > 0) {
        await Attendance.bulkWrite(ops, { session });
      }

      await recordActivity({
        actorId: actor._id,
        action: lecture.attendanceMarked ? 'attendance.edit' : 'attendance.mark',
        entity: 'lectures',
        entityId: lecture._id,
        before: Object.keys(diffBefore).length ? diffBefore : undefined,
        after: {
          revision: nextRevision,
          totalStudents: data.records.length,
          presentCount: data.records.filter((r) => r.status === 'present').length,
          absentCount: data.records.filter((r) => r.status === 'absent').length,
          ...(Object.keys(diffAfter).length ? { changes: diffAfter } : {}),
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  // Send absent & correction notices (dedupeKey includes attendanceRevision!)
  // Absent -> Present -> Absent sends the right notice each time; unchanged sends nothing!
  const settings = await getInstituteSettings();
  const label = `${subject?.name || 'Class'} (${batch?.name || 'Batch'}) on ${lecture.date}`;
  for (const ch of changes) {
    const student = userMap.get(ch.studentId);
    if (ch.prevStatus !== 'absent' && ch.nextStatus === 'absent') {
      await notifyStudentAndParentsInApp({
        student,
        type: 'attendance_absent',
        title: `Absent: ${subject?.name || 'Class'}`,
        body: `${student?.name || 'Student'} was marked absent for ${label}.`,
        dedupeKey: `att_absent:${lecture._id}:${ch.studentId}:r${nextRevision}`,
      });
    } else if (ch.prevStatus === 'absent' && ch.nextStatus === 'present') {
      await notifyStudentAndParentsInApp({
        student,
        type: 'attendance_corrected',
        title: `Attendance corrected: ${subject?.name || 'Class'}`,
        body: `${student?.name || 'Student'} was corrected to present for ${label}.`,
        dedupeKey: `att_corr:${lecture._id}:${ch.studentId}:r${nextRevision}`,
      });
    }
  }

  // Recalculate low-attendance alert state (permanent counter!) for all changed students.
  if (batch?.academicYear) {
    for (const ch of changes) {
      await recalculateLowAttendanceForPair({
        studentId: ch.studentId,
        subjectId: lecture.subjectId,
        academicYear: batch.academicYear,
        settings,
      });
    }
  }

  return getLectureAttendanceView({ actor, lectureId });
}

/**
 * Dynamic attendance percentages per subject and overall across transfers in the same academic year.
 * Only marked, non-cancelled classes count; unmarked is never absent; 0 classes -> `percentage: null`.
 */
export async function getAttendanceReport({ actor, query = {} }) {
  const settings = await getInstituteSettings();
  const threshold = settings.lowAttendancePercent ?? 75;
  const minClasses = settings.lowAttendanceMinClasses ?? 5;

  let allowedStudentIds = null;
  if (actor.role === 'student') {
    allowedStudentIds = [actor._id];
  } else if (actor.role === 'parent') {
    const kids = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id }).distinct('_id');
    allowedStudentIds = kids;
  } else if (actor.role === 'teacher') {
    const myBatches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id }).distinct('_id');
    const enrStudents = myBatches.length
      ? await Enrollment.find({ batchId: { $in: myBatches }, status: 'active' }).distinct('studentId')
      : [];
    allowedStudentIds = enrStudents;
  }

  const attFilter = {};
  if (allowedStudentIds !== null) {
    if (query.studentId) {
      const allowedSet = new Set(allowedStudentIds.map(String));
      if (!allowedSet.has(String(query.studentId))) {
        throw new AppError('You do not have access to this student\'s attendance.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      attFilter.studentId = new mongoose.Types.ObjectId(query.studentId);
    } else {
      attFilter.studentId = { $in: allowedStudentIds };
    }
  } else if (query.studentId) {
    attFilter.studentId = new mongoose.Types.ObjectId(query.studentId);
  }

  if (query.subjectId) attFilter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.fromDate || query.toDate) {
    attFilter.date = {};
    if (query.fromDate) attFilter.date.$gte = query.fromDate;
    if (query.toDate) attFilter.date.$lte = query.toDate;
  }

  // Filter by batchId only when explicitly requested (by default combine across transfers in the year!).
  if (query.batchId) attFilter.batchId = new mongoose.Types.ObjectId(query.batchId);

  const rawRows = await Attendance.find({ ...attFilter, confirmed: true })
    .sort({ date: -1, createdAt: -1 })
    .lean();

  if (!rawRows.length) {
    return {
      threshold,
      minClasses,
      overall: { total: 0, present: 0, absent: 0, percentage: null, isLow: false },
      bySubject: [],
      lowAttendance: [],
      records: [],
    };
  }

  const lectureIds = [...new Set(rawRows.map((r) => String(r.lectureId)))];
  const batchIds = [...new Set(rawRows.map((r) => String(r.batchId)))];
  const subjectIds = [...new Set(rawRows.map((r) => String(r.subjectId)))];
  const studentIds = [...new Set(rawRows.map((r) => String(r.studentId)))];

  const [lectures, batches, subjects, students] = await Promise.all([
    Lecture.find({ _id: { $in: lectureIds } }).select('status date startMin endMin').lean(),
    Batch.find({ _id: { $in: batchIds } }).select('name academicYear').lean(),
    Subject.find({ _id: { $in: subjectIds } }).select('name').lean(),
    User.find({ _id: { $in: studentIds } }).select('name username status studentProfile.admissionNo').lean(),
  ]);

  const lecMap = new Map(lectures.map((l) => [String(l._id), l]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  // Keep ONLY non-cancelled lectures!
  const validRows = rawRows.filter((r) => {
    const lec = lecMap.get(String(r.lectureId));
    if (!lec || lec.status === 'cancelled') return false;
    if (query.academicYear) {
      const b = batchMap.get(String(r.batchId));
      if (b?.academicYear !== query.academicYear) return false;
    }
    return true;
  });

  // Aggregate per-subject (for single student / parent view) and per (student, subject, academicYear) (for low-attendance list!)
  let totalAll = 0;
  let presentAll = 0;
  const bySubjectMap = new Map();
  const byPairMap = new Map();

  for (const r of validRows) {
    totalAll += 1;
    if (r.status === 'present') presentAll += 1;

    const sid = String(r.subjectId);
    const b = batchMap.get(String(r.batchId));
    const yr = b?.academicYear || '';
    const subKey = `${sid}:${yr}`;
    if (!bySubjectMap.has(subKey)) {
      bySubjectMap.set(subKey, {
        subjectId: sid,
        subjectName: subjectMap.get(sid)?.name || 'Subject',
        academicYear: yr,
        total: 0,
        present: 0,
        absent: 0,
      });
    }
    const sm = bySubjectMap.get(subKey);
    sm.total += 1;
    if (r.status === 'present') sm.present += 1;
    else sm.absent += 1;

    const pairKey = `${r.studentId}:${sid}:${yr}`;
    if (!byPairMap.has(pairKey)) {
      const stu = studentMap.get(String(r.studentId));
      byPairMap.set(pairKey, {
        studentId: String(r.studentId),
        studentName: stu?.name || 'Student',
        admissionNo: stu?.studentProfile?.admissionNo || stu?.username || '',
        studentStatus: stu?.status || 'active',
        subjectId: sid,
        subjectName: subjectMap.get(sid)?.name || 'Subject',
        academicYear: yr,
        total: 0,
        present: 0,
        absent: 0,
      });
    }
    const pm = byPairMap.get(pairKey);
    pm.total += 1;
    if (r.status === 'present') pm.present += 1;
    else pm.absent += 1;
  }

  const bySubject = [...bySubjectMap.values()].map((s) => {
    const pct = s.total > 0 ? Math.round((s.present / s.total) * 1000) / 10 : null;
    return { ...s, percentage: pct, isLow: s.total >= minClasses && pct !== null && pct < threshold };
  });

  const lowAttendance = [...byPairMap.values()]
    .map((p) => {
      const pct = p.total > 0 ? Math.round((p.present / p.total) * 1000) / 10 : null;
      return { ...p, percentage: pct, isLow: p.total >= minClasses && pct !== null && pct < threshold };
    })
    .filter((p) => p.isLow)
    .sort((a, b) => (a.percentage ?? 0) - (b.percentage ?? 0));

  const overallPct = totalAll > 0 ? Math.round((presentAll / totalAll) * 1000) / 10 : null;

  return {
    threshold,
    minClasses,
    overall: {
      total: totalAll,
      present: presentAll,
      absent: totalAll - presentAll,
      percentage: overallPct,
      isLow: totalAll >= minClasses && overallPct !== null && overallPct < threshold,
    },
    bySubject,
    lowAttendance,
    records: validRows.slice(0, 100).map((r) => ({
      id: String(r._id),
      lectureId: String(r.lectureId),
      studentId: String(r.studentId),
      studentName: studentMap.get(String(r.studentId))?.name || '',
      batchId: String(r.batchId),
      batchName: batchMap.get(String(r.batchId))?.name || '',
      subjectId: String(r.subjectId),
      subjectName: subjectMap.get(String(r.subjectId))?.name || '',
      date: r.date,
      status: r.status,
      editedAt: r.editedAt || null,
    })),
  };
}

/**
 * Dynamic missed-topics calculator per student:
 *  - Includes ONLY subjects the student takes (enrollment.subjectIds empty = all in batch).
 *  - Topic attended in a non-cancelled lecture marking it `completed` -> NOT missed.
 *  - In `batch.previouslyCovered` -> listed separately in `previouslyCovered`.
 *  - Absent OR before student joined (`lecture.date < enrollment.from`) -> `missed` (with classDate & reason).
 *  - Unmarked class where student was enrolled (`[from, to)`) -> `unknown` (never missed!).
 */
export async function getMissedTopicsReport({ actor, query = {} }) {
  let targetStudentId = query.studentId;
  if (actor.role === 'student') {
    targetStudentId = String(actor._id);
  } else if (!targetStudentId) {
    throw new AppError('studentId is required.', { statusCode: 400, code: 'STUDENT_REQUIRED' });
  }

  if (actor.role === 'parent') {
    const linked = await User.exists({
      _id: targetStudentId,
      role: 'student',
      'studentProfile.parentIds': actor._id,
    });
    if (!linked) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  } else if (actor.role === 'teacher') {
    const myBatches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id }).distinct('_id');
    const ok = await Enrollment.exists({
      studentId: targetStudentId,
      batchId: { $in: myBatches },
      status: 'active',
    });
    if (!ok) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const enrFilter = { studentId: new mongoose.Types.ObjectId(targetStudentId) };
  if (query.batchId) enrFilter.batchId = new mongoose.Types.ObjectId(query.batchId);
  const enrollments = await Enrollment.find(enrFilter).lean();
  if (!enrollments.length) {
    return { studentId: String(targetStudentId), missed: [], unknown: [], previouslyCovered: [] };
  }

  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
  const batches = await Batch.find({ _id: { $in: batchIds } })
    .select('name academicYear teaching previouslyCovered')
    .lean();
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));

  const subjectIds = [
    ...new Set(batches.flatMap((b) => (b.teaching || []).map((t) => String(t.subjectId)))),
  ];
  const [subjects, lectures, attRows] = await Promise.all([
    subjectIds.length
      ? Subject.find({ _id: { $in: subjectIds } }).select('name units').lean()
      : [],
    Lecture.find({
      batchId: { $in: batchIds },
      kind: { $ne: 'video' },
      status: { $ne: 'cancelled' },
      coverageLogged: true,
      'topics.0': { $exists: true },
    })
      .select('batchId subjectId date topics recordingParts')
      .sort({ date: 1 })
      .lean(),
    Attendance.find({
      studentId: new mongoose.Types.ObjectId(targetStudentId),
      batchId: { $in: batchIds },
      confirmed: true,
    })
      .select('lectureId status')
      .lean(),
  ]);

  const caughtUpLecIds = await computeCaughtUpLectureIds(targetStudentId, lectures);
  const attByLec = new Map(attRows.map((a) => [String(a.lectureId), a.status]));
  const topicMeta = new Map();
  const subjectNameMap = new Map();
  for (const s of subjects) {
    subjectNameMap.set(String(s._id), s.name);
    for (const u of s.units || []) {
      for (const t of u.topics || []) {
        topicMeta.set(String(t._id), { topicName: t.name, unitTitle: u.title, subjectId: String(s._id) });
      }
    }
  }

  // First pass: collect topics the student attended AND that lecture marked `completed`.
  const attendedCompletedTopics = new Set();
  for (const lec of lectures) {
    if (attByLec.get(String(lec._id)) !== 'present') continue;
    for (const t of lec.topics || []) {
      if (t.status === 'completed') attendedCompletedTopics.add(String(t.topicId));
    }
  }

  const missed = [];
  const unknown = [];
  const previouslyCovered = [];
  const seenPrev = new Set();
  const seenMissed = new Set();
  const seenUnknown = new Set();

  for (const enr of enrollments) {
    const batch = batchMap.get(String(enr.batchId));
    if (!batch) continue;

    // Previously covered topics (ONLY subjects student takes!)
    const prevSet = new Set();
    for (const pc of batch.previouslyCovered || []) {
      if (!enrollmentTakesSubject(enr, pc.subjectId)) continue;
      const tid = String(pc.topicId);
      prevSet.add(tid);
      if (attendedCompletedTopics.has(tid)) continue;
      const pk = `${batch._id}:${tid}`;
      if (seenPrev.has(pk)) continue;
      seenPrev.add(pk);
      const tm = topicMeta.get(tid);
      previouslyCovered.push({
        batchId: String(batch._id),
        batchName: batch.name,
        subjectId: String(pc.subjectId),
        subjectName: subjectNameMap.get(String(pc.subjectId)) || '',
        topicId: tid,
        topicName: tm?.topicName || 'Topic',
        unitTitle: tm?.unitTitle || '',
        note: pc.note || '',
      });
    }

    const batchLectures = lectures.filter(
      (l) => String(l.batchId) === String(enr.batchId) && enrollmentTakesSubject(enr, l.subjectId)
    );

    for (const lec of batchLectures) {
      if (query.subjectId && String(lec.subjectId) !== String(query.subjectId)) continue;
      const attStatus = attByLec.get(String(lec._id)) || null;
      const joinedLater = lec.date < enr.from;
      const leftEarlier = Boolean(enr.to && lec.date >= enr.to);

      // Ignore classes held after the student left/transferred (unless they somehow have an attendance row).
      if (leftEarlier && !attStatus) continue;

      for (const t of lec.topics || []) {
        const tid = String(t.topicId);
        if (attendedCompletedTopics.has(tid)) continue;
        if (prevSet.has(tid)) continue;
        const tm = topicMeta.get(tid);

        const baseItem = {
          lectureId: String(lec._id),
          batchId: String(batch._id),
          batchName: batch.name,
          subjectId: String(lec.subjectId),
          subjectName: subjectNameMap.get(String(lec.subjectId)) || '',
          topicId: tid,
          topicName: tm?.topicName || 'Topic',
          unitTitle: tm?.unitTitle || '',
          classDate: lec.date,
          coverageStatus: t.status,
          hasRecording: Boolean((lec.recordingParts || []).length > 0),
          recordingPartsCount: (lec.recordingParts || []).length,
          caughtUp: caughtUpLecIds.has(String(lec._id)),
        };

        if (attStatus === 'absent') {
          const mk = `${tid}:absent:${lec.date}`;
          if (!seenMissed.has(mk)) {
            seenMissed.add(mk);
            missed.push({ ...baseItem, reason: 'absent' });
          }
        } else if (joinedLater && !attStatus) {
          const mk = `${tid}:joined_later:${lec.date}`;
          if (!seenMissed.has(mk)) {
            seenMissed.add(mk);
            missed.push({ ...baseItem, reason: 'joined_later' });
          }
        } else if (!attStatus && enrollmentActiveOnDate(enr, lec.date)) {
          // Unmarked class where student was enrolled -> UNKNOWN (never missed!).
          const uk = `${tid}:unknown:${lec.date}`;
          if (!seenUnknown.has(uk)) {
            seenUnknown.add(uk);
            unknown.push({ ...baseItem, reason: 'unmarked' });
          }
        }
      }
    }
  }

  return {
    studentId: String(targetStudentId),
    missed,
    unknown,
    previouslyCovered,
  };
}
