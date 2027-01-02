import mongoose from 'mongoose';
import { Attempt } from '../models/Attempt.js';
import { Batch } from '../models/Batch.js';
import { Lecture } from '../models/Lecture.js';
import { Question } from '../models/Question.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { Test } from '../models/Test.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { getDoubtResponseTimes } from './doubts.service.js';

const LOG_WINDOW_MS = 48 * 60 * 60 * 1000;

function defaultRangeIST() {
  const today = getTodayIST();
  return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
}

function diffDaysInclusive(fromDate, toDate) {
  const a = new Date(`${fromDate}T00:00:00Z`).getTime();
  const b = new Date(`${toDate}T00:00:00Z`).getTime();
  return Math.floor((b - a) / 86_400_000) + 1;
}

function dateOnApprovedLeave(dateStr, leaves) {
  return leaves.some((lv) => lv.fromDate <= dateStr && dateStr <= lv.toDate);
}

/**
 * Computes live teacher performance metrics strictly from existing collections.
 * - ZERO stored scores, ZERO overall score, ZERO ranking, ZERO salary link.
 * - Addition #7: a class enters the on-time denominator ONLY after `endAt + 48h` has passed,
 *   OR if it was already logged on time.
 * - Addition #8: if an ADMIN marked attendance or logged topics, exclude it from the
 *   teacher's on-time figures and count it separately (`adminMarkedCount` / `adminLoggedCount`).
 * - Addition #9: reads first-marked `attendanceMarkedAt`/`attendanceMarkedBy` and
 *   `loggedAt`/`loggedBy` (never overwritten by subsequent edits).
 * - Addition #10: excludes classes falling on approved leave even if no substitute was assigned.
 */
