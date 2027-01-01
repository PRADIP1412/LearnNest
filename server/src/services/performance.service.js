import mongoose from 'mongoose';
import { Attendance } from '../models/Attendance.js';
import { Attempt } from '../models/Attempt.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { toISTDateString } from '../utils/date.js';
import { ensureAutoDailyQuizzesForDate } from './quizzesAndOffline.service.js';
import { isAnswerProvided } from '../utils/questionTypes.js';
import {
  finalizeOverdueAttemptIfNeeded,
  fromCents,
  getEffectiveMaxMarks,
  toCents,
} from './tests.service.js';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function getWorkDateIST(test) {
  if (test.date) return test.date;
  return toISTDateString(test.opensAt);
}

/**
 * Standard competition ranking (1, 2, 2, 4).
 * Entries with `null` percentage stay unranked (`rank: null`).
 */
export function assignCompetitionRanks(entries, valueKey = 'percentage') {
  const ranked = entries.filter((e) => e[valueKey] != null).sort((a, b) => b[valueKey] - a[valueKey]);
  const unranked = entries.filter((e) => e[valueKey] == null).map((e) => ({ ...e, rank: null }));

  const out = [];
  let prevVal = null;
  let prevRank = 0;
  for (let i = 0; i < ranked.length; i += 1) {
    const val = ranked[i][valueKey];
    const rank = prevVal !== null && val === prevVal ? prevRank : i + 1;
    out.push({ ...ranked[i], rank });
    prevVal = val;
    prevRank = rank;
  }
  return [...out, ...unranked];
}

/**
 * Pure streak calculation across IST quiz days.
 * Rules honored:
 * - A day with NO available quiz does not break the streak.
 * - Today does NOT break the streak while any quiz for today is still open (`now < closesAt`).
 * - Empty auto-submits (status === 'auto_submitted' and no answer selected) do NOT count!
 * - Multiple quizzes on the same day count as 1 day (validly attempting >= 1 counts).
 */
export function computeStudentStreaksPure({ dailyQuizzes = [], attemptsByTestId = new Map(), todayIST, now }) {
  if (!dailyQuizzes.length) return { currentStreak: 0, longestStreak: 0, attemptedDays: 0 };

  const byDate = new Map();
  for (const qz of dailyQuizzes) {
    const d = qz.date || toISTDateString(qz.opensAt);
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(qz);
  }

  const datesDesc = [...byDate.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const validDaySet = new Set();
  for (const d of datesDesc) {
    const qs = byDate.get(d);
    const anyValid = qs.some((qz) => {
      const att = attemptsByTestId.get(String(qz._id));
      if (!att) return false;
      if (att.status === 'submitted') return true;
      if (att.status === 'auto_submitted') {
        return (att.answers || []).some((a) => (a.selected || []).length > 0);
      }
      return false;
    });
    if (anyValid) validDaySet.add(d);
  }

  // Current streak walking newest -> oldest
  let currentStreak = 0;
  for (const d of datesDesc) {
    if (d > todayIST) continue;
    const ok = validDaySet.has(d);
    if (d === todayIST) {
      if (ok) {
        currentStreak += 1;
      } else {
        const stillOpen = byDate.get(d).some((qz) => now < new Date(qz.closesAt));
        if (stillOpen) continue; // Today doesn't break while still open!
        break;
      }
    } else {
      if (ok) currentStreak += 1;
      else break;
    }
  }

  // Longest streak walking oldest -> newest
  const datesAsc = [...datesDesc].filter((d) => d <= todayIST).reverse();
  let longestStreak = 0;
  let running = 0;
  for (const d of datesAsc) {
    if (validDaySet.has(d)) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      const isOpenToday = d === todayIST && byDate.get(d).some((qz) => now < new Date(qz.closesAt));
      if (!isOpenToday) running = 0;
    }
  }

  return { currentStreak, longestStreak, attemptedDays: validDaySet.size };
}

function isTestClosedForScoring(test, now) {
  if (!test.published) return false;
  if (test.kind === 'offline') return true;
  return now >= new Date(test.closesAt);
}

function getScoringMaxMarks(test) {
  return test.kind === 'offline' ? Number(test.maxMarks || 0) : getEffectiveMaxMarks(test);
}

