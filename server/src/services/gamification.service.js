import mongoose from 'mongoose';
import { Attendance } from '../models/Attendance.js';
import { Assignment } from '../models/Assignment.js';
import { Attempt } from '../models/Attempt.js';
import { Batch } from '../models/Batch.js';
import { Competition } from '../models/Competition.js';
import { Course } from '../models/Course.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Submission } from '../models/Submission.js';
import { Test } from '../models/Test.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import {
  BADGE_RULES,
  COMPETITION_MAX_DAYS,
  XP_RULES,
  getPublicGamificationRules,
} from '../config/gamification.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { getISTDayBoundsUTC, isValidDateString, toISTDateString } from '../utils/date.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import {
  assignCompetitionRanks,
  computeStudentStreaksPure,
} from './performance.service.js';
import {
  finalizeOverdueAttemptIfNeeded,
  getEffectiveMaxMarks,
  toCents,
} from './tests.service.js';

// ---------------- Pure Date & Interval Helpers (IST, DST-free) ----------------

const DAY_MS = 86_400_000;

export function parseDayNumberIST(dayStr) {
  const [y, m, d] = String(dayStr).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dayNumberToISTString(dayNum) {
  const dt = new Date(dayNum * DAY_MS);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysInclusiveIST(startDate, endDate) {
  return parseDayNumberIST(endDate) - parseDayNumberIST(startDate) + 1;
}

/**
 * Computes clamped, merged [lo, hi] inclusive day-number intervals for a student's
 * enrollment(s) `[from, to)` intersected with competition `[startDate, endDate]`.
 * Returns { intervals, enrolledDays }.
 */
export function computeMergedEnrollmentIntervals({ enrollments, startDate, endDate }) {
  const winStart = parseDayNumberIST(startDate);
  const winEnd = parseDayNumberIST(endDate);
  const raw = [];

  for (const enr of enrollments) {
    if (!enr?.from) continue;
    const fromNum = parseDayNumberIST(enr.from);
    const toNumExclusive = enr.to ? parseDayNumberIST(enr.to) : null;
    const lo = Math.max(winStart, fromNum);
    const hi = toNumExclusive !== null ? Math.min(winEnd, toNumExclusive - 1) : winEnd;
    if (lo <= hi) raw.push([lo, hi]);
  }

  if (raw.length === 0) return { intervals: [], enrolledDays: 0 };

  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = raw[i];
    if (curr[0] <= prev[1] + 1) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr);
    }
  }

  let enrolledDays = 0;
  for (const [lo, hi] of merged) {
    enrolledDays += hi - lo + 1;
  }
  return { intervals: merged, enrolledDays };
}

export function isDayInIntervals(dayStr, intervals) {
  if (!dayStr || !intervals?.length) return false;
  const num = parseDayNumberIST(dayStr);
  for (const [lo, hi] of intervals) {
    if (num >= lo && num <= hi) return true;
  }
  return false;
}

/** At least half of the inclusive competition days (exact integer math, no floats). */
export function isEligibleForCompetition(enrolledDays, totalCompetitionDays) {
  return totalCompetitionDays > 0 && enrolledDays * 2 >= totalCompetitionDays;
}

/** Average XP rounded to 2 decimal places via integer hundredths; null if 0 eligible students. */
export function computeAverageXp(totalXp, eligibleStudents) {
  if (!eligibleStudents || eligibleStudents <= 0) return null;
  return Math.round((Number(totalXp || 0) * 100) / eligibleStudents) / 100;
}

function getTestWorkDateIST(test) {
  if (test?.date && isValidDateString(test.date)) return test.date;
  if (test?.opensAt) return toISTDateString(test.opensAt);
  return '';
}

function getTestEffectiveMaxMarks(test) {
  if (!test) return 0;
  return test.kind === 'offline' ? Number(test.maxMarks || 0) : getEffectiveMaxMarks(test);
}

function isTestClosedForXp(test, now) {
  if (!test?.published) return false;
  if (test.kind === 'revision') return false;
  if (test.kind === 'offline') return true;
  return now >= new Date(test.closesAt);
}

/**
 * Pure XP calculation for a single test/quiz/DPP/offline attempt.
 * Strictly enforces Addition #1: ANY attempt with no answered question earns 0 XP
 * and unlocks NO badges, whether submitted manually or automatically.
 */
export function scoreAttemptForXpPure({ attempt, test, now }) {
  const zero = {
    xp: 0,
    baseXp: 0,
    bonusXp: 0,
    counted: false,
    scorePctHundredths: null,
    isSharp: false,
    isPerfect: false,
  };
  if (!attempt || !test || !isTestClosedForXp(test, now)) return zero;
  if (attempt.gradingStatus === 'pending') return zero;
  if (attempt.notScored || attempt.score == null) return zero;

  const maxMarks = getTestEffectiveMaxMarks(test);
  const maxCents = toCents(maxMarks);
  if (maxCents <= 0) return zero;

  if (test.kind === 'offline') {
    if (attempt.status === 'absent') return zero;
  } else {
    if (attempt.status !== 'submitted' && attempt.status !== 'auto_submitted') return zero;
    // Addition #1: manual OR auto submit with zero answered questions earns nothing & unlocks nothing!
    const hasAnswered =
      typeof attempt.hasAnswered === 'boolean'
        ? attempt.hasAnswered
        : (attempt.answers || []).some((a) => (a.selected || []).length > 0);
    if (!hasAnswered) return zero;
  }

  let baseXp = 0;
  if (test.kind === 'daily') baseXp = XP_RULES.dailyQuizComplete.xp;
  else if (test.kind === 'dpp') baseXp = XP_RULES.dppComplete.xp;
  else if (test.kind === 'test') baseXp = XP_RULES.onlineTestComplete.xp;
  else if (test.kind === 'offline') baseXp = XP_RULES.offlineExamAppeared.xp;
  else return zero;

  const scoreCents = Math.max(0, toCents(attempt.score));
  let bonusXp = 0;
  if (scoreCents * 100 >= XP_RULES.highScorerBonus.minPercent * maxCents) {
    bonusXp += XP_RULES.highScorerBonus.xp;
  }
  if (scoreCents * 100 >= XP_RULES.topPerformerBonus.minPercent * maxCents) {
    bonusXp += XP_RULES.topPerformerBonus.xp;
  }

  const isSharp = scoreCents * 100 >= 80 * maxCents;
  const isPerfect = scoreCents >= maxCents;
  const scorePctHundredths = Math.min(10000, Math.round((scoreCents * 10000) / maxCents));

  return {
    xp: baseXp + bonusXp,
    baseXp,
    bonusXp,
    counted: true,
    scorePctHundredths,
    isSharp,
    isPerfect,
  };
}

