import mongoose from 'mongoose';
import { Attempt } from '../models/Attempt.js';
import { Batch } from '../models/Batch.js';
import { Doubt } from '../models/Doubt.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Material } from '../models/Material.js';
import { Question } from '../models/Question.js';
import { RevisionItem } from '../models/RevisionItem.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';

export const REVISION_INTERVAL_DAYS = [2, 4, 7, 15];
export const MIN_REVISION_QUESTIONS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

/**
 * Pure spaced-repetition step helper:
 *  - level 0 -> 2d, 1 -> 4d, 2 -> 7d, 3 -> 15d, then mastered=true
 *  - wrong resets to level=0, nextRevisionAt = now + 2 days
 */
export function computeNextRevisionState({ level = 0, passed, now = getNow() }) {
  if (!passed) {
    return {
      level: 0,
      mastered: false,
      lastResult: 'wrong',
      lastReviewedAt: now,
      nextRevisionAt: addDays(now, REVISION_INTERVAL_DAYS[0]),
    };
  }
  const nextLevel = level + 1;
  if (nextLevel >= REVISION_INTERVAL_DAYS.length) {
    return {
      level: REVISION_INTERVAL_DAYS.length,
      mastered: true,
      lastResult: 'mastered',
      lastReviewedAt: now,
      nextRevisionAt: null,
    };
  }
  return {
    level: nextLevel,
    mastered: false,
    lastResult: 'correct',
    lastReviewedAt: now,
    nextRevisionAt: addDays(now, REVISION_INTERVAL_DAYS[nextLevel]),
  };
}

/**
 * Recomputes weak topic counts (`wrongCount` from CLOSED non-revision/non-offline tests,
 * excluding voided items; `doubtCount` from doubts with `topicId`) for one student.
 * Handles regrade and voiding accurately: if both counts drop to 0 and item was never reviewed, removes it.
 * Newly weak topics are ALWAYS first due after 2 days (no "Practice now").
 */
export async function syncStudentRevisionItems(studentId, now = getNow()) {
  const activeEnr = await Enrollment.findOne({ studentId, status: 'active' })
    .select('batchId subjectIds')
    .lean();
  const fallbackBatchId = activeEnr?.batchId || null;

  const [attempts, doubts, existingItems] = await Promise.all([
    Attempt.find({
      studentId,
      status: { $in: ['submitted', 'auto_submitted'] },
      gradingStatus: { $ne: 'pending' }, // FE5: never pull weak-topic signals from pending attempts!
    }).lean(),
    Doubt.find({
      studentId,
      topicId: { $ne: null },
    })
      .select('batchId subjectId topicId')
      .lean(),
    RevisionItem.find({ studentId }).lean(),
  ]);

  const testIds = [...new Set(attempts.map((a) => String(a.testId)))];
  const tests = testIds.length
    ? await Test.find({
        _id: { $in: testIds },
        published: true,
        kind: { $in: ['test', 'daily', 'dpp'] },
        closesAt: { $lte: now }, // STRICTLY closed tests only!
      })
        .select('_id subjectId batchIds items')
        .lean()
    : [];
  const closedTestMap = new Map(tests.map((t) => [String(t._id), t]));

  const signals = new Map(); // topicId -> { topicId, subjectId, batchId, wrongCount, doubtCount }
  const ensure = (topicId, subjectId, batchId) => {
    const key = String(topicId);
    if (!signals.has(key)) {
      signals.set(key, {
        topicId: new mongoose.Types.ObjectId(topicId),
        subjectId: new mongoose.Types.ObjectId(subjectId),
        batchId: batchId ? new mongoose.Types.ObjectId(batchId) : fallbackBatchId,
        wrongCount: 0,
        doubtCount: 0,
      });
    }
    return signals.get(key);
  };

  for (const att of attempts) {
    const test = closedTestMap.get(String(att.testId));
    if (!test) continue;
    const voidedQIds = new Set(
      (test.items || []).filter((it) => it.voided).map((it) => String(it.questionId))
    );
    for (const ans of att.answers || []) {
      if (!ans.topicId) continue;
      if (voidedQIds.has(String(ans.questionId))) continue; // voided questions excluded!
      if (ans.isCorrect === false) {
        const entry = ensure(ans.topicId, test.subjectId, att.batchId || test.batchIds?.[0]);
        entry.wrongCount += 1;
      }
    }
  }

  for (const d of doubts) {
    if (!d.topicId) continue;
    const entry = ensure(d.topicId, d.subjectId, d.batchId);
    entry.doubtCount += 1;
  }

  const existingByTopic = new Map(existingItems.map((it) => [String(it.topicId), it]));

  // Upsert all active signal topics
  for (const [tKey, sig] of signals.entries()) {
    if (!sig.batchId) continue;
    const prev = existingByTopic.get(tKey);
    if (!prev) {
      await RevisionItem.create({
        studentId,
        batchId: sig.batchId,
        subjectId: sig.subjectId,
        topicId: sig.topicId,
        wrongCount: sig.wrongCount,
        doubtCount: sig.doubtCount,
        level: 0,
        mastered: false,
        lastResult: 'pending',
        // First due after 2 days (no "Practice now")
        nextRevisionAt: addDays(now, REVISION_INTERVAL_DAYS[0]),
      }).catch((err) => {
        if (err?.code !== 11000) throw err;
      });
    } else {
      const updates = {
        batchId: fallbackBatchId || prev.batchId,
        subjectId: sig.subjectId,
        wrongCount: sig.wrongCount,
        doubtCount: sig.doubtCount,
      };
      // If wrongCount increased after a previously mastered state (new closed test), reopen at +2 days.
      if (prev.mastered && sig.wrongCount > prev.wrongCount) {
        updates.level = 0;
        updates.mastered = false;
        updates.lastResult = 'pending';
        updates.nextRevisionAt = addDays(now, REVISION_INTERVAL_DAYS[0]);
      }
      await RevisionItem.updateOne({ _id: prev._id }, { $set: updates });
    }
  }

  // Regrade / voiding cleanup: if a topic no longer has ANY wrong answers or doubts, remove or zero it
  for (const [tKey, prev] of existingByTopic.entries()) {
    if (!signals.has(tKey)) {
      if (!prev.lastReviewedAt) {
        await RevisionItem.deleteOne({ _id: prev._id });
      } else {
        await RevisionItem.updateOne(
          { _id: prev._id },
          { $set: { wrongCount: 0, doubtCount: 0 } }
        );
      }
    }
  }
}