/**
 * Pure helper to build a Top-10 (+ ties at 10th place! Addition #4) privacy-safe leaderboard.
 * NEVER exposes classmate IDs, emails, phones, or admission numbers!
 */
function formatLeaderboardRows(rankedEntries, viewerStudentId) {
  const top = rankedEntries
    .filter((e) => e.rank != null && e.rank <= 10)
    .map((e) => ({
      rank: e.rank,
      name: e.name,
      percentage: e.percentage,
      ...(e.streak !== undefined ? { streak: e.streak } : {}),
      isMe: viewerStudentId ? e.studentId === String(viewerStudentId) : false,
    }));

  let myEntry = null;
  if (viewerStudentId) {
    const mine = rankedEntries.find((e) => e.studentId === String(viewerStudentId));
    if (mine) {
      myEntry = {
        rank: mine.rank,
        name: mine.name,
        percentage: mine.percentage,
        ...(mine.streak !== undefined ? { streak: mine.streak } : {}),
        isMe: true,
        eligibleCount: mine.eligibleCount ?? 0,
      };
    }
  }

  return { top, myEntry, totalRanked: rankedEntries.filter((e) => e.rank != null).length };
}

/**
 * Computes subject & topic accuracy strictly from CLOSED non-offline tests/quizzes/DPPs,
 * excluding voided items and unanswered items.
 */
function computeAccuracyBreakdown({ closedTests, attempts, subjectsMap }) {
  const testMap = new Map(closedTests.map((t) => [String(t._id), t]));
  const voidedByTest = new Map();
  for (const t of closedTests) {
    const vSet = new Set();
    for (const it of t.items || []) {
      if (it.voided) vSet.add(String(it.questionId));
    }
    voidedByTest.set(String(t._id), vSet);
  }

  const bySubject = new Map();
  const byTopic = new Map();

  for (const att of attempts) {
    const t = testMap.get(String(att.testId));
    if (!t || t.kind === 'offline' || att.status === 'in_progress' || att.status === 'absent') continue;
    const voidedSet = voidedByTest.get(String(t._id)) || new Set();
    const sId = String(t.subjectId);
    const subjInfo = subjectsMap.get(sId);

    for (const ans of att.answers || []) {
      if (voidedSet.has(String(ans.questionId))) continue;
      if (!(ans.selected || []).length) continue;
      if (ans.isCorrect === null || ans.isCorrect === undefined) continue;

      if (!bySubject.has(sId)) {
        bySubject.set(sId, { subjectId: sId, name: subjInfo?.name || 'Subject', attempted: 0, correct: 0 });
      }
      const sAgg = bySubject.get(sId);
      sAgg.attempted += 1;
      if (ans.isCorrect) sAgg.correct += 1;

      const tpId = String(ans.topicId || '');
      if (tpId) {
        const tpKey = `${sId}::${tpId}`;
        if (!byTopic.has(tpKey)) {
          byTopic.set(tpKey, {
            subjectId: sId,
            subjectName: subjInfo?.name || 'Subject',
            topicId: tpId,
            topicName: subjInfo?.topics.get(tpId) || 'Topic',
            attempted: 0,
            correct: 0,
          });
        }
        const tAgg = byTopic.get(tpKey);
        tAgg.attempted += 1;
        if (ans.isCorrect) tAgg.correct += 1;
      }
    }
  }

  const subjects = [...bySubject.values()].map((s) => ({
    ...s,
    accuracyPercent: s.attempted > 0 ? Math.round((s.correct / s.attempted) * 100) : null,
  }));
  const topics = [...byTopic.values()]
    .map((tp) => ({
      ...tp,
      accuracyPercent: tp.attempted > 0 ? Math.round((tp.correct / tp.attempted) * 100) : null,
    }))
    .sort((a, b) => (a.accuracyPercent ?? 101) - (b.accuracyPercent ?? 101));

  return { subjects, topics };
}

/**
 * Resolves accessible target batch & optional student for GET /performance.
 * ZERO N+1 queries (Addition #6)!
 */
