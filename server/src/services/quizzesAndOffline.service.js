import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Event } from '../models/Event.js';
import { Lecture } from '../models/Lecture.js';
import { Question } from '../models/Question.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { Attempt } from '../models/Attempt.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import {
  addDaysIST,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../utils/clock.js';
import { toISTDateString } from '../utils/date.js';
import { hasAtMostTwoDecimals } from '../utils/zipCheck.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { getInstituteSettings } from './settings.service.js';
import { fromCents, toCents } from './tests.service.js';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function enrollmentActiveOnDate(enrollment, dateStr) {
  if (!enrollment?.from || enrollment.from > dateStr) return false;
  if (enrollment.to && dateStr >= enrollment.to) return false;
  return true;
}

function pickRandomItems(arr, count) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, count);
}

async function assertTeacherTeachesSubjectInBatch(actor, batch, subjectId) {
  if (!batch) throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'admin') return;
  if (actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const ok =
    batch.status === 'active' &&
    (batch.teaching || []).some(
      (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(subjectId)
    );
  if (!ok) {
    throw new AppError('You do not currently teach this subject in this active batch.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

async function isHolidayForBatchOnDate(batchId, dateIST) {
  return Boolean(
    await Event.exists({
      blocksClasses: true,
      fromDate: { $lte: dateIST },
      toDate: { $gte: dateIST },
      $or: [{ batchIds: { $size: 0 } }, { batchIds: batchId }],
    })
  );
}

async function getCoveredTopicIds(batch, subjectId) {
  const ids = new Set();
  for (const pc of batch.previouslyCovered || []) {
    if (String(pc.subjectId) === String(subjectId) && pc.topicId) {
      ids.add(String(pc.topicId));
    }
  }
  const lectures = await Lecture.find({
    batchId: batch._id,
    subjectId,
    kind: { $ne: 'video' },
    coverageLogged: true,
  })
    .select('topics.topicId')
    .lean();
  for (const l of lectures) {
    for (const t of l.topics || []) {
      if (t?.topicId) ids.add(String(t.topicId));
    }
  }
  return [...ids];
}

/**
 * Enable/disable automatic daily quiz for a (batch, subject).
 * Turning it off NEVER deletes a quiz that already has attempts (Addition #3)!
 */
export async function upsertAutoDailyQuizConfig({ actor, batchId, data }) {
  const batch = await Batch.findById(batchId).lean();
  await assertTeacherTeachesSubjectInBatch(actor, batch, data.subjectId);
  if (batch.status !== 'active') {
    throw new AppError('Cannot configure auto quiz for an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const nextEntry = {
    subjectId: new mongoose.Types.ObjectId(data.subjectId),
    enabled: Boolean(data.enabled),
    questionCount: Math.max(1, Math.min(20, Number(data.questionCount || 5))),
    avoidRepeatDays: Math.max(0, Math.min(60, Number(data.avoidRepeatDays ?? 7))),
    difficulty: data.difficulty || 'any',
    updatedBy: actor._id,
    updatedAt: getNow(),
  };

  const currentList = (batch.autoDailyQuiz || []).filter(
    (c) => String(c.subjectId) !== String(data.subjectId)
  );
  currentList.push(nextEntry);

  await Batch.updateOne({ _id: batch._id }, { $set: { autoDailyQuiz: currentList } });

  await recordActivity({
    actorId: actor._id,
    action: 'batch.auto_daily_quiz',
    entity: 'batches',
    entityId: batch._id,
    after: {
      subjectId: String(data.subjectId),
      enabled: nextEntry.enabled,
      questionCount: nextEntry.questionCount,
      avoidRepeatDays: nextEntry.avoidRepeatDays,
      difficulty: nextEntry.difficulty,
    },
  });

  return nextEntry;
}

/**
 * Auto-generates daily quizzes for `targetDateIST` (defaults to today IST).
 * Rules honored:
 * - Addition #2: NEVER creates for past dates, archived batches, or batches with no active students.
 * - Uses `settings.dailyQuizDurationMin` (default 10 minutes).
 * - Skips holidays / blocking events.
 * - Never duplicates (partial unique index `{ batchIds: 1, subjectId: 1, date: 1 }`).
 * - Strictly avoids recent repeats (`avoidRepeatDays`); if fewer than `questionCount` fresh questions exist, skips & notifies teacher once.
 */
export async function ensureAutoDailyQuizzesForDate(targetDateIST = getTodayIST()) {
  const todayIST = getTodayIST();
  const now = getNow();
  // Addition #2: NEVER create auto quizzes for past dates!
  if (!targetDateIST || targetDateIST < todayIST) {
    return { date: targetDateIST, created: 0, skipped: 0, reason: 'past_date' };
  }

  const settings = await getInstituteSettings();
  const defaultDur = settings.dailyQuizDurationMin || 10;

  const batches = await Batch.find({
    status: 'active',
    'autoDailyQuiz.enabled': true,
  })
    .select('_id name teaching previouslyCovered autoDailyQuiz status')
    .lean();

  if (!batches.length) return { date: targetDateIST, created: 0, skipped: 0 };

  let created = 0;
  let skipped = 0;

  const closesAt = istMinutesToUTC(addDaysIST(targetDateIST, 1), 0); // IST midnight end of day
  const openStart = istMinutesToUTC(targetDateIST, 0);
  const opensAt = now > openStart && now < closesAt ? now : openStart;
  const remainingMin = Math.floor((closesAt.getTime() - opensAt.getTime()) / 60_000);
  if (remainingMin < 1) {
    return { date: targetDateIST, created: 0, skipped: 0, reason: 'day_ending' };
  }
  const durationMin = Math.max(1, Math.min(defaultDur, remainingMin));

  for (const batch of batches) {
    const enabledConfigs = (batch.autoDailyQuiz || []).filter((c) => c.enabled);
    if (!enabledConfigs.length) continue;

    // Holiday check once per batch
    if (await isHolidayForBatchOnDate(batch._id, targetDateIST)) {
      skipped += enabledConfigs.length;
      continue;
    }

    const activeEnrollments = await Enrollment.find({
      batchId: batch._id,
      status: 'active',
    })
      .select('studentId subjectIds')
      .lean();

    for (const cfg of enabledConfigs) {
      const subjectId = String(cfg.subjectId);
      const teaching = (batch.teaching || []).find((t) => String(t.subjectId) === subjectId);
      if (!teaching) {
        skipped += 1;
        continue;
      }

      // Addition #2: skip if batch has zero active students taking this subject!
      const takingStudents = activeEnrollments.filter((e) => enrollmentTakesSubject(e, subjectId));
      if (!takingStudents.length) {
        skipped += 1;
        continue;
      }

      // Already exists for (batch, subject, date)? Skip cleanly!
      const exists = await Test.exists({
        kind: 'daily',
        batchIds: batch._id,
        subjectId: cfg.subjectId,
        date: targetDateIST,
      });
      if (exists) continue;

      const coveredTopicIds = await getCoveredTopicIds(batch, subjectId);
      const recentCutoff = addDaysIST(targetDateIST, -(cfg.avoidRepeatDays ?? 7));
      const recentQuizzes =
        cfg.avoidRepeatDays > 0
          ? await Test.find({
              kind: 'daily',
              batchIds: batch._id,
              subjectId: cfg.subjectId,
              date: { $gte: recentCutoff, $lt: targetDateIST },
            })
              .select('items.questionId')
              .lean()
          : [];
      const recentQIds = recentQuizzes.flatMap((q) => (q.items || []).map((i) => i.questionId));

      const qFilter = {
        subjectId: cfg.subjectId,
        type: { $ne: 'descriptive' }, // Addition #8
        status: 'active',
        approved: true,
        ...(coveredTopicIds.length
          ? { topicId: { $in: coveredTopicIds.map((id) => new mongoose.Types.ObjectId(id)) } }
          : { _id: { $in: [] } }),
        ...(recentQIds.length ? { _id: { $nin: recentQIds } } : {}),
        ...(cfg.difficulty && cfg.difficulty !== 'any' ? { difficulty: cfg.difficulty } : {}),
      };

      const freshQuestions = await Question.find(qFilter).select('_id').lean();
      if (freshQuestions.length < cfg.questionCount) {
        skipped += 1;
        const subj = await Subject.findById(cfg.subjectId).select('name').lean();
        await notifyUserWithPrefs({
          userId: teaching.teacherId,
          type: 'auto_quiz_skipped',
          title: `Daily quiz skipped: ${batch.name} (${subj?.name || 'Subject'})`,
          body: `Needed ${cfg.questionCount} fresh question(s) from covered topics without recent repeats, found ${freshQuestions.length}.`,
          link: '/teacher/questions',
          dedupeKey: `auto_quiz_skip:${batch._id}:${subjectId}:${targetDateIST}`,
        });
        continue;
      }

      const chosen = pickRandomItems(freshQuestions, cfg.questionCount);
      const items = chosen.map((q) => ({ questionId: q._id, marks: 1, voided: false, voidReason: '' }));
      const subj = await Subject.findById(cfg.subjectId).select('name').lean();

      try {
        await Test.create({
          kind: 'daily',
          title: `Daily Quiz: ${subj?.name || 'Quiz'} (${targetDateIST})`,
          batchIds: [batch._id],
          subjectId: cfg.subjectId,
          date: targetDateIST,
          items,
          maxMarks: items.length,
          opensAt,
          closesAt,
          durationMin,
          negativeMarks: 0,
          shuffle: true,
          published: true,
          isAutoGenerated: true,
          createdBy: teaching.teacherId,
        });
        created += 1;
      } catch (err) {
        if (err?.code !== 11000) throw err; // Safe against concurrent cron + lazy read!
      }
    }
  }

  return { date: targetDateIST, created, skipped };
}

/**
 * Manual Daily Quiz for one batch + subject + IST date (closes at IST midnight).
 */
export async function createManualDailyQuiz({ actor, data }) {
  const batch = await Batch.findById(data.batchId).lean();
  await assertTeacherTeachesSubjectInBatch(actor, batch, data.subjectId);
  if (batch.status !== 'active') {
    throw new AppError('Batch is archived.', { statusCode: 400, code: 'BATCH_ARCHIVED' });
  }

  const targetDate = data.date || getTodayIST();
  const closesAt = istMinutesToUTC(addDaysIST(targetDate, 1), 0);
  const openStart = istMinutesToUTC(targetDate, 0);
  const now = getNow();
  const opensAt = targetDate === getTodayIST() && now > openStart ? now : openStart;
  const remainingMin = Math.floor((closesAt.getTime() - opensAt.getTime()) / 60_000);
  if (remainingMin < 1) {
    throw new AppError('Too close to IST midnight to create a daily quiz for today.', {
      statusCode: 400,
      code: 'WINDOW_TOO_SHORT',
    });
  }

  const settings = await getInstituteSettings();
  const requestedDur = Number(data.durationMin || settings.dailyQuizDurationMin || 10);
  const durationMin = Math.max(1, Math.min(requestedDur, remainingMin));

  const qIds = [...new Set((data.items || []).map((i) => String(i.questionId)))];
  if (!qIds.length) {
    throw new AppError('Select at least one question.', { statusCode: 400, code: 'EMPTY_TEST' });
  }
  const questions = await Question.find({
    _id: { $in: qIds },
    subjectId: data.subjectId,
    status: 'active',
    approved: true,
  })
    .select('_id type')
    .lean();
  if (questions.length !== qIds.length) {
    throw new AppError(
      'All questions must be active, approved, and belong to this subject.',
      { statusCode: 400, code: 'INVALID_QUESTION' }
    );
  }
  if (questions.some((q) => q.type === 'descriptive')) {
    throw new AppError(
      'Descriptive questions cannot be added to daily quizzes.',
      { statusCode: 400, code: 'DESCRIPTIVE_NOT_ALLOWED' }
    );
  }

  let totalCents = 0;
  const builtItems = data.items.map((it) => {
    const mCents = toCents(it.marks || 1);
    totalCents += mCents;
    return { questionId: new mongoose.Types.ObjectId(it.questionId), marks: fromCents(mCents), voided: false };
  });

  const subj = await Subject.findById(data.subjectId).select('name').lean();
  try {
    const created = await Test.create({
      kind: 'daily',
      title: String(data.title || '').trim() || `Daily Quiz: ${subj?.name || 'Quiz'} (${targetDate})`,
      batchIds: [batch._id],
      subjectId: new mongoose.Types.ObjectId(data.subjectId),
      date: targetDate,
      items: builtItems,
      maxMarks: fromCents(totalCents),
      opensAt,
      closesAt,
      durationMin,
      negativeMarks: fromCents(toCents(data.negativeMarks || 0)),
      shuffle: data.shuffle !== false,
      published: true,
      isAutoGenerated: false,
      createdBy: actor._id,
    });
    return { id: String(created._id), ...created.toObject(), _id: undefined };
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('A daily quiz already exists for this batch, subject, and date.', {
        statusCode: 409,
        code: 'DUPLICATE_DAILY_QUIZ',
      });
    }
    throw err;
  }
}

/**
 * Untimed DPP created directly from today's logged lecture topics (one-step!).
 * Addition #5: warns before creating a second DPP for the same (batch, subject, day); default close +3 days.
 */
export async function createDppFromTodayLectures({ actor, data }) {
  const batch = await Batch.findById(data.batchId).lean();
  await assertTeacherTeachesSubjectInBatch(actor, batch, data.subjectId);
  const todayIST = getTodayIST();

  if (!data.confirmDuplicate) {
    const dupExists = await Test.exists({
      kind: 'dpp',
      batchIds: batch._id,
      subjectId: data.subjectId,
      date: todayIST,
    });
    if (dupExists) {
      throw new AppError(
        'A DPP already exists for this batch and subject today. Confirm to create a second one.',
        { statusCode: 409, code: 'DUPLICATE_DPP_TODAY' }
      );
    }
  }

  const todayLectures = await Lecture.find({
    batchId: batch._id,
    subjectId: data.subjectId,
    date: todayIST,
    kind: { $ne: 'video' },
    coverageLogged: true,
  })
    .select('topics.topicId')
    .lean();

  const topicIds = [
    ...new Set(
      todayLectures.flatMap((l) => (l.topics || []).map((t) => String(t.topicId))).filter(Boolean)
    ),
  ];
  if (!topicIds.length) {
    throw new AppError(
      'No topics have been logged in today\'s lectures for this batch and subject.',
      { statusCode: 400, code: 'NO_TOPICS_LOGGED_TODAY' }
    );
  }

  const pool = await Question.find({
    subjectId: data.subjectId,
    topicId: { $in: topicIds.map((id) => new mongoose.Types.ObjectId(id)) },
    type: { $ne: 'descriptive' }, // Addition #8
    status: 'active',
    approved: true,
  })
    .select('_id')
    .lean();
  if (!pool.length) {
    throw new AppError('No active questions found for today\'s logged topics.', {
      statusCode: 400,
      code: 'NO_QUESTIONS_AVAILABLE',
    });
  }

  const maxCount = Math.max(1, Math.min(pool.length, Number(data.questionCount || 10)));
  const chosen = pickRandomItems(pool, maxCount);
  const items = chosen.map((q) => ({ questionId: q._id, marks: 1, voided: false }));

  const now = getNow();
  // Addition #5: default closing in 3 days!
  const closesAt = data.closesAt
    ? new Date(data.closesAt)
    : istMinutesToUTC(addDaysIST(todayIST, 3), 23 * 60 + 59);
  if (Number.isNaN(closesAt.getTime()) || closesAt <= now) {
    throw new AppError('Closing time must be in the future.', {
      statusCode: 400,
      code: 'INVALID_WINDOW',
    });
  }

  const subj = await Subject.findById(data.subjectId).select('name').lean();
  const created = await Test.create({
    kind: 'dpp',
    title: String(data.title || '').trim() || `DPP: ${subj?.name || 'Practice'} (${todayIST})`,
    batchIds: [batch._id],
    subjectId: new mongoose.Types.ObjectId(data.subjectId),
    date: todayIST,
    items,
    maxMarks: items.length,
    opensAt: now,
    closesAt,
    durationMin: null, // Untimed!
    negativeMarks: 0,
    shuffle: Boolean(data.shuffle),
    published: true,
    createdBy: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'dpp.create_from_today',
    entity: 'tests',
    entityId: created._id,
    after: { batchId: String(batch._id), subjectId: String(data.subjectId), questionCount: items.length },
  });

  return { id: String(created._id), ...created.toObject(), _id: undefined };
}

/**
 * Offline exam (draft then publish).
 */
export async function createOfflineExam({ actor, data }) {
  const uniqBatchIds = [...new Set((data.batchIds || []).map(String))];
  const batches = await Batch.find({ _id: { $in: uniqBatchIds } }).select('name courseId status teaching').lean();
  if (batches.length !== uniqBatchIds.length) {
    throw new AppError('One or more batches not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const subj = await Subject.findById(data.subjectId).select('name courseId status').lean();
  if (!subj || subj.status !== 'active') {
    throw new AppError('Active subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  for (const b of batches) {
    if (String(b.courseId) !== String(subj.courseId)) {
      throw new AppError(`Batch "${b.name}" does not belong to this subject's course.`, {
        statusCode: 400,
        code: 'COURSE_MISMATCH',
      });
    }
    await assertTeacherTeachesSubjectInBatch(actor, b, data.subjectId);
  }

  const maxMarks = Number(data.maxMarks);
  if (!Number.isFinite(maxMarks) || maxMarks <= 0 || !hasAtMostTwoDecimals(maxMarks)) {
    throw new AppError('Maximum marks must be greater than 0 with at most 2 decimals.', {
      statusCode: 400,
      code: 'INVALID_MARKS',
    });
  }
  const examDate = data.date || getTodayIST();
  const examStart = istMinutesToUTC(examDate, 0);

  const created = await Test.create({
    kind: 'offline',
    title: String(data.title || '').trim(),
    batchIds: uniqBatchIds.map((id) => new mongoose.Types.ObjectId(id)),
    subjectId: subj._id,
    date: examDate,
    items: [],
    maxMarks: fromCents(toCents(maxMarks)),
    opensAt: examStart,
    closesAt: examStart,
    durationMin: null,
    negativeMarks: 0,
    shuffle: false,
    published: false, // Draft first!
    createdBy: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'offline_exam.create',
    entity: 'tests',
    entityId: created._id,
    after: { title: created.title, maxMarks: created.maxMarks, date: examDate },
  });

  return { id: String(created._id), ...created.toObject(), _id: undefined };
}

/**
 * Computes roster for an offline exam: students enrolled on `test.date` (`[from, to)`) taking `subjectId`,
 * PLUS any student who already has an attempt row on this exam.
 */
async function getOfflineExamRoster(test) {
  const [enrs, existingAtts] = await Promise.all([
    Enrollment.find({ batchId: { $in: test.batchIds || [] }, from: { $lte: test.date } })
      .select('studentId batchId from to subjectIds')
      .lean(),
    Attempt.find({ testId: test._id }).lean(),
  ]);

  const activeOnDay = new Map();
  for (const e of enrs) {
    if (enrollmentActiveOnDate(e, test.date) && enrollmentTakesSubject(e, test.subjectId)) {
      activeOnDay.set(String(e.studentId), e);
    }
  }
  const attMap = new Map(existingAtts.map((a) => [String(a.studentId), a]));
  const allIds = [...new Set([...activeOnDay.keys(), ...attMap.keys()])];
  const users = allIds.length
    ? await User.find({ _id: { $in: allIds } }).select('name studentProfile.admissionNo studentProfile.parentIds').lean()
    : [];
  const uMap = new Map(users.map((u) => [String(u._id), u]));

  return { allIds, activeOnDay, attMap, uMap };
}

/**
 * Saves offline exam marks / absent rows (up to 2 decimals).
 * Editing AFTER publish notifies ONLY students (and linked parents) whose result changed!
 */
export async function saveOfflineExamResults({ actor, testId, entries = [], maxMarks }) {
  const test = await Test.findById(testId).lean();
  if (!test || test.kind !== 'offline') {
    throw new AppError('Offline exam not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  for (const bid of test.batchIds || []) {
    const b = await Batch.findById(bid).lean();
    await assertTeacherTeachesSubjectInBatch(actor, b, test.subjectId);
  }

  const { allIds, activeOnDay, attMap, uMap } = await getOfflineExamRoster(test);
  const rosterSet = new Set(allIds);

  // Addition #1: maxMarks cannot drop below highest entered score!
  let nextMaxMarks = test.maxMarks;
  if (maxMarks !== undefined) {
    const m = Number(maxMarks);
    if (!Number.isFinite(m) || m <= 0 || !hasAtMostTwoDecimals(m)) {
      throw new AppError('Maximum marks must be > 0 with at most 2 decimals.', {
        statusCode: 400,
        code: 'INVALID_MARKS',
      });
    }
    const existingScores = [...attMap.values()]
      .filter((a) => a.status === 'submitted' && a.score != null)
      .map((a) => a.score);
    const incomingScores = entries
      .filter((e) => !e.absent && e.score != null)
      .map((e) => Number(e.score));
    const maxEntered = Math.max(0, ...existingScores, ...incomingScores);
    if (toCents(m) < toCents(maxEntered)) {
      throw new AppError(`Maximum marks cannot drop below highest entered score (${maxEntered}).`, {
        statusCode: 409,
        code: 'MAX_MARKS_BELOW_ENTERED',
      });
    }
    nextMaxMarks = fromCents(toCents(m));
  }

  const now = getNow();
  const changedStudents = [];
  const nextEditVer = (test.editVersion || 0) + 1;

  for (const entry of entries) {
    const sid = String(entry.studentId);
    if (!rosterSet.has(sid)) {
      throw new AppError('One or more students are not on this exam roster.', {
        statusCode: 400,
        code: 'STUDENT_NOT_IN_ROSTER',
      });
    }
    const isAbsent = Boolean(entry.absent);
    let score = null;
    if (!isAbsent) {
      const s = Number(entry.score);
      if (!Number.isFinite(s) || s < 0 || !hasAtMostTwoDecimals(s)) {
        throw new AppError('Marks must be 0 or greater with at most 2 decimals.', {
          statusCode: 400,
          code: 'INVALID_MARKS',
        });
      }
      if (toCents(s) > toCents(nextMaxMarks)) {
        throw new AppError(`Marks cannot exceed maximum marks (${nextMaxMarks}).`, {
          statusCode: 400,
          code: 'MARKS_EXCEED_MAX',
        });
      }
      score = fromCents(toCents(s));
    }

    const status = isAbsent ? 'absent' : 'submitted';
    const prev = attMap.get(sid);
    const batchId = prev?.batchId || activeOnDay.get(sid)?.batchId || test.batchIds[0];

    const changed = !prev || prev.status !== status || prev.score !== score;

    await Attempt.findOneAndUpdate(
      { testId: test._id, studentId: sid },
      {
        $set: {
          batchId,
          status,
          score,
          notScored: false,
          submittedAt: now,
        },
        $setOnInsert: { testId: test._id, studentId: sid, answers: [] },
      },
      { upsert: true }
    );

    if (test.published && changed) {
      changedStudents.push({ sid, prev, status, score });
    }
  }

  await Test.updateOne(
    { _id: test._id },
    { $set: { maxMarks: nextMaxMarks }, $inc: { editVersion: 1 } }
  );

  // Notify ONLY affected students (& their linked parents) after publishing!
  if (test.published && changedStudents.length > 0) {
    for (const c of changedStudents) {
      const u = uMap.get(c.sid);
      const label = c.status === 'absent' ? 'Absent' : `${c.score}/${nextMaxMarks}`;
      await notifyUserWithPrefs({
        userId: c.sid,
        type: 'offline_exam_updated',
        title: `Marks updated: ${test.title}`,
        body: `Your recorded result is now ${label}.`,
        link: '/student/tests',
        dedupeKey: `offline_upd:${test._id}:v${nextEditVer}:${c.sid}`,
      });
      for (const pid of u?.studentProfile?.parentIds || []) {
        await notifyUserWithPrefs({
          userId: pid,
          type: 'offline_exam_updated',
          title: `Marks updated: ${test.title}`,
          body: `${u?.name || 'Your child'}'s result is now ${label}.`,
          link: '/parent/tests',
          dedupeKey: `offline_upd:${test._id}:v${nextEditVer}:${pid}:${c.sid}`,
        });
      }
    }
  }

  await recordActivity({
    actorId: actor._id,
    action: 'offline_exam.save_results',
    entity: 'tests',
    entityId: test._id,
    after: { count: entries.length, published: test.published, changedCount: changedStudents.length },
  });

  return {
    testId: String(test._id),
    maxMarks: nextMaxMarks,
    savedCount: entries.length,
    notifiedCount: test.published ? changedStudents.length : 0,
  };
}

/**
 * Addition #1: Publish offline exam ONLY when EVERY student on the roster has marks or Absent!
 */
export async function publishOfflineExam({ actor, testId }) {
  const test = await Test.findById(testId).lean();
  if (!test || test.kind !== 'offline') {
    throw new AppError('Offline exam not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  for (const bid of test.batchIds || []) {
    const b = await Batch.findById(bid).lean();
    await assertTeacherTeachesSubjectInBatch(actor, b, test.subjectId);
  }
  if (test.published) {
    return { id: String(test._id), published: true };
  }

  const { allIds, attMap, uMap } = await getOfflineExamRoster(test);
  if (!allIds.length) {
    throw new AppError('No students found on this exam roster.', {
      statusCode: 400,
      code: 'EMPTY_ROSTER',
    });
  }
  const missing = allIds.filter((sid) => {
    const att = attMap.get(sid);
    return !att || !['submitted', 'absent'].includes(att.status);
  });
  if (missing.length > 0) {
    throw new AppError(
      `Cannot publish yet: ${missing.length} student(s) still need marks or Absent recorded.`,
      { statusCode: 400, code: 'INCOMPLETE_OFFLINE_MARKS' }
    );
  }

  await Test.updateOne({ _id: test._id }, { $set: { published: true } });

  for (const sid of allIds) {
    const att = attMap.get(sid);
    const u = uMap.get(sid);
    const label = att.status === 'absent' ? 'Absent' : `${att.score}/${test.maxMarks}`;
    await notifyUserWithPrefs({
      userId: sid,
      type: 'offline_exam_published',
      title: `Result published: ${test.title}`,
      body: `Your result: ${label}.`,
      link: '/student/tests',
      dedupeKey: `offline_pub:${test._id}:${sid}`,
    });
    for (const pid of u?.studentProfile?.parentIds || []) {
      await notifyUserWithPrefs({
        userId: pid,
        type: 'offline_exam_published',
        title: `Result published: ${test.title}`,
        body: `${u?.name || 'Your child'}'s result: ${label}.`,
        link: '/parent/tests',
        dedupeKey: `offline_pub:${test._id}:${pid}:${sid}`,
      });
    }
  }

  await recordActivity({
    actorId: actor._id,
    action: 'offline_exam.publish',
    entity: 'tests',
    entityId: test._id,
    after: { published: true, studentCount: allIds.length },
  });

  return { id: String(test._id), published: true, notifiedStudents: allIds.length };
}