async function computeMetricsForTeachers({ teachers, fromDate, toDate, now }) {
  if (!teachers.length) return [];
  const tIds = teachers.map((t) => t._id);
  const tIdStrs = new Set(tIds.map(String));

  // Bulk load lectures, approved leaves, active batches, and admin IDs in parallel (NO N+1!)
  const [lectures, approvedLeaves, activeBatches, admins] = await Promise.all([
    Lecture.find({
      kind: { $ne: 'video' },
      date: { $gte: fromDate, $lte: toDate },
      $or: [{ teacherId: { $in: tIds } }, { substituteTeacherId: { $in: tIds } }],
    })
      .select(
        '_id batchId subjectId teacherId substituteTeacherId date startAt endAt status coverageLogged loggedBy loggedAt attendanceMarked attendanceMarkedBy attendanceMarkedAt'
      )
      .lean(),
    TeacherLeave.find({
      teacherId: { $in: tIds },
      status: 'approved',
      fromDate: { $lte: toDate },
      toDate: { $gte: fromDate },
    })
      .select('teacherId fromDate toDate')
      .lean(),
    Batch.find({ status: 'active', 'teaching.teacherId': { $in: tIds } })
      .select('_id teaching')
      .lean(),
    User.find({ role: 'admin' }).select('_id').lean(),
  ]);

  const adminIdSet = new Set(admins.map((a) => String(a._id)));

  // Group approved leaves by teacher
  const leavesByTeacher = new Map();
  for (const lv of approvedLeaves) {
    const tid = String(lv.teacherId);
    if (!leavesByTeacher.has(tid)) leavesByTeacher.set(tid, []);
    leavesByTeacher.get(tid).push(lv);
  }

  // Group active taught (batchId::subjectId) pairs per teacher for marking-pending lookup
  const taughtPairsByTeacher = new Map();
  const activeBatchIds = new Set();
  for (const b of activeBatches) {
    for (const pair of b.teaching || []) {
      const tid = String(pair.teacherId);
      if (!tIdStrs.has(tid)) continue;
      if (!taughtPairsByTeacher.has(tid)) taughtPairsByTeacher.set(tid, new Set());
      taughtPairsByTeacher.get(tid).add(`${String(b._id)}::${String(pair.subjectId)}`);
      activeBatchIds.add(String(b._id));
    }
  }

  // Closed descriptive tests in active batches for live markingPending counts
  const pendingByBatchSubject = new Map();
  const hasDescTestByBatchSubject = new Set();
  if (activeBatchIds.size > 0) {
    const bObjIds = [...activeBatchIds].map((id) => new mongoose.Types.ObjectId(id));
    const closedTests = await Test.find({
      kind: { $ne: 'offline' },
      published: true,
      batchIds: { $in: bObjIds },
      closesAt: { $lte: now },
    })
      .select('_id batchIds subjectId items.questionId')
      .lean();

    const allQIds = [...new Set(closedTests.flatMap((t) => (t.items || []).map((i) => String(i.questionId))))];
    const descQs = allQIds.length
      ? await Question.find({ _id: { $in: allQIds }, type: 'descriptive' }).select('_id').lean()
      : [];
    const descQSet = new Set(descQs.map((q) => String(q._id)));

    const descTests = closedTests.filter((t) => (t.items || []).some((i) => descQSet.has(String(i.questionId))));
    for (const dt of descTests) {
      for (const bid of dt.batchIds || []) {
        hasDescTestByBatchSubject.add(`${String(bid)}::${String(dt.subjectId)}`);
      }
    }

    if (descTests.length > 0) {
      const dtMap = new Map(descTests.map((t) => [String(t._id), String(t.subjectId)]));
      const pendingAttempts = await Attempt.find({
        testId: { $in: descTests.map((t) => t._id) },
        status: { $in: ['submitted', 'auto_submitted'] },
        gradingStatus: 'pending',
      })
        .select('testId batchId')
        .lean();

      for (const att of pendingAttempts) {
        const subjId = dtMap.get(String(att.testId));
        if (!subjId) continue;
        const key = `${String(att.batchId)}::${subjId}`;
        pendingByBatchSubject.set(key, (pendingByBatchSubject.get(key) || 0) + 1);
      }
    }
  }

  // Reuse existing doubt response time calculation (FE7) as admin scope
  const doubtStats = await getDoubtResponseTimes({
    actor: { _id: teachers[0]._id, role: 'admin' },
    query: { fromDate, toDate },
  });
  const doubtByTeacher = new Map(
    (doubtStats?.byTeacher || []).map((r) => [String(r.id), r])
  );

  // Build per-teacher metrics (strictly chronological/name order — NO ranking!)
  return teachers.map((teacher) => {
    const tid = String(teacher._id);
    const leaves = leavesByTeacher.get(tid) || [];

    // Compute overlapping approved leave day count inside [fromDate, toDate]
    const leaveDaysSet = new Set();
    for (const lv of leaves) {
      const start = lv.fromDate > fromDate ? lv.fromDate : fromDate;
      const end = lv.toDate < toDate ? lv.toDate : toDate;
      let cur = new Date(`${start}T00:00:00Z`);
      const endD = new Date(`${end}T00:00:00Z`);
      while (cur <= endD) {
        leaveDaysSet.add(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    let classesHeld = 0;
    let coveredBySubstituteCount = 0;
    let substituteDutyCount = 0;
    let onLeaveExcludedCount = 0;
    let cancelledCount = 0;

    let attEligible = 0;
    let attOnTime = 0;
    let attLate = 0;
    let attUnmarked = 0;
    let attInWindow = 0;
    let attAdminMarked = 0;

    let topEligible = 0;
    let topOnTime = 0;
    let topLate = 0;
    let topUnlogged = 0;
    let topInWindow = 0;
    let topAdminLogged = 0;

    for (const lec of lectures) {
      const origTid = String(lec.teacherId);
      const subTid = lec.substituteTeacherId ? String(lec.substituteTeacherId) : null;
      const isOrig = origTid === tid;
      const isSub = subTid === tid;
      const isActual = subTid ? isSub : isOrig;

      if (isOrig && subTid && subTid !== tid) {
        coveredBySubstituteCount += 1;
        continue;
      }

      if (!isActual) continue;

      if (lec.status === 'cancelled') {
        cancelledCount += 1;
        continue;
      }

      // Addition #10: exclude classes falling on the teacher's approved leave even if no substitute was assigned!
      if (!isSub && dateOnApprovedLeave(lec.date, leaves)) {
        onLeaveExcludedCount += 1;
        continue;
      }

      const startAt = new Date(lec.startAt);
      const endAt = new Date(lec.endAt);
      if (startAt > now) continue; // Future / not yet started

      classesHeld += 1;
      if (isSub) substituteDutyCount += 1;

      const deadlineMs = endAt.getTime() + LOG_WINDOW_MS;
      const windowPassed = now.getTime() >= deadlineMs;

      // --- Attendance logged on time (Additions #7, #8, #9) ---
      if (lec.attendanceMarked) {
        const markerId = lec.attendanceMarkedBy ? String(lec.attendanceMarkedBy) : null;
        if (markerId && adminIdSet.has(markerId)) {
          attAdminMarked += 1; // Excluded from teacher on-time denominator!
        } else {
          const markedMs = lec.attendanceMarkedAt ? new Date(lec.attendanceMarkedAt).getTime() : null;
          if (markedMs !== null && markedMs <= deadlineMs) {
            attEligible += 1;
            attOnTime += 1;
          } else if (windowPassed) {
            attEligible += 1;
            attLate += 1;
          } else {
            attInWindow += 1;
          }
        }
      } else if (windowPassed) {
        attEligible += 1;
        attUnmarked += 1;
      } else {
        attInWindow += 1;
      }

      // --- Topics logged on time (Additions #7, #8, #9) ---
      if (lec.coverageLogged) {
        const loggerId = lec.loggedBy ? String(lec.loggedBy) : null;
        if (loggerId && adminIdSet.has(loggerId)) {
          topAdminLogged += 1; // Excluded from teacher on-time denominator!
        } else {
          const loggedMs = lec.loggedAt ? new Date(lec.loggedAt).getTime() : null;
          if (loggedMs !== null && loggedMs <= deadlineMs) {
            topEligible += 1;
            topOnTime += 1;
          } else if (windowPassed) {
            topEligible += 1;
            topLate += 1;
          } else {
            topInWindow += 1;
          }
        }
      } else if (windowPassed) {
        topEligible += 1;
        topUnlogged += 1;
      } else {
        topInWindow += 1;
      }
    }

    // Live marking pending across currently taught active (batch, subject) pairs
    const myPairs = taughtPairsByTeacher.get(tid) || new Set();
    let hasDescriptiveTests = false;
    let markingPendingCount = 0;
    for (const pairKey of myPairs) {
      if (hasDescTestByBatchSubject.has(pairKey)) hasDescriptiveTests = true;
      markingPendingCount += pendingByBatchSubject.get(pairKey) || 0;
    }

    const dStat = doubtByTeacher.get(tid);

    return {
      teacherId: tid,
      teacherName: teacher.name,
      teacherStatus: teacher.status,
      range: { fromDate, toDate },
      classes: {
        held: classesHeld > 0 ? classesHeld : null,
        heldCount: classesHeld,
        substituteDutyCount,
        coveredBySubstituteCount,
        onLeaveExcludedCount,
        approvedLeaveDays: leaveDaysSet.size,
        cancelledCount,
      },
      attendance: {
        eligibleCount: attEligible,
        onTimeCount: attOnTime,
        lateCount: attLate,
        unmarkedCount: attUnmarked,
        inWindowPendingCount: attInWindow,
        adminMarkedCount: attAdminMarked,
        onTimePercent: attEligible > 0 ? Math.round((attOnTime / attEligible) * 100) : null,
      },
      topics: {
        eligibleCount: topEligible,
        onTimeCount: topOnTime,
        lateCount: topLate,
        unloggedCount: topUnlogged,
        inWindowPendingCount: topInWindow,
        adminLoggedCount: topAdminLogged,
        onTimePercent: topEligible > 0 ? Math.round((topOnTime / topEligible) * 100) : null,
      },
      doubts: {
        repliedCount: dStat?.repliedCount || 0,
        medianMinutes: dStat?.medianMinutes ?? null,
        medianDisplay: dStat?.medianDisplay || 'No data',
        unansweredCount: dStat?.unansweredCount || 0,
        unanswered48hCount: dStat?.unanswered48hCount || 0,
      },
      marking: {
        hasDescriptiveTests,
        pendingCount: hasDescriptiveTests ? markingPendingCount : null,
      },
    };
  });
}

function validateRange({ fromDate, toDate }) {
  const def = defaultRangeIST();
  const f = fromDate || def.fromDate;
  const t = toDate || def.toDate;
  if (f > t) {
    throw new AppError('fromDate cannot be after toDate.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
    });
  }
  if (diffDaysInclusive(f, t) > 366) {
    throw new AppError('Date range cannot exceed 366 days.', {
      statusCode: 400,
      code: 'DATE_RANGE_TOO_LARGE',
    });
  }
  return { fromDate: f, toDate: t };
}

export async function listTeachersPerformance({ actor, query = {} }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only administrators can view all teachers performance.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const { fromDate, toDate } = validateRange(query);
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = { role: 'teacher' };
  if (query.status) filter.status = query.status;

  // Alphabetical order by name ONLY — never ranked by performance!
  const [teachers, total] = await Promise.all([
    User.find(filter).select('_id name status').sort({ name: 1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  const items = await computeMetricsForTeachers({
    teachers,
    fromDate,
    toDate,
    now: getNow(),
  });

  return {
    range: { fromDate, toDate },
    teachers: items,
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getTeacherPerformance({ actor, teacherId, query = {} }) {
  if (actor.role === 'teacher') {
    if (String(actor._id) !== String(teacherId)) {
      throw new AppError('Teachers can only view their own performance.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const teacher = await User.findOne({ _id: teacherId, role: 'teacher' })
    .select('_id name status')
    .lean();
  if (!teacher) {
    throw new AppError('Teacher not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const { fromDate, toDate } = validateRange(query);
  const [metrics] = await computeMetricsForTeachers({
    teachers: [teacher],
    fromDate,
    toDate,
    now: getNow(),
  });
  return metrics;
}