/**
 * Called after a `kind: 'revision'` attempt is submitted.
 * Aggregates correctness per topicId in that attempt and updates RevisionItem spacing.
 */
export async function applyRevisionAttemptResults({ test, attempt, now = getNow() }) {
  if (!test || test.kind !== 'revision' || !attempt) return;
  const byTopic = new Map();
  for (const ans of attempt.answers || []) {
    if (!ans.topicId) continue;
    const key = String(ans.topicId);
    const cur = byTopic.get(key) || { total: 0, correct: 0 };
    cur.total += 1;
    if (ans.isCorrect === true) cur.correct += 1;
    byTopic.set(key, cur);
  }
  for (const [topicId, stats] of byTopic.entries()) {
    const item = await RevisionItem.findOne({ studentId: attempt.studentId, topicId }).lean();
    if (!item) continue;
    // All answered questions for the topic must be correct to advance its spacing level.
    const passed = stats.total > 0 && stats.correct === stats.total;
    const next = computeNextRevisionState({ level: item.level, passed, now });
    await RevisionItem.updateOne({ _id: item._id }, { $set: next });
  }
}

/**
 * Returns IDs of ALL questions inside ANY draft (`published: false`) OR unclosed (`closesAt > now`)
 * test eligible for the student's batch(es).
 */
async function getBlockedDraftOrUnclosedQuestionIdsForStudent(studentId, now = getNow()) {
  const enrs = await Enrollment.find({ studentId, status: 'active' }).select('batchId').lean();
  const batchIds = enrs.map((e) => e.batchId);
  if (!batchIds.length) return new Set();

  const tests = await Test.find({
    batchIds: { $in: batchIds },
    kind: { $in: ['test', 'daily', 'dpp'] },
    $or: [{ published: false }, { closesAt: { $gt: now } }],
  })
    .select('items.questionId')
    .lean();

  const blocked = new Set();
  for (const t of tests) {
    for (const it of t.items || []) {
      if (it.questionId) blocked.add(String(it.questionId));
    }
  }
  return blocked;
}