export function evaluateBadgesPure({
  totalXp,
  confirmedPresentCount,
  onTimeAssignmentCount,
  longestQuizStreak,
  sharpScoreCount,
  perfectScoreCount,
}) {
  const progressMap = {
    first_steps: totalXp,
    regular_learner: confirmedPresentCount,
    attendance_star: confirmedPresentCount,
    on_time_pro: onTimeAssignmentCount,
    quiz_streak_7: longestQuizStreak,
    sharp_scorer: sharpScoreCount,
    perfect_score: perfectScoreCount,
    xp_500: totalXp,
  };

  return BADGE_RULES.map((rule) => {
    const current = Math.max(0, Number(progressMap[rule.key] || 0));
    const earned = current >= rule.target;
    return {
      key: rule.key,
      name: rule.name,
      description: rule.description,
      target: rule.target,
      unit: rule.unit,
      current,
      earned,
    };
  });
}

// ---------------- Shared Batched Data Loader (ZERO queries inside loops!) ----------------

function emptyBreakdown() {
  return {
    attendance: { count: 0, xp: 0 },
    assignments: { count: 0, xp: 0 },
    dailyQuizzes: { count: 0, xp: 0 },
    dpps: { count: 0, xp: 0 },
    onlineTests: { count: 0, xp: 0 },
    offlineExams: { count: 0, xp: 0 },
    scoreBonuses: { count: 0, xp: 0 },
  };
}

function addScoreToBreakdown(b, kind, res) {
  if (!res.counted) return;
  if (kind === 'daily') {
    b.dailyQuizzes.count += 1;
    b.dailyQuizzes.xp += res.baseXp;
  } else if (kind === 'dpp') {
    b.dpps.count += 1;
    b.dpps.xp += res.baseXp;
  } else if (kind === 'test') {
    b.onlineTests.count += 1;
    b.onlineTests.xp += res.baseXp;
  } else if (kind === 'offline') {
    b.offlineExams.count += 1;
    b.offlineExams.xp += res.baseXp;
  }
  if (res.bonusXp > 0) {
    b.scoreBonuses.count += 1;
    b.scoreBonuses.xp += res.bonusXp;
  }
}

async function fetchAttemptsWithHasAnswered(match) {
  return Attempt.aggregate([
    { $match: match },
    {
      $project: {
        testId: 1,
        studentId: 1,
        batchId: 1,
        status: 1,
        gradingStatus: 1,
        submittedAt: 1,
        score: 1,
        notScored: 1,
        hasAnswered: {
          $gt: [
            {
              $size: {
                $filter: {
                  input: { $ifNull: ['$answers', []] },
                  as: 'a',
                  cond: {
                    $or: [
                      { $gt: [{ $size: { $ifNull: ['$$a.selected', []] } }, 0] },
                      { $ne: [{ $trim: { input: { $ifNull: ['$$a.numericAnswer', ''] } } }, ''] },
                      { $ne: [{ $trim: { input: { $ifNull: ['$$a.textAnswer', ''] } } }, ''] },
                    ],
                  },
                },
              },
            },
            0,
          ],
        },
      },
    },
  ]);
}

function formatBreakdownList(b) {
  return [
    { key: 'attendance', label: 'Confirmed Attendance', count: b.attendance.count, xp: b.attendance.xp },
    { key: 'assignments', label: 'On-Time Assignments', count: b.assignments.count, xp: b.assignments.xp },
    { key: 'dailyQuizzes', label: 'Daily Quizzes', count: b.dailyQuizzes.count, xp: b.dailyQuizzes.xp },
    { key: 'dpps', label: 'DPPs', count: b.dpps.count, xp: b.dpps.xp },
    { key: 'onlineTests', label: 'Online Tests', count: b.onlineTests.count, xp: b.onlineTests.xp },
    { key: 'offlineExams', label: 'Offline Exams', count: b.offlineExams.count, xp: b.offlineExams.xp },
    { key: 'scoreBonuses', label: 'Score Bonuses (75%+ / 90%+)', count: b.scoreBonuses.count, xp: b.scoreBonuses.xp },
  ];
}

// ---------------- Access Helpers ----------------