export async function getPerformance({
  actor,
  query = {},
  skipAutoGenerate = false,
  preloadedStudentId = null,
  preloadedBatchId = null,
}) {
  const now = getNow();
  const todayIST = getTodayIST();
  // Lazy daily quiz catch-up if server slept (skipped only when caller already ran watermark catch-up).
  if (!skipAutoGenerate) {
    await ensureAutoDailyQuizzesForDate(todayIST).catch(() => {});
  }

  let targetStudentId = preloadedStudentId ? String(preloadedStudentId) : null;
  let targetBatchId = preloadedBatchId ? String(preloadedBatchId) : query.batchId || null;

  if (actor.role === 'student') {
    targetStudentId = String(actor._id);
    if (!targetBatchId) {
      const enr = await Enrollment.findOne({ studentId: actor._id, status: 'active' })
        .select('batchId')
        .lean();
      targetBatchId = enr ? String(enr.batchId) : null;
    }
  } else if (actor.role === 'parent') {
    if (!targetStudentId) {
      const kids = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id })
        .select('_id name')
        .lean();
      if (!kids.length) return { empty: true, assessmentBoard: { top: [] }, quizBoard: { top: [] } };
      const chosen = query.studentId
        ? kids.find((k) => String(k._id) === String(query.studentId))
        : kids[0];
      if (!chosen) throw new AppError('Child not found.', { statusCode: 403, code: 'FORBIDDEN' });
      targetStudentId = String(chosen._id);
    }
    if (!targetBatchId) {
      const enr = await Enrollment.findOne({ studentId: targetStudentId, status: 'active' })
        .select('batchId')
        .lean();
      targetBatchId = enr ? String(enr.batchId) : null;
    }
  } else if (actor.role === 'teacher') {
    const myBatches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id })
      .select('_id name')
      .lean();
    if (!myBatches.length) return { empty: true, assessmentBoard: { top: [] }, quizBoard: { top: [] } };
    if (targetBatchId) {
      if (!myBatches.some((b) => String(b._id) === String(targetBatchId))) {
        throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
      }
    } else {
      targetBatchId = String(myBatches[0]._id);
    }
    if (query.studentId) targetStudentId = String(query.studentId);
  } else if (actor.role === 'admin') {
    if (!targetBatchId) {
      const first = await Batch.findOne({ status: 'active' }).select('_id').lean();
      targetBatchId = first ? String(first._id) : null;
    }
    if (query.studentId) targetStudentId = String(query.studentId);
  }

  if (!targetBatchId) {
    return { empty: true, assessmentBoard: { top: [] }, quizBoard: { top: [] } };
  }

  const batch = await Batch.findById(targetBatchId).select('_id name academicYear status').lean();
  if (!batch) throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });

  // BULK FETCH everything in parallel — ZERO per-student queries (Addition #6)!
  const [activeEnrollments, batchTests] = await Promise.all([
    Enrollment.find({ batchId: batch._id, status: 'active' })
      .select('studentId from subjectIds')
      .lean(),
    Test.find({
      batchIds: batch._id,
      published: true,
      kind: { $in: ['test', 'offline', 'daily', 'dpp'] },
    }).lean(),
  ]);

  const subjectIdsNeeded = [...new Set(batchTests.map((t) => String(t.subjectId)).filter(Boolean))];
  const subjects = subjectIdsNeeded.length
    ? await Subject.find({ _id: { $in: subjectIdsNeeded } }).select('_id name units').lean()
    : [];

  const memberIds = activeEnrollments.map((e) => e.studentId);
  const [users, rawAttempts] = await Promise.all([
    memberIds.length
      ? User.find({ _id: { $in: memberIds }, status: 'active' }).select('_id name').lean()
      : Promise.resolve([]),
    batchTests.length
      ? Attempt.find({
          testId: { $in: batchTests.map((t) => t._id) },
          studentId: { $in: memberIds },
        }).lean()
      : Promise.resolve([]),
  ]);

  // Finalize any overdue in_progress attempts before scoring closed boards
  const finalizedAttempts = [];
  for (let a of rawAttempts) {
    if (a.status === 'in_progress') a = await finalizeOverdueAttemptIfNeeded(a, now);
    finalizedAttempts.push(a);
  }

  // Addition #6: strictly ONLY work that is CLOSED / published (never reveal open work!)
  const closedTests = batchTests.filter((t) => isTestClosedForScoring(t, now));
  const openDailyQuizzesToday = batchTests.filter((t) => t.kind === 'daily' && t.published && getWorkDateIST(t) === todayIST);

  const assessmentTests = closedTests.filter(
    (t) => (t.kind === 'test' || t.kind === 'offline') && getScoringMaxMarks(t) > 0
  );
  const closedDailyQuizzes = closedTests.filter(
    (t) => t.kind === 'daily' && getScoringMaxMarks(t) > 0
  );

  // Build lookup maps in memory
  const subjectsMap = new Map();
  for (const s of subjects) {
    const topics = new Map();
    for (const u of s.units || []) {
      for (const tp of u.topics || []) topics.set(String(tp._id), tp.name);
    }
    subjectsMap.set(String(s._id), { name: s.name, topics });
  }
  const userNameMap = new Map(users.map((u) => [String(u._id), u.name]));
  const enrByStudent = new Map(activeEnrollments.map((e) => [String(e.studentId), e]));
  const attMapByStudent = new Map();
  for (const a of finalizedAttempts) {
    const sid = String(a.studentId);
    if (!attMapByStudent.has(sid)) attMapByStudent.set(sid, new Map());
    attMapByStudent.get(sid).set(String(a.testId), a);
  }

  // Compute BOTH separate leaderboards purely in memory!
  const assessmentEntries = [];
  const quizEntries = [];
  let myStreak = null;

  // Addition #3: exclude ANY test that still has at least one attempt in gradingStatus==='pending'!
  const testsWithPendingIds = new Set(
    finalizedAttempts
      .filter((a) => a.gradingStatus === 'pending')
      .map((a) => String(a.testId))
  );

  for (const u of users) {
    const sid = String(u._id);
    const enr = enrByStudent.get(sid);
    const sAttMap = attMapByStudent.get(sid) || new Map();

    // 1. Assessment Board (Tests + Offline Exams): required from enrollment.from, missed/absent = 0, optional excluded!
    let aEarnedCents = 0;
    let aMaxCents = 0;
    let aCount = 0;
    for (const t of assessmentTests) {
      if (testsWithPendingIds.has(String(t._id))) continue; // Addition #3
      if (!enrollmentTakesSubject(enr, t.subjectId)) continue;
      if (enr.from > getWorkDateIST(t)) continue; // Late joiner optional -> excluded!
      const maxCents = toCents(getScoringMaxMarks(t));
      if (maxCents <= 0) continue;
      aMaxCents += maxCents;
      aCount += 1;
      const att = sAttMap.get(String(t._id));
      if (att && (att.status === 'submitted' || att.status === 'auto_submitted') && !att.notScored && att.gradingStatus !== 'pending' && att.score != null) {
        aEarnedCents += toCents(att.score);
      }
      // Missed or absent adds 0 to earned while keeping max in denominator!
    }
    assessmentEntries.push({
      studentId: sid,
      name: userNameMap.get(sid) || 'Student',
      percentage: aMaxCents > 0 ? Math.round((aEarnedCents / aMaxCents) * 10000) / 100 : null,
      eligibleCount: aCount,
    });

    // 2. Daily Quiz Board (separate!): missed/empty auto-submit = 0, optional excluded, + streak
    let qEarnedCents = 0;
    let qMaxCents = 0;
    let qCount = 0;
    const myEligibleQuizzes = [];
    for (const qz of closedDailyQuizzes) {
      if (testsWithPendingIds.has(String(qz._id))) continue; // Addition #3
      if (!enrollmentTakesSubject(enr, qz.subjectId)) continue;
      if (enr.from > getWorkDateIST(qz)) continue;
      const maxCents = toCents(getScoringMaxMarks(qz));
      if (maxCents <= 0) continue;
      qMaxCents += maxCents;
      qCount += 1;
      myEligibleQuizzes.push(qz);
      const att = sAttMap.get(String(qz._id));
      const isEmptyAuto =
        att?.status === 'auto_submitted' && !(att.answers || []).some((a) => isAnswerProvided(a));
      if (att && (att.status === 'submitted' || (att.status === 'auto_submitted' && !isEmptyAuto)) && !att.notScored && att.gradingStatus !== 'pending' && att.score != null) {
        qEarnedCents += toCents(att.score);
      }
    }
    // Include today's open quiz(zes) for streak calculation ONLY (never for score/rank!)
    const streakQuizzes = [
      ...myEligibleQuizzes,
      ...openDailyQuizzesToday.filter(
        (qz) => !myEligibleQuizzes.some((x) => String(x._id) === String(qz._id)) && enrollmentTakesSubject(enr, qz.subjectId) && enr.from <= getWorkDateIST(qz)
      ),
    ];
    const streak = computeStudentStreaksPure({
      dailyQuizzes: streakQuizzes,
      attemptsByTestId: sAttMap,
      todayIST,
      now,
    });
    if (targetStudentId && sid === targetStudentId) myStreak = streak;

    quizEntries.push({
      studentId: sid,
      name: userNameMap.get(sid) || 'Student',
      percentage: qMaxCents > 0 ? Math.round((qEarnedCents / qMaxCents) * 10000) / 100 : null,
      streak: streak.currentStreak,
      eligibleCount: qCount,
    });
  }

  const rankedAssessments = assignCompetitionRanks(assessmentEntries, 'percentage');
  const rankedQuizzes = assignCompetitionRanks(quizEntries, 'percentage');

  const viewerId = actor.role === 'student' || actor.role === 'parent' ? targetStudentId : null;
  const accuracyAttempts = targetStudentId
    ? finalizedAttempts.filter((a) => String(a.studentId) === targetStudentId)
    : finalizedAttempts;

  return {
    batch: { id: String(batch._id), name: batch.name, academicYear: batch.academicYear },
    streak: myStreak,
    assessmentBoard: formatLeaderboardRows(rankedAssessments, viewerId),
    quizBoard: formatLeaderboardRows(rankedQuizzes, viewerId),
    accuracy: computeAccuracyBreakdown({ closedTests, attempts: accuracyAttempts, subjectsMap }),
  };
}