async function loadStudyResourcesForTopics(studentId, topicIds) {
  const enr = await Enrollment.findOne({ studentId, status: 'active' }).select('batchId').lean();
  if (!enr || !topicIds.length) return { materials: [], recordings: [] };
  const tObjIds = topicIds.map((id) => new mongoose.Types.ObjectId(id));

  const [materials, lectures] = await Promise.all([
    Material.find({
      batchIds: enr.batchId,
      hidden: { $ne: true },
      topicId: { $in: tObjIds },
    })
      .select('_id title kind subjectId topicId')
      .limit(10)
      .lean(),
    Lecture.find({
      hidden: { $ne: true },
      $or: [{ batchId: enr.batchId }, { sharedBatchIds: enr.batchId }],
      'recordingParts.0': { $exists: true },
      $and: [{ $or: [{ 'topics.topicId': { $in: tObjIds } }, { topicIds: { $in: tObjIds } }] }],
    })
      .select('_id title date subjectId')
      .limit(10)
      .lean(),
  ]);

  return {
    materials: materials.map((m) => ({
      id: String(m._id),
      title: m.title,
      kind: m.kind,
      subjectId: String(m.subjectId),
      topicId: m.topicId ? String(m.topicId) : null,
      link: '/student/materials',
    })),
    recordings: lectures.map((l) => ({
      id: String(l._id),
      title: l.title || `Recorded lecture (${l.date})`,
      date: l.date,
      subjectId: String(l.subjectId),
      link: `/recordings/${l._id}`,
    })),
  };
}

async function loadTopicLookup(subjectIds) {
  const subjects = subjectIds.length
    ? await Subject.find({ _id: { $in: subjectIds } }).select('_id name units').lean()
    : [];
  const sMap = new Map();
  const tMap = new Map();
  for (const s of subjects) {
    sMap.set(String(s._id), s.name);
    for (const u of s.units || []) {
      for (const tp of u.topics || []) {
        tMap.set(String(tp._id), tp.name);
      }
    }
  }
  return { sMap, tMap };
}

export async function getRevisionOverview({ actor, query = {} }) {
  const now = getNow();

  if (actor.role === 'student') {
    await syncStudentRevisionItems(actor._id, now);
    const items = await RevisionItem.find({ studentId: actor._id })
      .sort({ mastered: 1, nextRevisionAt: 1 })
      .lean();
    const { sMap, tMap } = await loadTopicLookup([...new Set(items.map((i) => String(i.subjectId)))]);

    // Check if student already has an open revision quiz
    const openQuiz = await Test.findOne({
      studentId: actor._id,
      kind: 'revision',
      published: true,
    })
      .sort({ createdAt: -1 })
      .lean();
    let openQuizInfo = null;
    if (openQuiz) {
      const att = await Attempt.findOne({ testId: openQuiz._id, studentId: actor._id })
        .select('_id status score')
        .lean();
      if (!att || att.status === 'in_progress') {
        openQuizInfo = {
          testId: String(openQuiz._id),
          title: openQuiz.title,
          attemptId: att ? String(att._id) : null,
          status: att?.status || 'not_started',
        };
      }
    }

    const mapped = items.map((i) => {
      const isDue = !i.mastered && i.nextRevisionAt && new Date(i.nextRevisionAt) <= now;
      return {
        id: String(i._id),
        subjectId: String(i.subjectId),
        subjectName: sMap.get(String(i.subjectId)) || 'Subject',
        topicId: String(i.topicId),
        topicName: tMap.get(String(i.topicId)) || 'Topic',
        wrongCount: i.wrongCount,
        doubtCount: i.doubtCount,
        level: i.level,
        mastered: Boolean(i.mastered),
        lastResult: i.lastResult,
        lastReviewedAt: i.lastReviewedAt || null,
        nextRevisionAt: i.nextRevisionAt || null,
        isDue,
        nextIntervalDays: i.mastered ? null : REVISION_INTERVAL_DAYS[Math.min(i.level, 3)],
      };
    });

    const weakTopicIds = mapped.filter((m) => !m.mastered).map((m) => m.topicId);
    const resources = weakTopicIds.length
      ? await loadStudyResourcesForTopics(actor._id, weakTopicIds)
      : { materials: [], recordings: [] };

    return {
      items: mapped,
      summary: {
        total: mapped.length,
        dueCount: mapped.filter((m) => m.isDue).length,
        upcomingCount: mapped.filter((m) => !m.mastered && !m.isDue).length,
        masteredCount: mapped.filter((m) => m.mastered).length,
      },
      openQuiz: openQuizInfo,
      resources,
    };
  }

  // Teacher / Admin batch weak-topics view
  if (actor.role !== 'teacher' && actor.role !== 'admin') {
    throw new AppError('Access denied.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  let batchId = query.batchId || null;
  if (actor.role === 'teacher') {
    const myBatches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id })
      .select('_id name teaching')
      .lean();
    if (!myBatches.length) return { batches: [], items: [] };
    if (batchId) {
      if (!myBatches.some((b) => String(b._id) === String(batchId))) {
        throw new AppError('You do not teach this batch.', { statusCode: 403, code: 'FORBIDDEN' });
      }
    } else {
      batchId = String(myBatches[0]._id);
    }
    const chosenBatch = myBatches.find((b) => String(b._id) === String(batchId));
    const allowedSubjectIds = new Set(
      (chosenBatch?.teaching || [])
        .filter((t) => String(t.teacherId) === String(actor._id))
        .map((t) => String(t.subjectId))
    );
    const agg = await RevisionItem.find({
      batchId: new mongoose.Types.ObjectId(batchId),
      mastered: false,
      $or: [{ wrongCount: { $gt: 0 } }, { doubtCount: { $gt: 0 } }],
    }).lean();
    const filtered = agg.filter((i) => allowedSubjectIds.has(String(i.subjectId)));
    return buildBatchWeakSummary(filtered, batchId, myBatches);
  }

  // Admin
  const batches = await Batch.find({ status: 'active' }).select('_id name').lean();
  if (!batches.length) return { batches: [], items: [] };
  if (!batchId) batchId = String(batches[0]._id);
  const agg = await RevisionItem.find({
    batchId: new mongoose.Types.ObjectId(batchId),
    mastered: false,
    $or: [{ wrongCount: { $gt: 0 } }, { doubtCount: { $gt: 0 } }],
  }).lean();
  return buildBatchWeakSummary(agg, batchId, batches);
}