async function assertCanViewStudentXp(actor, targetStudentId) {
  if (!mongoose.isValidObjectId(targetStudentId)) {
    throw new AppError('Invalid student ID', { statusCode: 400, code: 'INVALID_ID' });
  }
  const sid = String(targetStudentId);

  if (actor.role === 'student') {
    if (String(actor._id) !== sid) {
      throw new AppError('You can only view your own XP and badges.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return;
  }

  if (actor.role === 'parent') {
    const student = await User.findOne({ _id: sid, role: 'student' })
      .select('studentProfile.parentIds')
      .lean();
    if (!student) throw new AppError('Student not found', { statusCode: 404, code: 'NOT_FOUND' });
    const isParent = (student.studentProfile?.parentIds || []).some(
      (pid) => String(pid) === String(actor._id)
    );
    if (!isParent) {
      throw new AppError('You can only view XP and badges for your own child.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return;
  }

  if (actor.role === 'teacher') {
    const activeEnr = await Enrollment.findOne({ studentId: sid, status: 'active' })
      .select('batchId')
      .lean();
    if (!activeEnr) {
      throw new AppError('You do not teach this student.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    const teaches = await Batch.exists({
      _id: activeEnr.batchId,
      'teaching.teacherId': actor._id,
    });
    if (!teaches) {
      throw new AppError('You do not teach this student.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    return;
  }

  if (actor.role !== 'admin') {
    throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
  }
}

async function assertCanViewBatchLeaderboard(actor, batchId) {
  if (actor.role === 'parent') {
    throw new AppError('Parents can view only their child’s XP and badges.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const batch = await Batch.findById(batchId)
    .select('_id name courseId academicYear status teaching')
    .lean();
  if (!batch) throw new AppError('Batch not found', { statusCode: 404, code: 'NOT_FOUND' });

  if (actor.role === 'admin') return batch;

  if (actor.role === 'teacher') {
    const teaches = (batch.teaching || []).some(
      (t) => String(t.teacherId) === String(actor._id)
    );
    if (!teaches) {
      throw new AppError('You do not teach this batch.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    return batch;
  }

  if (actor.role === 'student') {
    const enr = await Enrollment.exists({
      studentId: actor._id,
      batchId: batch._id,
      status: 'active',
    });
    if (!enr) {
      throw new AppError('You are not actively enrolled in this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return batch;
  }

  throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
}

// ---------------- Student All-Time XP & Badges ----------------

export async function computeStudentAllTimeXp(studentId) {
  const sid = new mongoose.Types.ObjectId(String(studentId));
  const now = getNow();
  const todayIST = getTodayIST();

  const [student, attendanceRows, submissions, attempts] = await Promise.all([
    User.findOne({ _id: sid, role: 'student' }).select('_id name status').lean(),
    Attendance.find({ studentId: sid, confirmed: true, status: 'present' })
      .select('lectureId date')
      .lean(),
    Submission.find({ studentId: sid, isLate: false, returnedAt: null })
      .select('assignmentId submittedAt')
      .lean(),
    fetchAttemptsWithHasAnswered({
      studentId: sid,
      status: { $in: ['submitted', 'auto_submitted', 'absent'] },
    }),
  ]);

  if (!student) throw new AppError('Student not found', { statusCode: 404, code: 'NOT_FOUND' });

  const lectureIds = attendanceRows.map((a) => a.lectureId);
  const testIds = [...new Set(attempts.map((a) => String(a.testId)))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );

  const [cancelledLectures, tests] = await Promise.all([
    lectureIds.length
      ? Lecture.find({ _id: { $in: lectureIds }, status: 'cancelled' }).select('_id').lean()
      : Promise.resolve([]),
    testIds.length
      ? Test.find({
          _id: { $in: testIds },
          published: true,
          kind: { $in: ['test', 'daily', 'dpp', 'offline'] },
        })
          .select('_id kind date opensAt closesAt maxMarks published items')
          .lean()
      : Promise.resolve([]),
  ]);

  const cancelledSet = new Set(cancelledLectures.map((l) => String(l._id)));
  const testById = new Map(tests.map((t) => [String(t._id), t]));

  const breakdown = emptyBreakdown();
  const seenLectures = new Set();
  for (const row of attendanceRows) {
    const lid = String(row.lectureId);
    if (cancelledSet.has(lid) || seenLectures.has(lid)) continue;
    seenLectures.add(lid);
    breakdown.attendance.count += 1;
    breakdown.attendance.xp += XP_RULES.attendancePresent.xp;
  }

  const seenAssignments = new Set();
  for (const sub of submissions) {
    const aid = String(sub.assignmentId);
    if (seenAssignments.has(aid)) continue;
    seenAssignments.add(aid);
    breakdown.assignments.count += 1;
    breakdown.assignments.xp += XP_RULES.assignmentOnTime.xp;
  }

  let sharpScoreCount = 0;
  let perfectScoreCount = 0;
  const closedDailyQuizzes = [];
  const validDailyAttemptByTestId = new Map();

  for (const att of attempts) {
    const test = testById.get(String(att.testId));
    if (!test) continue;

    const res = scoreAttemptForXpPure({ attempt: att, test, now });
    if (res.counted) {
      addScoreToBreakdown(breakdown, test.kind, res);
      if (res.isSharp) sharpScoreCount += 1;
      if (res.isPerfect) perfectScoreCount += 1;
    }

    // Addition #1: daily quiz streak badge counts ONLY closed quizzes with >= 1 answered question!
    if (test.kind === 'daily' && isTestClosedForXp(test, now)) {
      closedDailyQuizzes.push(test);
      if (att.hasAnswered && (att.status === 'submitted' || att.status === 'auto_submitted')) {
        validDailyAttemptByTestId.set(String(test._id), {
          status: 'submitted',
          answers: [{ selected: ['ok'] }],
        });
      }
    }
  }

  const streakInfo = computeStudentStreaksPure({
    dailyQuizzes: closedDailyQuizzes,
    attemptsByTestId: validDailyAttemptByTestId,
    todayIST,
    now,
  });

  const totalXp =
    breakdown.attendance.xp +
    breakdown.assignments.xp +
    breakdown.dailyQuizzes.xp +
    breakdown.dpps.xp +
    breakdown.onlineTests.xp +
    breakdown.offlineExams.xp +
    breakdown.scoreBonuses.xp;

  const badges = evaluateBadgesPure({
    totalXp,
    confirmedPresentCount: breakdown.attendance.count,
    onTimeAssignmentCount: breakdown.assignments.count,
    longestQuizStreak: streakInfo.longestStreak,
    sharpScoreCount,
    perfectScoreCount,
  });

  return {
    student: { name: student.name, status: student.status },
    scope: 'all_time',
    totalXp,
    breakdown: formatBreakdownList(breakdown),
    streak: streakInfo,
    badges,
    earnedBadgeCount: badges.filter((b) => b.earned).length,
    totalBadgeCount: badges.length,
  };
}

// ---------------- Batch XP Leaderboard ("XP in this batch") ----------------

export async function getBatchXpLeaderboard({ actor, batchId, viewerStudentId = null }) {
  const batch = await assertCanViewBatchLeaderboard(actor, batchId);
  const bObjId = new mongoose.Types.ObjectId(String(batch._id));
  const now = getNow();

  const activeEnrollments = await Enrollment.find({ batchId: bObjId, status: 'active' })
    .select('studentId from')
    .lean();

  if (activeEnrollments.length === 0) {
    return {
      batch: { id: String(batch._id), name: batch.name, academicYear: batch.academicYear },
      label: 'XP in this batch',
      note: 'Shows XP earned in this batch only (from your joining date), separate from all-time XP.',
      totalActiveStudents: 0,
      top: [],
      myEntry: null,
    };
  }

  const studentIds = activeEnrollments.map((e) => e.studentId);
  const joinFromByStudent = new Map(activeEnrollments.map((e) => [String(e.studentId), e.from || '']));
  const minJoinDate = activeEnrollments
    .map((e) => e.from)
    .filter(Boolean)
    .sort()[0] || '1970-01-01';

  const [users, attendanceRows, cancelledLectures, assignments, tests] = await Promise.all([
    User.find({ _id: { $in: studentIds } }).select('_id name').lean(),
    Attendance.find({
      batchId: bObjId,
      studentId: { $in: studentIds },
      date: { $gte: minJoinDate },
      confirmed: true,
      status: 'present',
    })
      .select('lectureId studentId date')
      .lean(),
    Lecture.find({
      batchId: bObjId,
      date: { $gte: minJoinDate },
      status: 'cancelled',
    })
      .select('_id')
      .lean(),
    Assignment.find({ batchId: bObjId }).select('_id').lean(),
    Test.find({
      batchIds: bObjId,
      published: true,
      kind: { $in: ['test', 'daily', 'dpp', 'offline'] },
    })
      .select('_id kind date opensAt closesAt maxMarks published items')
      .lean(),
  ]);

  const assignmentIds = assignments.map((a) => a._id);
  const closedTests = tests.filter((t) => isTestClosedForXp(t, now));
  const closedTestIds = closedTests.map((t) => t._id);

  const [submissions, attempts] = await Promise.all([
    assignmentIds.length
      ? Submission.find({
          assignmentId: { $in: assignmentIds },
          studentId: { $in: studentIds },
          isLate: false,
          returnedAt: null,
        })
          .select('assignmentId studentId submittedAt')
          .lean()
      : Promise.resolve([]),
    closedTestIds.length
      ? fetchAttemptsWithHasAnswered({
          testId: { $in: closedTestIds },
          studentId: { $in: studentIds },
          batchId: bObjId,
          status: { $in: ['submitted', 'auto_submitted'] },
        })
      : Promise.resolve([]),
  ]);

  const nameById = new Map(users.map((u) => [String(u._id), u.name]));
  const cancelledSet = new Set(cancelledLectures.map((l) => String(l._id)));
  const testById = new Map(closedTests.map((t) => [String(t._id), t]));
  const xpByStudent = new Map(studentIds.map((id) => [String(id), 0]));

  const seenAtt = new Set();
  for (const row of attendanceRows) {
    const sid = String(row.studentId);
    const joinFrom = joinFromByStudent.get(sid);
    if (!joinFrom || row.date < joinFrom) continue;
    const key = `${row.lectureId}:${sid}`;
    if (cancelledSet.has(String(row.lectureId)) || seenAtt.has(key)) continue;
    seenAtt.add(key);
    xpByStudent.set(sid, (xpByStudent.get(sid) || 0) + XP_RULES.attendancePresent.xp);
  }

  const seenSub = new Set();
  for (const sub of submissions) {
    const sid = String(sub.studentId);
    const joinFrom = joinFromByStudent.get(sid);
    if (!joinFrom || toISTDateString(sub.submittedAt) < joinFrom) continue;
    const key = `${sub.assignmentId}:${sid}`;
    if (seenSub.has(key)) continue;
    seenSub.add(key);
    xpByStudent.set(sid, (xpByStudent.get(sid) || 0) + XP_RULES.assignmentOnTime.xp);
  }

  const seenAttTest = new Set();
  for (const att of attempts) {
    const sid = String(att.studentId);
    const test = testById.get(String(att.testId));
    if (!test) continue;
    const workDate = getTestWorkDateIST(test);
    const joinFrom = joinFromByStudent.get(sid);
    if (!joinFrom || workDate < joinFrom) continue;
    const key = `${att.testId}:${sid}`;
    if (seenAttTest.has(key)) continue;
    seenAttTest.add(key);

    const res = scoreAttemptForXpPure({ attempt: att, test, now });
    if (res.counted) {
      xpByStudent.set(sid, (xpByStudent.get(sid) || 0) + res.xp);
    }
  }

  const entries = studentIds.map((id) => {
    const sid = String(id);
    return {
      studentId: sid,
      name: nameById.get(sid) || 'Student',
      xp: xpByStudent.get(sid) || 0,
    };
  });

  const ranked = assignCompetitionRanks(entries, 'xp');
  const meStr = viewerStudentId ? String(viewerStudentId) : actor.role === 'student' ? String(actor._id) : null;

  // Strict privacy: NEVER include studentId, email, phone, or admissionNo!
  // Prompt 9.8 #1: Limit displayed tied names in the top 10 so large ties don't dump dozens of names;
  // always report how many more are tied and still return `myEntry` separately if omitted.
  const allTop = ranked.filter((e) => e.rank != null && e.rank <= 10);
  const MAX_DISPLAYED_TOP = 10;
  const visibleTop = allTop.slice(0, MAX_DISPLAYED_TOP);
  const tiedMoreCount = Math.max(0, allTop.length - visibleTop.length);

  const top = visibleTop.map((e) => ({
    rank: e.rank,
    name: e.name,
    xp: e.xp,
    isMe: meStr ? e.studentId === meStr : false,
  }));

  const mine = meStr ? ranked.find((e) => e.studentId === meStr) : null;
  const myEntry = mine
    ? { rank: mine.rank, name: mine.name, xp: mine.xp, isMe: true }
    : null;

  return {
    batch: { id: String(batch._id), name: batch.name, academicYear: batch.academicYear },
    label: 'XP in this batch',
    note: 'Shows XP earned in this batch only (from your joining date), separate from all-time XP.',
    totalActiveStudents: activeEnrollments.length,
    top,
    tiedMoreCount,
    myEntry,
  };
}

export async function getMyGamification(actor) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can access /gamification/me.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const [allTime, activeEnr] = await Promise.all([
    computeStudentAllTimeXp(actor._id),
    Enrollment.findOne({ studentId: actor._id, status: 'active' })
      .select('batchId')
      .lean(),
  ]);

  let batchLeaderboard = null;
  if (activeEnr?.batchId) {
    batchLeaderboard = await getBatchXpLeaderboard({
      actor,
      batchId: activeEnr.batchId,
      viewerStudentId: actor._id,
    });
  }

  return {
    ...allTime,
    batchLeaderboard,
    rules: getPublicGamificationRules(),
  };
}

export async function getStudentGamificationForActor({ actor, studentId }) {
  await assertCanViewStudentXp(actor, studentId);
  const data = await computeStudentAllTimeXp(studentId);
  // Strict privacy: parents receive ONLY their child's XP & badges (no leaderboard/competition data).
  return {
    ...data,
    rules: getPublicGamificationRules(),
  };
}

// ---------------- Batch Competitions (FE2) ----------------

async function computeCompetitionLiveState(comp, now) {
  const batchObjIds = comp.batchIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  const { startDate, endDate } = comp;
  const totalCompetitionDays = diffDaysInclusiveIST(startDate, endDate);
  const { start: winStartUTC, end: winEndUTC } = getISTDayBoundsUTC(endDate);
  const subStartUTC = getISTDayBoundsUTC(startDate).start;
  void winStartUTC;

  const [
    batches,
    overlappingEnrollments,
    attendanceRows,
    cancelledLectures,
    unmarkedClassesCount,
    assignments,
    allWindowTests,
  ] = await Promise.all([
    Batch.find({ _id: { $in: batchObjIds } }).select('_id name academicYear status').lean(),
    Enrollment.find({
      batchId: { $in: batchObjIds },
      from: { $lte: endDate },
      $or: [{ to: { $exists: false } }, { to: null }, { to: '' }, { to: { $gt: startDate } }],
    })
      .select('studentId batchId from to status')
      .lean(),
    Attendance.find({
      batchId: { $in: batchObjIds },
      date: { $gte: startDate, $lte: endDate },
      confirmed: true,
      status: 'present',
    })
      .select('lectureId studentId batchId date')
      .lean(),
    Lecture.find({
      batchId: { $in: batchObjIds },
      date: { $gte: startDate, $lte: endDate },
      status: 'cancelled',
    })
      .select('_id')
      .lean(),
    Lecture.countDocuments({
      batchId: { $in: batchObjIds },
      date: { $gte: startDate, $lte: endDate },
      kind: 'class',
      status: { $ne: 'cancelled' },
      attendanceMarked: { $ne: true },
    }),
    Assignment.find({ batchId: { $in: batchObjIds } }).select('_id batchId').lean(),
    Test.find({
      batchIds: { $in: batchObjIds },
      kind: { $in: ['test', 'daily', 'dpp', 'offline'] },
    })
      .select('_id title kind batchIds date opensAt closesAt maxMarks published items')
      .lean(),
  ]);

  // Filter tests strictly to those dated inside [startDate, endDate] IST.
  const countedTests = [];
  const openTestsBlocking = [];
  const unpublishedOfflineBlocking = [];

  for (const t of allWindowTests) {
    const d = getTestWorkDateIST(t);
    if (!d || d < startDate || d > endDate) continue;

    if (t.kind === 'offline') {
      if (!t.published) {
        unpublishedOfflineBlocking.push({ id: String(t._id), title: t.title, date: d });
      } else {
        countedTests.push(t);
      }
      continue;
    }

    if (!t.published) continue;
    countedTests.push(t);
    if (now < new Date(t.closesAt)) {
      openTestsBlocking.push({
        id: String(t._id),
        title: t.title,
        kind: t.kind,
        closesAt: t.closesAt,
      });
    }
  }

  // Group enrollments by batchId -> studentId -> intervals
  const enrByBatchStudent = new Map();
  for (const bId of comp.batchIds) enrByBatchStudent.set(String(bId), new Map());

  for (const enr of overlappingEnrollments) {
    const bKey = String(enr.batchId);
    const sKey = String(enr.studentId);
    const batchMap = enrByBatchStudent.get(bKey);
    if (!batchMap) continue;
    if (!batchMap.has(sKey)) batchMap.set(sKey, []);
    batchMap.get(sKey).push(enr);
  }

  // Eligibility (Answer #2): enrolled in that batch for AT LEAST HALF of competition days.
  // Only eligible students' work AND count are used in BOTH totalXp and averageXp.
  const eligibleIntervalsByBatch = new Map();
  const eligibleStudentSetAll = new Set();
  for (const bId of comp.batchIds) {
    const bKey = String(bId);
    const batchMap = enrByBatchStudent.get(bKey) || new Map();
    const eligibleMap = new Map();
    for (const [sKey, enrList] of batchMap.entries()) {
      const { intervals, enrolledDays } = computeMergedEnrollmentIntervals({
        enrollments: enrList,
        startDate,
        endDate,
      });
      if (isEligibleForCompetition(enrolledDays, totalCompetitionDays)) {
        eligibleMap.set(sKey, intervals);
        eligibleStudentSetAll.add(sKey);
      }
    }
    eligibleIntervalsByBatch.set(bKey, eligibleMap);
  }

  const eligibleStudentIds = [...eligibleStudentSetAll].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const assignmentBatchMap = new Map(assignments.map((a) => [String(a._id), String(a.batchId)]));
  const assignmentIds = assignments.map((a) => a._id);
  const closedCountedTests = countedTests.filter((t) => isTestClosedForXp(t, now));
  const closedTestById = new Map(closedCountedTests.map((t) => [String(t._id), t]));
  const closedTestIds = closedCountedTests.map((t) => t._id);

  const [submissions, attempts] = await Promise.all([
    assignmentIds.length && eligibleStudentIds.length
      ? Submission.find({
          assignmentId: { $in: assignmentIds },
          studentId: { $in: eligibleStudentIds },
          isLate: false,
          returnedAt: null,
          submittedAt: { $gte: subStartUTC, $lte: winEndUTC },
        })
          .select('assignmentId studentId submittedAt')
          .lean()
      : Promise.resolve([]),
    closedTestIds.length && eligibleStudentIds.length
      ? fetchAttemptsWithHasAnswered({
          testId: { $in: closedTestIds },
          studentId: { $in: eligibleStudentIds },
          batchId: { $in: batchObjIds },
          status: { $in: ['submitted', 'auto_submitted'] },
        })
      : Promise.resolve([]),
  ]);

  const cancelledSet = new Set(cancelledLectures.map((l) => String(l._id)));
  const totalXpByBatch = new Map(comp.batchIds.map((id) => [String(id), 0]));

  const seenAtt = new Set();
  for (const row of attendanceRows) {
    const bKey = String(row.batchId);
    const sKey = String(row.studentId);
    const intervals = eligibleIntervalsByBatch.get(bKey)?.get(sKey);
    if (!intervals || !isDayInIntervals(row.date, intervals)) continue;
    const key = `${row.lectureId}:${sKey}`;
    if (cancelledSet.has(String(row.lectureId)) || seenAtt.has(key)) continue;
    seenAtt.add(key);
    totalXpByBatch.set(bKey, (totalXpByBatch.get(bKey) || 0) + XP_RULES.attendancePresent.xp);
  }

  const seenSub = new Set();
  for (const sub of submissions) {
    const bKey = assignmentBatchMap.get(String(sub.assignmentId));
    const sKey = String(sub.studentId);
    if (!bKey) continue;
    const subDate = toISTDateString(sub.submittedAt);
    const intervals = eligibleIntervalsByBatch.get(bKey)?.get(sKey);
    if (!intervals || !isDayInIntervals(subDate, intervals)) continue;
    const key = `${sub.assignmentId}:${sKey}`;
    if (seenSub.has(key)) continue;
    seenSub.add(key);
    totalXpByBatch.set(bKey, (totalXpByBatch.get(bKey) || 0) + XP_RULES.assignmentOnTime.xp);
  }

  const seenAttempt = new Set();
  for (const att of attempts) {
    const bKey = String(att.batchId);
    const sKey = String(att.studentId);
    const test = closedTestById.get(String(att.testId));
    if (!test) continue;
    const workDate = getTestWorkDateIST(test);
    const intervals = eligibleIntervalsByBatch.get(bKey)?.get(sKey);
    if (!intervals || !isDayInIntervals(workDate, intervals)) continue;
    const key = `${att.testId}:${sKey}`;
    if (seenAttempt.has(key)) continue;
    seenAttempt.add(key);

    const res = scoreAttemptForXpPure({ attempt: att, test, now });
    if (res.counted) {
      totalXpByBatch.set(bKey, (totalXpByBatch.get(bKey) || 0) + res.xp);
    }
  }

  const batchNameById = new Map(batches.map((b) => [String(b._id), b.name]));
  const rawResults = comp.batchIds.map((id) => {
    const bKey = String(id);
    const eligibleStudents = eligibleIntervalsByBatch.get(bKey)?.size || 0;
    const totalXp = totalXpByBatch.get(bKey) || 0;
    return {
      batchId: bKey,
      batchName: batchNameById.get(bKey) || 'Batch',
      totalXp,
      eligibleStudents,
      averageXp: computeAverageXp(totalXp, eligibleStudents),
    };
  });

  const ranked = assignCompetitionRanks(rawResults, 'averageXp');
  const batchResults = ranked.map((r) => ({
    batchId: r.batchId,
    batchName: r.batchName,
    totalXp: r.totalXp,
    eligibleStudents: r.eligibleStudents,
    averageXp: r.averageXp,
    rank: r.rank,
    isWinner: r.rank === 1,
  }));

  const todayIST = getTodayIST();
  const blockers = [];
  if (todayIST <= endDate) {
    blockers.push({
      code: 'END_DATE_NOT_PASSED',
      message: `End date (${endDate}) has not passed yet in IST.`,
    });
  }
  if (openTestsBlocking.length > 0) {
    blockers.push({
      code: 'OPEN_TESTS_REMAINING',
      message: `${openTestsBlocking.length} counted test(s) are still open.`,
      items: openTestsBlocking,
    });
  }
  if (unpublishedOfflineBlocking.length > 0) {
    blockers.push({
      code: 'UNPUBLISHED_OFFLINE_EXAMS',
      message: `${unpublishedOfflineBlocking.length} offline exam(s) inside the competition window are still unpublished.`,
      items: unpublishedOfflineBlocking,
    });
  }

  const pendingManualBlocking =
    countedTests.length > 0
      ? await Attempt.countDocuments({
          testId: { $in: countedTests.map((t) => t._id) },
          batchId: { $in: batchObjIds },
          gradingStatus: 'pending',
        })
      : 0;
  if (pendingManualBlocking > 0) {
    blockers.push({
      code: 'MANUAL_GRADING_PENDING',
      message: `${pendingManualBlocking} attempt(s) still await manual marking.`,
    });
  }

  return {
    totalCompetitionDays,
    batchResults,
    countedTests,
    finalizedTestCount: closedCountedTests.length,
    unmarkedClassesCount,
    canFinalise: comp.status === 'active' && blockers.length === 0,
    blockers,
  };
}

async function getActorAccessibleBatchIds(actor) {
  if (actor.role === 'admin') return null; // null = all batches
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot view batch competitions.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (actor.role === 'teacher') {
    const batches = await Batch.find({ 'teaching.teacherId': actor._id }).select('_id').lean();
    return batches.map((b) => String(b._id));
  }
  if (actor.role === 'student') {
    const enr = await Enrollment.find({ studentId: actor._id, status: 'active' })
      .select('batchId')
      .lean();
    return enr.map((e) => String(e.batchId));
  }
  return [];
}

export async function createCompetition({ actor, data }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can create competitions.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const uniqueBatchIds = [...new Set((data.batchIds || []).map(String))];
  if (uniqueBatchIds.length < 2) {
    throw new AppError('Select at least 2 distinct batches.', {
      statusCode: 400,
      code: 'MIN_TWO_BATCHES',
    });
  }

  const { startDate, endDate } = data;
  if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
    throw new AppError('Invalid start or end date.', { statusCode: 400, code: 'INVALID_DATE' });
  }

  // Addition #4: startDate cannot be in the past!
  const todayIST = getTodayIST();
  if (startDate < todayIST) {
    throw new AppError('Competition start date cannot be in the past.', {
      statusCode: 400,
      code: 'START_DATE_IN_PAST',
    });
  }
  if (endDate < startDate) {
    throw new AppError('End date must be on or after the start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
    });
  }
  const totalDays = diffDaysInclusiveIST(startDate, endDate);
  if (totalDays > COMPETITION_MAX_DAYS) {
    throw new AppError(`Competition cannot exceed ${COMPETITION_MAX_DAYS} days.`, {
      statusCode: 400,
      code: 'DATE_RANGE_TOO_LONG',
    });
  }

  const [course, batches] = await Promise.all([
    Course.findById(data.courseId).select('_id name stream medium status').lean(),
    Batch.find({ _id: { $in: uniqueBatchIds } })
      .select('_id name courseId academicYear status')
      .lean(),
  ]);

  if (!course) throw new AppError('Course not found', { statusCode: 404, code: 'NOT_FOUND' });
  if (batches.length !== uniqueBatchIds.length) {
    throw new AppError('One or more selected batches were not found.', {
      statusCode: 404,
      code: 'BATCH_NOT_FOUND',
    });
  }

  const academicYears = new Set();
  for (const b of batches) {
    if (b.status !== 'active') {
      throw new AppError(`Batch "${b.name}" is archived and cannot join a new competition.`, {
        statusCode: 400,
        code: 'BATCH_ARCHIVED',
      });
    }
    if (String(b.courseId) !== String(course._id)) {
      throw new AppError('All batches in a competition must belong to the same course.', {
        statusCode: 400,
        code: 'COURSE_MISMATCH',
      });
    }
    academicYears.add(b.academicYear);
  }

  // Addition #4: all batches must share the same academic year!
  if (academicYears.size !== 1) {
    throw new AppError('All batches in a competition must belong to the same academic year.', {
      statusCode: 400,
      code: 'ACADEMIC_YEAR_MISMATCH',
    });
  }
  const [academicYear] = academicYears;

  const created = await Competition.create({
    title: data.title.trim(),
    courseId: course._id,
    academicYear,
    batchIds: uniqueBatchIds.map((id) => new mongoose.Types.ObjectId(id)),
    startDate,
    endDate,
    status: 'active',
    createdBy: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'competition.create',
    entity: 'competition',
    entityId: created._id,
    after: {
      title: created.title,
      courseId: String(course._id),
      academicYear,
      batchIds: uniqueBatchIds,
      startDate,
      endDate,
    },
  });

  return {
    id: String(created._id),
    title: created.title,
    courseId: String(created.courseId),
    academicYear: created.academicYear,
    batchIds: uniqueBatchIds,
    startDate: created.startDate,
    endDate: created.endDate,
    status: created.status,
  };
}

export async function listCompetitions({ actor, query }) {
  const allowedBatchIds = await getActorAccessibleBatchIds(actor);
  if (allowedBatchIds !== null && allowedBatchIds.length === 0) {
    return { items: [], meta: buildPaginationMeta(0, 1, 20) };
  }

  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.courseId) filter.courseId = new mongoose.Types.ObjectId(query.courseId);
  if (allowedBatchIds !== null) {
    filter.batchIds = { $in: allowedBatchIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }

  const [total, rows] = await Promise.all([
    Competition.countDocuments(filter),
    Competition.find(filter)
      .sort({ startDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const courseIds = [...new Set(rows.map((r) => String(r.courseId)))];
  const allBatchIds = [...new Set(rows.flatMap((r) => (r.batchIds || []).map(String)))];
  const [courses, batches] = await Promise.all([
    courseIds.length
      ? Course.find({ _id: { $in: courseIds } }).select('_id name stream medium').lean()
      : Promise.resolve([]),
    allBatchIds.length
      ? Batch.find({ _id: { $in: allBatchIds } }).select('_id name').lean()
      : Promise.resolve([]),
  ]);
  const courseById = new Map(courses.map((c) => [String(c._id), c]));
  const batchById = new Map(batches.map((b) => [String(b._id), b.name]));

  const items = rows.map((r) => {
    const c = courseById.get(String(r.courseId));
    return {
      id: String(r._id),
      title: r.title,
      course: c ? { id: String(c._id), name: c.name, stream: c.stream || '', medium: c.medium } : null,
      academicYear: r.academicYear,
      batches: (r.batchIds || []).map((bid) => ({
        id: String(bid),
        name: batchById.get(String(bid)) || 'Batch',
      })),
      startDate: r.startDate,
      endDate: r.endDate,
      status: r.status,
      provisional: r.status === 'active',
      finalisedAt: r.finalisedAt || null,
      cancelledAt: r.cancelledAt || null,
    };
  });

  return { items, meta: buildPaginationMeta(total, page, limit) };
}

export async function getCompetitionById({ actor, competitionId }) {
  const allowedBatchIds = await getActorAccessibleBatchIds(actor);
  const comp = await Competition.findById(competitionId).lean();
  if (!comp) throw new AppError('Competition not found', { statusCode: 404, code: 'NOT_FOUND' });

  if (allowedBatchIds !== null) {
    const allowedSet = new Set(allowedBatchIds);
    const hasOverlap = (comp.batchIds || []).some((bid) => allowedSet.has(String(bid)));
    if (!hasOverlap) {
      throw new AppError('You do not have access to this competition.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }

  const course = await Course.findById(comp.courseId)
    .select('_id name stream medium')
    .lean();

  const note =
    'Batches are ranked by average XP per eligible student (enrolled for at least half of the competition days). Note: batches with more classes or assigned work can earn more XP.';

  if (comp.status === 'finalised' && comp.snapshot) {
    return {
      id: String(comp._id),
      title: comp.title,
      course: course
        ? { id: String(course._id), name: course.name, stream: course.stream || '', medium: course.medium }
        : null,
      academicYear: comp.academicYear,
      startDate: comp.startDate,
      endDate: comp.endDate,
      totalCompetitionDays: comp.snapshot.totalCompetitionDays,
      status: comp.status,
      provisional: false,
      note,
      batchResults: comp.snapshot.batchResults.map((b) => ({
        batchId: String(b.batchId),
        batchName: b.batchName,
        totalXp: b.totalXp,
        eligibleStudents: b.eligibleStudents,
        averageXp: b.averageXp,
        rank: b.rank,
        isWinner: b.isWinner,
      })),
      finalisedAt: comp.finalisedAt,
      canFinalise: false,
      blockers: [],
      warnings:
        actor.role === 'admin'
          ? { unmarkedClassesCount: comp.snapshot.unmarkedClassesWarningCount || 0 }
          : null,
    };
  }

  const now = getNow();
  const live = await computeCompetitionLiveState(comp, now);

  return {
    id: String(comp._id),
    title: comp.title,
    course: course
      ? { id: String(course._id), name: course.name, stream: course.stream || '', medium: course.medium }
      : null,
    academicYear: comp.academicYear,
    startDate: comp.startDate,
    endDate: comp.endDate,
    totalCompetitionDays: live.totalCompetitionDays,
    status: comp.status,
    provisional: comp.status === 'active',
    note,
    batchResults: live.batchResults,
    cancelledAt: comp.cancelledAt || null,
    cancelReason: comp.cancelReason || '',
    canFinalise: actor.role === 'admin' ? live.canFinalise : false,
    blockers: actor.role === 'admin' ? live.blockers : [],
    warnings:
      actor.role === 'admin'
        ? { unmarkedClassesCount: live.unmarkedClassesCount }
        : null,
  };
}

export async function finaliseCompetition({ actor, competitionId }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can finalise competitions.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const comp = await Competition.findById(competitionId).lean();
  if (!comp) throw new AppError('Competition not found', { statusCode: 404, code: 'NOT_FOUND' });

  if (comp.status === 'finalised') {
    throw new AppError('Competition is already finalised.', {
      statusCode: 409,
      code: 'COMPETITION_ALREADY_FINALISED',
    });
  }
  if (comp.status === 'cancelled') {
    throw new AppError('Cancelled competitions cannot be finalised.', {
      statusCode: 409,
      code: 'COMPETITION_CANCELLED',
    });
  }

  const now = getNow();
  // First compute live state to check blockers & find counted tests.
  let live = await computeCompetitionLiveState(comp, now);
  if (live.blockers.length > 0) {
    throw new AppError(live.blockers[0].message, {
      statusCode: 409,
      code: 'COMPETITION_NOT_READY',
      fields: { blockers: live.blockers },
    });
  }

  // Addition #3: auto-submit any expired in_progress attempts on counted tests BEFORE finalising!
  const countedOnlineIds = live.countedTests
    .filter((t) => t.kind !== 'offline')
    .map((t) => t._id);
  if (countedOnlineIds.length > 0) {
    const expiredAttempts = await Attempt.find({
      testId: { $in: countedOnlineIds },
      batchId: { $in: comp.batchIds },
      status: 'in_progress',
      deadlineAt: { $lte: now },
    }).lean();
    if (expiredAttempts.length > 0) {
      for (const att of expiredAttempts) {
        await finalizeOverdueAttemptIfNeeded(att, now);
      }
      // Recompute after auto-submitting expired attempts!
      live = await computeCompetitionLiveState(comp, now);
    }
  }

  const snapshot = {
    batchResults: live.batchResults.map((b) => ({
      batchId: new mongoose.Types.ObjectId(b.batchId),
      batchName: b.batchName,
      totalXp: b.totalXp,
      eligibleStudents: b.eligibleStudents,
      averageXp: b.averageXp,
      rank: b.rank,
      isWinner: b.isWinner,
    })),
    totalCompetitionDays: live.totalCompetitionDays,
    finalizedTestCount: live.finalizedTestCount,
    unmarkedClassesWarningCount: live.unmarkedClassesCount,
  };

  // Atomic conditional update: handles two simultaneous clicks cleanly (only one wins!).
  const updated = await Competition.findOneAndUpdate(
    { _id: comp._id, status: 'active' },
    {
      $set: {
        status: 'finalised',
        snapshot,
        finalisedAt: now,
        finalisedBy: actor._id,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const latest = await Competition.findById(comp._id).select('status').lean();
    if (latest?.status === 'cancelled') {
      throw new AppError('Competition was cancelled and cannot be finalised.', {
        statusCode: 409,
        code: 'COMPETITION_CANCELLED',
      });
    }
    throw new AppError('Competition is already finalised.', {
      statusCode: 409,
      code: 'COMPETITION_ALREADY_FINALISED',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'competition.finalise',
    entity: 'competition',
    entityId: updated._id,
    before: { status: 'active' },
    after: {
      status: 'finalised',
      finalizedTestCount: snapshot.finalizedTestCount,
      unmarkedClassesWarningCount: snapshot.unmarkedClassesWarningCount,
    },
  });

  return getCompetitionById({ actor, competitionId: updated._id });
}

export async function cancelCompetition({ actor, competitionId, reason = '' }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can cancel competitions.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const updated = await Competition.findOneAndUpdate(
    { _id: competitionId, status: 'active' },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: getNow(),
        cancelledBy: actor._id,
        cancelReason: String(reason || '').trim(),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const existing = await Competition.findById(competitionId).select('status').lean();
    if (!existing) throw new AppError('Competition not found', { statusCode: 404, code: 'NOT_FOUND' });
    if (existing.status === 'finalised') {
      throw new AppError('Finalised competitions cannot be cancelled.', {
        statusCode: 409,
        code: 'COMPETITION_ALREADY_FINALISED',
      });
    }
    throw new AppError('Competition is already cancelled.', {
      statusCode: 409,
      code: 'COMPETITION_ALREADY_CANCELLED',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'competition.cancel',
    entity: 'competition',
    entityId: updated._id,
    before: { status: 'active' },
    after: { status: 'cancelled', cancelReason: updated.cancelReason },
  });

  return { id: String(updated._id), status: updated.status, cancelledAt: updated.cancelledAt };
}