/**
 * Full Report Card data across batch transfers for ONE student!
 * - Strictly ONLY CLOSED tests / daily quizzes / DPPs & PUBLISHED offline exams (Addition #6).
 * - ZERO per-test queries inside loops (bulk fetch!).
 */
export async function getReportCardData({ actor, studentId }) {
  const now = getNow();
  const todayIST = getTodayIST();

  let targetId = studentId ? String(studentId) : actor.role === 'student' ? String(actor._id) : null;
  if (actor.role === 'student' && targetId !== String(actor._id)) {
    throw new AppError('You can only download your own report card.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (actor.role === 'parent') {
    const kids = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id })
      .select('_id')
      .lean();
    if (!targetId && kids.length) targetId = String(kids[0]._id);
    if (!kids.some((k) => String(k._id) === targetId)) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  }
  if (!targetId) throw new AppError('studentId is required.', { statusCode: 400, code: 'VALIDATION_ERROR' });

  const student = await User.findOne({ _id: targetId, role: 'student' })
    .select('name username studentProfile.admissionNo')
    .lean();
  if (!student) throw new AppError('Student not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const enrollments = await Enrollment.find({ studentId: student._id })
    .sort({ from: 1 })
    .lean();
  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );

  if (actor.role === 'teacher') {
    const teachesStudent = await Batch.exists({
      _id: { $in: batchIds },
      status: 'active',
      'teaching.teacherId': actor._id,
    });
    if (!teachesStudent) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const [batches, subjects, tests, rawAttempts, attendanceRows] = await Promise.all([
    Batch.find({ _id: { $in: batchIds } }).select('_id name academicYear').lean(),
    Subject.find({}).select('_id name').lean(),
    Test.find({ batchIds: { $in: batchIds }, published: true }).sort({ opensAt: 1 }).lean(),
    Attempt.find({ studentId: student._id }).lean(),
    Attendance.find({ studentId: student._id }).select('subjectId status confirmed').lean(),
  ]);

  const bMap = new Map(batches.map((b) => [String(b._id), b]));
  const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
  const attByTest = new Map(rawAttempts.map((a) => [String(a.testId), a]));

  // Attendance percentage across ALL transfers (confirmed rows only!)
  const attBySubj = new Map();
  let attPresent = 0;
  let attTotal = 0;
  for (const r of attendanceRows) {
    if (r.confirmed === false) continue;
    attTotal += 1;
    if (r.status === 'present') attPresent += 1;
    const sid = String(r.subjectId);
    if (!attBySubj.has(sid)) attBySubj.set(sid, { name: sMap.get(sid) || 'Subject', present: 0, total: 0 });
    const entry = attBySubj.get(sid);
    entry.total += 1;
    if (r.status === 'present') entry.present += 1;
  }

  // Filter STRICTLY to closed / published tests (NEVER reveal open work — Addition #6!)
  const closedTests = tests.filter((t) => isTestClosedForScoring(t, now));
  const items = [];
  let quizEarnedCents = 0;
  let quizMaxCents = 0;
  let quizCount = 0;
  const dailyQuizzesForStreak = [];

  for (const t of closedTests) {
    const workDate = getWorkDateIST(t);
    const matchingEnr = enrollments.find(
      (e) =>
        (t.batchIds || []).some((bid) => String(bid) === String(e.batchId)) &&
        enrollmentTakesSubject(e, t.subjectId) &&
        (e.status === 'active' || (workDate >= e.from && (!e.to || workDate < e.to)))
    );
    const att = attByTest.get(String(t._id));
    if (!matchingEnr && !att) continue;
    const isOptional = Boolean(matchingEnr && matchingEnr.from > workDate);
    const effMax = getScoringMaxMarks(t);

    if (t.kind === 'daily') {
      dailyQuizzesForStreak.push(t);
      if (!isOptional && effMax > 0) {
        quizMaxCents += toCents(effMax);
        quizCount += 1;
        const emptyAuto =
          att?.status === 'auto_submitted' && !(att.answers || []).some((a) => isAnswerProvided(a));
        if (att && !emptyAuto && !att.notScored && att.gradingStatus !== 'pending' && att.score != null) {
          quizEarnedCents += toCents(att.score);
        }
      }
      continue;
    }

    let statusLabel = 'Missed';
    let scoreLabel = isOptional ? 'Optional' : '0';
    if (att) {
      if (att.status === 'absent') {
        statusLabel = 'Absent';
        scoreLabel = 'Absent';
      } else if (att.gradingStatus === 'pending') {
        statusLabel = 'Marking pending';
        scoreLabel = 'Marking pending';
      } else if (att.notScored) {
        statusLabel = 'Not scored';
        scoreLabel = 'Not scored';
      } else if (att.status === 'submitted' || att.status === 'auto_submitted') {
        statusLabel = att.status === 'auto_submitted' ? 'Auto-submitted' : 'Submitted';
        scoreLabel = `${att.score} / ${effMax}`;
      }
    } else if (isOptional) {
      statusLabel = 'Optional';
    }

    items.push({
      kind: t.kind,
      title: t.title,
      subjectName: sMap.get(String(t.subjectId)) || 'Subject',
      batchName: bMap.get(String(att?.batchId || matchingEnr?.batchId || ''))?.name || '',
      date: workDate,
      status: statusLabel,
      scoreLabel,
    });
  }

  const streak = computeStudentStreaksPure({
    dailyQuizzes: dailyQuizzesForStreak,
    attemptsByTestId: attByTest,
    todayIST,
    now,
  });

  return {
    generatedAt: now.toISOString(),
    student: {
      name: student.name,
      admissionNo: student.studentProfile?.admissionNo || student.username,
    },
    batchHistory: enrollments.map((e) => ({
      batchName: bMap.get(String(e.batchId))?.name || 'Batch',
      academicYear: e.academicYear,
      status: e.status,
      from: e.from,
      to: e.to || 'Present',
    })),
    attendance: {
      overallPercent: attTotal > 0 ? Math.round((attPresent / attTotal) * 100) : null,
      present: attPresent,
      total: attTotal,
      subjects: [...attBySubj.values()].map((s) => ({
        ...s,
        percent: s.total > 0 ? Math.round((s.present / s.total) * 100) : null,
      })),
    },
    assessments: items,
    dailyQuizSummary: {
      totalClosed: quizCount,
      percentage: quizMaxCents > 0 ? Math.round((quizEarnedCents / quizMaxCents) * 10000) / 100 : null,
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
    },
  };
}