async function buildBatchWeakSummary(rows, batchId, batches) {
  const { sMap, tMap } = await loadTopicLookup([...new Set(rows.map((r) => String(r.subjectId)))]);
  const map = new Map();
  for (const r of rows) {
    const key = `${String(r.subjectId)}::${String(r.topicId)}`;
    if (!map.has(key)) {
      map.set(key, {
        subjectId: String(r.subjectId),
        subjectName: sMap.get(String(r.subjectId)) || 'Subject',
        topicId: String(r.topicId),
        topicName: tMap.get(String(r.topicId)) || 'Topic',
        studentIds: new Set(),
        wrongCount: 0,
        doubtCount: 0,
      });
    }
    const cur = map.get(key);
    cur.studentIds.add(String(r.studentId));
    cur.wrongCount += r.wrongCount || 0;
    cur.doubtCount += r.doubtCount || 0;
  }
  const items = [...map.values()]
    .map((x) => ({
      subjectId: x.subjectId,
      subjectName: x.subjectName,
      topicId: x.topicId,
      topicName: x.topicName,
      studentCount: x.studentIds.size,
      wrongCount: x.wrongCount,
      doubtCount: x.doubtCount,
    }))
    .sort((a, b) => b.studentCount - a.studentCount || b.wrongCount - a.wrongCount);

  return {
    batchId: String(batchId),
    batches: batches.map((b) => ({ id: String(b._id), name: b.name })),
    items,
  };
}

/**
 * Starts a personal spaced-repetition revision quiz for the student.
 * - Strictly ONE open revision quiz per student (`409 REVISION_QUIZ_OPEN`).
 * - Strictly uses `approved: true, status: 'active'` questions.
 * - NEVER uses questions from ANY draft (`published: false`) or unclosed test.
 * - Excluded from rank, leaderboard, and streaks (`kind: 'revision'`).
 * - If fewer than `MIN_REVISION_QUESTIONS` (3) safe questions exist, returns notes & recordings.
 */
export async function createRevisionQuiz({ student, topicIds = [] }) {
  const now = getNow();
  await syncStudentRevisionItems(student._id, now);

  // Enforce strictly ONE open revision quiz per student
  const existingOpenTests = await Test.find({
    studentId: student._id,
    kind: 'revision',
    published: true,
  })
    .select('_id title')
    .sort({ createdAt: -1 })
    .lean();
  for (const qt of existingOpenTests) {
    const att = await Attempt.findOne({ testId: qt._id, studentId: student._id })
      .select('_id status')
      .lean();
    if (!att || att.status === 'in_progress') {
      throw new AppError('You already have an open revision quiz. Finish it before starting another.', {
        statusCode: 409,
        code: 'REVISION_QUIZ_OPEN',
        fields: { testId: String(qt._id), title: qt.title },
      });
    }
  }

  // Due weak topics ONLY (first due after 2 days; no "Practice now")
  const itemFilter = {
    studentId: student._id,
    mastered: false,
    nextRevisionAt: { $lte: now },
  };
  if (Array.isArray(topicIds) && topicIds.length > 0) {
    itemFilter.topicId = { $in: topicIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }
  const dueItems = await RevisionItem.find(itemFilter).sort({ nextRevisionAt: 1 }).lean();
  if (!dueItems.length) {
    return {
      created: false,
      reason: 'NO_DUE_TOPICS',
      message: 'No revision topics are due right now. Newly weak topics become due after 2 days.',
      resources: { materials: [], recordings: [] },
    };
  }

  const dueTopicIds = dueItems.map((i) => i.topicId);
  const targetSubjectId = dueItems[0].subjectId;
  const scopedDueTopicIds = dueItems
    .filter((i) => String(i.subjectId) === String(targetSubjectId))
    .map((i) => i.topicId);

  const blockedIds = await getBlockedDraftOrUnclosedQuestionIdsForStudent(student._id, now);
  const candidates = await Question.find({
    subjectId: targetSubjectId,
    topicId: { $in: scopedDueTopicIds },
    type: { $ne: 'descriptive' }, // Addition #8
    status: 'active',
    approved: true, // NEVER use unapproved AI drafts!
  })
    .select('_id topicId')
    .lean();

  const safeQuestions = candidates.filter((q) => !blockedIds.has(String(q._id))).slice(0, 10);

  if (safeQuestions.length < MIN_REVISION_QUESTIONS) {
    const resources = await loadStudyResourcesForTopics(student._id, dueTopicIds);
    return {
      created: false,
      reason: 'TOO_FEW_QUESTIONS',
      availableQuestions: safeQuestions.length,
      requiredQuestions: MIN_REVISION_QUESTIONS,
      message: 'Not enough approved practice questions yet for these due topics. Review these notes and recordings instead.',
      resources,
    };
  }

  const enr = await Enrollment.findOne({ studentId: student._id, status: 'active' })
    .select('batchId')
    .lean();
  const batchId = enr?.batchId || dueItems[0].batchId;

  const created = await Test.create({
    kind: 'revision',
    title: 'Personal Revision Quiz',
    batchIds: batchId ? [batchId] : [],
    subjectId: targetSubjectId,
    studentId: student._id,
    items: safeQuestions.map((q) => ({ questionId: q._id, marks: 1, voided: false })),
    maxMarks: safeQuestions.length,
    originalMaxMarks: safeQuestions.length,
    opensAt: now,
    closesAt: addDays(now, 30),
    durationMin: null, // untimed self-practice
    negativeMarks: 0,
    shuffle: true,
    published: true,
    createdBy: student._id,
  });

  return {
    created: true,
    testId: String(created._id),
    title: created.title,
    questionCount: safeQuestions.length,
  };
}

/**
 * Teacher / admin creates an untimed DPP targeting weak topics of a batch.
 * Uses approved active questions only!
 */
export async function createDppFromWeakTopics({ actor, batchId, subjectId, topicIds = [], count = 5 }) {
  const now = getNow();
  const batch = await Batch.findOne({ _id: batchId, status: 'active' }).lean();
  if (!batch) throw new AppError('Active batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'teacher') {
    const teaches = (batch.teaching || []).some(
      (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(subjectId)
    );
    if (!teaches) {
      throw new AppError('You do not teach this subject in this batch.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  } else if (actor.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  let selectedTopicIds = [...new Set(topicIds.map(String))];
  if (!selectedTopicIds.length) {
    const items = await RevisionItem.find({ batchId, subjectId, mastered: false })
      .sort({ wrongCount: -1, doubtCount: -1 })
      .limit(5)
      .lean();
    selectedTopicIds = [...new Set(items.map((i) => String(i.topicId)))];
  }
  if (!selectedTopicIds.length) {
    throw new AppError('No weak topics found for this batch and subject.', {
      statusCode: 400,
      code: 'NO_WEAK_TOPICS',
    });
  }

  const questions = await Question.find({
    subjectId,
    topicId: { $in: selectedTopicIds.map((id) => new mongoose.Types.ObjectId(id)) },
    type: { $ne: 'descriptive' }, // Addition #8
    status: 'active',
    approved: true,
  })
    .select('_id')
    .limit(Math.max(1, Math.min(20, Number(count) || 5)))
    .lean();

  if (!questions.length) {
    throw new AppError('No approved questions available for the selected weak topics.', {
      statusCode: 400,
      code: 'TOO_FEW_QUESTIONS',
    });
  }

  const created = await Test.create({
    kind: 'dpp',
    title: 'Revision DPP — Weak Topics',
    batchIds: [batch._id],
    subjectId,
    items: questions.map((q) => ({ questionId: q._id, marks: 1, voided: false })),
    maxMarks: questions.length,
    originalMaxMarks: questions.length,
    opensAt: now,
    closesAt: addDays(now, 3),
    durationMin: null,
    negativeMarks: 0,
    shuffle: false,
    published: true,
    createdBy: actor._id,
  });

  return {
    testId: String(created._id),
    title: created.title,
    questionCount: questions.length,
  };
}
