import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Subject } from '../models/Subject.js';
import { Question } from '../models/Question.js';
import { Test } from '../models/Test.js';
import { Attempt } from '../models/Attempt.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { toISTDateString } from '../utils/date.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { hasAtMostTwoDecimals } from '../utils/zipCheck.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  getExpiringStudyDownloadUrl,
  QUESTION_IMAGE_LINK_TTL_SEC,
} from './studyFiles.service.js';
import {
  compareNumericalAnswer,
  descriptiveIsCorrect,
  isAnswerProvided,
  isAttemptMarkingPending,
  isValidNumericalString,
  matchesFillBlankAnswer,
  normalizeBlankAnswer,
  NUMERICAL_FORMAT_HINT,
  NUMERICAL_MAX_LEN,
} from '../utils/questionTypes.js';

// Correction #3: allow in-flight autosave/submit up to 5 seconds after deadlineAt, NEVER later!
export const SUBMIT_GRACE_MS = 5000;

export function toCents(val) {
  return Math.round(Number(val || 0) * 100);
}

export function fromCents(cents) {
  return Math.round(Number(cents || 0)) / 100;
}

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Pure exact integer-hundredths grading engine (ZERO floating-point errors).
 * - Unanswered: 0, isCorrect: null
 * - Voided: 0, isCorrect: null (excluded from effectiveMaxMarks)
 * - single / truefalse: exact single match
 * - multiple: exact set match (no partial credit)
 * - Wrong: -min(questionMarks, negativeMarks)
 * - Total: max(0, sum)
 * - If ALL questions voided (effectiveMaxMarks === 0): notScored = true, score = null (Confirmation #1)
 */
export function gradeAttemptPure({ test, questionsById, answers }) {
  const negCents = Math.max(0, toCents(test.negativeMarks || 0));
  const answerByQ = new Map((answers || []).map((a) => [String(a.questionId), a]));

  let sumCents = 0;
  let effectiveMaxCents = 0;
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let pendingManualCount = 0;
  const gradedAnswers = [];

  for (const item of test.items || []) {
    const qId = String(item.questionId);
    const q = questionsById.get(qId);
    const rawAns = answerByQ.get(qId);
    const selected = [...new Set((rawAns?.selected || []).map(String))];
    const numericAnswer = typeof rawAns?.numericAnswer === 'string' ? rawAns.numericAnswer : '';
    const textAnswer = typeof rawAns?.textAnswer === 'string' ? rawAns.textAnswer : '';
    const topicId = rawAns?.topicId || q?.topicId;
    const baseFields = {
      questionId: item.questionId,
      topicId,
      selected: selected.map((id) => new mongoose.Types.ObjectId(id)),
      numericAnswer,
      textAnswer,
      markedForReview: Boolean(rawAns?.markedForReview),
      clientSeq: Number(rawAns?.clientSeq || 0),
    };

    if (item.voided) {
      gradedAnswers.push({
        ...baseFields,
        isCorrect: null,
        marks: 0,
        needsManualGrading: false,
        manualFeedback: rawAns?.manualFeedback || '',
        gradedBy: rawAns?.gradedBy || null,
        gradedAt: rawAns?.gradedAt || null,
      });
      continue;
    }

    const qMarksCents = toCents(item.marks);
    effectiveMaxCents += qMarksCents;
    const qType = q?.type || 'single';

    if (qType === 'descriptive') {
      const trimmed = textAnswer.trim();
      if (!trimmed) {
        // Answer #2: blank descriptive auto-scores 0 immediately (does NOT block completion)
        gradedAnswers.push({
          ...baseFields,
          isCorrect: null,
          marks: 0,
          needsManualGrading: false,
          manualFeedback: rawAns?.manualFeedback || '',
          gradedBy: rawAns?.gradedBy || null,
          gradedAt: rawAns?.gradedAt || null,
        });
        continue;
      }

      answeredCount += 1;
      // Preserve existing manual mark on regrade / void recalculation!
      if (rawAns?.gradedAt && rawAns.marks !== null && rawAns.marks !== undefined) {
        const manualCents = Math.min(qMarksCents, Math.max(0, toCents(rawAns.marks)));
        const isCorr = descriptiveIsCorrect(manualCents, qMarksCents);
        sumCents += manualCents;
        if (isCorr === true) correctCount += 1;
        else if (isCorr === false) wrongCount += 1;
        gradedAnswers.push({
          ...baseFields,
          isCorrect: isCorr,
          marks: fromCents(manualCents),
          needsManualGrading: false,
          manualFeedback: rawAns.manualFeedback || '',
          gradedBy: rawAns.gradedBy || null,
          gradedAt: rawAns.gradedAt,
        });
      } else {
        pendingManualCount += 1;
        gradedAnswers.push({
          ...baseFields,
          isCorrect: null,
          marks: null,
          needsManualGrading: true,
          manualFeedback: '',
          gradedBy: null,
          gradedAt: null,
        });
      }
      continue;
    }

    if (qType === 'numerical') {
      const target =
        item.correctedNumericalAnswer !== undefined
          ? item.correctedNumericalAnswer
          : q?.numericalAnswer;
      const tol =
        item.correctedTolerance !== undefined
          ? item.correctedTolerance
          : q?.numericalTolerance ?? '0';
      // Addition #7: incomplete/invalid text counts as unanswered (null) with NO negative marks!
      const isCorr = compareNumericalAnswer({ studentInput: numericAnswer, target, tolerance: tol });
      if (isCorr === null) {
        gradedAnswers.push({
          ...baseFields,
          isCorrect: null,
          marks: 0,
          needsManualGrading: false,
          manualFeedback: '',
          gradedBy: null,
          gradedAt: null,
        });
        continue;
      }
      answeredCount += 1;
      const itemNegCents = Math.min(qMarksCents, negCents);
      const earnedCents = isCorr ? qMarksCents : -itemNegCents;
      sumCents += earnedCents;
      if (isCorr) correctCount += 1;
      else wrongCount += 1;
      gradedAnswers.push({
        ...baseFields,
        isCorrect: isCorr,
        marks: fromCents(earnedCents),
        needsManualGrading: false,
        manualFeedback: '',
        gradedBy: null,
        gradedAt: null,
      });
      continue;
    }

    if (qType === 'fillblank') {
      const accepted =
        Array.isArray(item.correctedAcceptedAnswers) && item.correctedAcceptedAnswers.length > 0
          ? item.correctedAcceptedAnswers
          : q?.acceptedAnswers || [];
      const cs =
        item.correctedCaseSensitive !== undefined
          ? Boolean(item.correctedCaseSensitive)
          : Boolean(q?.caseSensitive);
      const isCorr = matchesFillBlankAnswer({ studentInput: textAnswer, acceptedAnswers: accepted, caseSensitive: cs });
      if (isCorr === null) {
        gradedAnswers.push({
          ...baseFields,
          isCorrect: null,
          marks: 0,
          needsManualGrading: false,
          manualFeedback: '',
          gradedBy: null,
          gradedAt: null,
        });
        continue;
      }
      answeredCount += 1;
      const itemNegCents = Math.min(qMarksCents, negCents);
      const earnedCents = isCorr ? qMarksCents : -itemNegCents;
      sumCents += earnedCents;
      if (isCorr) correctCount += 1;
      else wrongCount += 1;
      gradedAnswers.push({
        ...baseFields,
        isCorrect: isCorr,
        marks: fromCents(earnedCents),
        needsManualGrading: false,
        manualFeedback: '',
        gradedBy: null,
        gradedAt: null,
      });
      continue;
    }

    // Legacy MCQ: single, multiple, truefalse
    if (selected.length === 0) {
      gradedAnswers.push({
        ...baseFields,
        isCorrect: null,
        marks: 0,
        needsManualGrading: false,
        manualFeedback: '',
        gradedBy: null,
        gradedAt: null,
      });
      continue;
    }

    answeredCount += 1;
    const correctList =
      Array.isArray(item.correctedCorrect) && item.correctedCorrect.length > 0
        ? item.correctedCorrect.map(String)
        : (q?.correct || []).map(String);
    const correctSet = new Set(correctList);

    let isCorrect = false;
    if (qType === 'multiple') {
      isCorrect =
        selected.length === correctSet.size && selected.every((id) => correctSet.has(id));
    } else {
      isCorrect = selected.length === 1 && correctSet.has(selected[0]);
    }

    const itemNegCents = Math.min(qMarksCents, negCents);
    const earnedCents = isCorrect ? qMarksCents : -itemNegCents;
    sumCents += earnedCents;
    if (isCorrect) correctCount += 1;
    else wrongCount += 1;

    gradedAnswers.push({
      ...baseFields,
      isCorrect,
      marks: fromCents(earnedCents),
      needsManualGrading: false,
      manualFeedback: '',
      gradedBy: null,
      gradedAt: null,
    });
  }

  const notScored = effectiveMaxCents === 0;
  const gradingStatus = !notScored && pendingManualCount > 0 ? 'pending' : 'complete';
  const totalScore =
    notScored || gradingStatus === 'pending' ? null : fromCents(Math.max(0, sumCents));

  return {
    gradedAnswers,
    score: totalScore,
    notScored,
    gradingStatus,
    pendingManualCount,
    effectiveMaxMarks: fromCents(effectiveMaxCents),
    answeredCount,
    correctCount,
    wrongCount,
  };
}

export function getEffectiveMaxMarks(test) {
  if (test?.kind === 'offline') return Number(test.maxMarks || 0);
  let cents = 0;
  for (const item of test.items || []) {
    if (!item.voided) cents += toCents(item.marks);
  }
  return fromCents(cents);
}

/**
 * Confirmation #3: teacher access strictly uses active `batch.teaching` across ALL target batches!
 * Substitutes get 403.
 */
export async function assertStaffTestAccess(test, actor) {
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'admin') return;
  if (actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const batchIds = (test.batchIds || []).map(String);
  const count = await Batch.countDocuments({
    _id: { $in: batchIds },
    status: 'active',
    teaching: { $elemMatch: { teacherId: actor._id, subjectId: test.subjectId } },
  });
  if (count !== batchIds.length) {
    throw new AppError('You must teach this subject in every active batch of this test.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

/**
 * Correction #6 — CRITICAL zero-leak helper!
 * Finds all question IDs from `questionIds` that appear in ANY currently open published test
 * (`closesAt > now`) that `studentId` is eligible for (active enrollment OR existing attempt).
 * Used across review, saved questions, bookmarks, and images so answers NEVER leak cross-test!
 */
export async function getQuestionIdsInOpenTestsForStudent(studentId, questionIds, now = getNow()) {
  const uniqIds = [...new Set((questionIds || []).map(String))];
  if (!uniqIds.length) return new Set();

  const objIds = uniqIds.map((id) => new mongoose.Types.ObjectId(id));
  const openTests = await Test.find({
    published: true,
    closesAt: { $gt: now },
    'items.questionId': { $in: objIds },
  })
    .select('_id batchIds subjectId items.questionId')
    .lean();

  if (!openTests.length) return new Set();

  const openTestIds = openTests.map((t) => t._id);
  const [enrollments, attempts] = await Promise.all([
    Enrollment.find({ studentId, status: 'active' }).select('batchId subjectIds').lean(),
    Attempt.find({ studentId, testId: { $in: openTestIds } }).select('testId').lean(),
  ]);
  const attemptTestSet = new Set(attempts.map((a) => String(a.testId)));
  const wantedSet = new Set(uniqIds);
  const blocked = new Set();

  for (const t of openTests) {
    const tBatchSet = new Set((t.batchIds || []).map(String));
    const eligible =
      attemptTestSet.has(String(t._id)) ||
      enrollments.some(
        (e) => tBatchSet.has(String(e.batchId)) && enrollmentTakesSubject(e, t.subjectId)
      );
    if (!eligible) continue;
    for (const item of t.items || []) {
      const qid = String(item.questionId);
      if (wantedSet.has(qid)) blocked.add(qid);
    }
  }
  return blocked;
}

/**
 * Expands a set of question IDs across their full `replacesQuestionId` copy chain
 * in BOTH directions (ancestors AND descendants) up to a safe bound.
 * Returns Map<originalQuestionIdStr, Set<familyQuestionIdStr>>.
 */
export async function expandQuestionCopyChains(questionIds = []) {
  const originals = [...new Set((questionIds || []).filter(Boolean).map(String))];
  const familyMap = new Map();
  if (!originals.length) return familyMap;

  const allVisited = new Set(originals);
  // Keep track of which family root(s) each node belongs to.
  const nodeRoots = new Map();
  for (const id of originals) {
    familyMap.set(id, new Set([id]));
    nodeRoots.set(id, new Set([id]));
  }

  let frontier = [...originals];
  const MAX_HOPS = 10;
  for (let hop = 0; hop < MAX_HOPS && frontier.length > 0; hop += 1) {
    const frontierObjs = frontier.map((id) => new mongoose.Types.ObjectId(id));
    const [selfDocs, childDocs] = await Promise.all([
      Question.find({ _id: { $in: frontierObjs }, replacesQuestionId: { $ne: null } })
        .select('_id replacesQuestionId')
        .lean(),
      Question.find({ replacesQuestionId: { $in: frontierObjs } })
        .select('_id replacesQuestionId')
        .lean(),
    ]);

    const nextFrontier = [];
    const linkPair = (a, b) => {
      if (!a || !b) return;
      const rootsA = nodeRoots.get(a);
      if (!rootsA) return;
      let rootsB = nodeRoots.get(b);
      if (!rootsB) {
        rootsB = new Set();
        nodeRoots.set(b, rootsB);
      }
      for (const r of rootsA) {
        familyMap.get(r).add(b);
        rootsB.add(r);
      }
      if (!allVisited.has(b)) {
        allVisited.add(b);
        nextFrontier.push(b);
      }
    };

    for (const doc of selfDocs) {
      linkPair(String(doc._id), String(doc.replacesQuestionId));
    }
    for (const doc of childDocs) {
      linkPair(String(doc.replacesQuestionId), String(doc._id));
    }
    frontier = nextFrontier;
  }

  return familyMap;
}

/**
 * Returns Set of original questionId strings whose copy chain (`replacesQuestionId`, both directions)
 * contains ANY question currently inside ANY published open test (`closesAt > now`).
 */
export async function getQuestionIdsInAnyOpenTestWithChain(questionIds = [], now = getNow()) {
  const familyMap = await expandQuestionCopyChains(questionIds);
  if (!familyMap.size) return new Set();

  const allFamilyIds = new Set();
  for (const members of familyMap.values()) {
    for (const mid of members) allFamilyIds.add(mid);
  }
  const objIds = [...allFamilyIds].map((id) => new mongoose.Types.ObjectId(id));
  const openTests = await Test.find({
    published: true,
    closesAt: { $gt: now },
    'items.questionId': { $in: objIds },
  })
    .select('items.questionId')
    .lean();

  if (!openTests.length) return new Set();

  const openFamilySet = new Set();
  for (const t of openTests) {
    for (const it of t.items || []) {
      const qid = String(it.questionId);
      if (allFamilyIds.has(qid)) openFamilySet.add(qid);
    }
  }

  const blockedOriginals = new Set();
  for (const [orig, members] of familyMap.entries()) {
    for (const mid of members) {
      if (openFamilySet.has(mid)) {
        blockedOriginals.add(orig);
        break;
      }
    }
  }
  return blockedOriginals;
}

async function getEligibleActiveStudentIds(test) {
  const enrollments = await Enrollment.find({
    batchId: { $in: test.batchIds || [] },
    status: 'active',
  })
    .select('studentId subjectIds')
    .lean();
  const ids = [
    ...new Set(
      enrollments
        .filter((e) => enrollmentTakesSubject(e, test.subjectId))
        .map((e) => String(e.studentId))
    ),
  ];
  if (!ids.length) return [];
  const users = await User.find({ _id: { $in: ids }, role: 'student', status: 'active' })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}

async function notifyTestStudents(test, { type, title, body, dedupeSuffix }) {
  const studentIds = await getEligibleActiveStudentIds(test);
  for (const sid of studentIds) {
    await notifyUserWithPrefs({
      userId: sid,
      type,
      title,
      body,
      link: '/student/tests',
      dedupeKey: `test:${test._id}:${dedupeSuffix}:${sid}`,
    });
  }
}

/**
 * Validates test window & items.
 */
function validateWindowAndDuration({ opensAt, closesAt, durationMin }) {
  const openD = new Date(opensAt);
  const closeD = new Date(closesAt);
  if (Number.isNaN(openD.getTime()) || Number.isNaN(closeD.getTime())) {
    throw new AppError('Valid opening and closing times are required.', {
      statusCode: 400,
      code: 'INVALID_WINDOW',
    });
  }
  if (closeD <= openD) {
    throw new AppError('Closing time must be after opening time.', {
      statusCode: 400,
      code: 'INVALID_WINDOW',
    });
  }
  const dur = Number(durationMin);
  if (!Number.isInteger(dur) || dur < 1 || dur > 600) {
    throw new AppError('Duration must be a whole number between 1 and 600 minutes.', {
      statusCode: 400,
      code: 'INVALID_DURATION',
    });
  }
  if (closeD.getTime() - openD.getTime() < dur * 60_000) {
    throw new AppError('Test duration must fit inside the opening and closing window.', {
      statusCode: 400,
      code: 'DURATION_EXCEEDS_WINDOW',
    });
  }
  return { openD, closeD, dur };
}

async function validateBatchesAndSubject({ actor, batchIds, subjectId }) {
  const uniqBatchIds = [...new Set((batchIds || []).map(String))];
  if (!uniqBatchIds.length) {
    throw new AppError('Select at least one batch.', { statusCode: 400, code: 'BATCH_REQUIRED' });
  }
  const subject = await Subject.findById(subjectId).select('name courseId status').lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (subject.status !== 'active') {
    throw new AppError('Cannot create a test for an archived subject.', {
      statusCode: 400,
      code: 'SUBJECT_ARCHIVED',
    });
  }

  const batches = await Batch.find({ _id: { $in: uniqBatchIds } })
    .select('name courseId status teaching')
    .lean();
  if (batches.length !== uniqBatchIds.length) {
    throw new AppError('One or more selected batches were not found.', {
      statusCode: 404,
      code: 'BATCH_NOT_FOUND',
    });
  }
  for (const b of batches) {
    if (b.status !== 'active') {
      throw new AppError(`Batch "${b.name}" is archived.`, {
        statusCode: 400,
        code: 'BATCH_ARCHIVED',
      });
    }
    if (String(b.courseId) !== String(subject.courseId)) {
      throw new AppError(`Batch "${b.name}" does not belong to this subject's course.`, {
        statusCode: 400,
        code: 'COURSE_MISMATCH',
      });
    }
    if (actor.role === 'teacher') {
      const teaches = (b.teaching || []).some(
        (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(subjectId)
      );
      if (!teaches) {
        throw new AppError(`You do not currently teach this subject in batch "${b.name}".`, {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
    }
  }
  return { subject, batches, uniqBatchIds };
}

function normalizeSectionsAndMapItems(rawSections = [], builtItems = []) {
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    return { sections: [], items: builtItems.map((it) => ({ ...it, sectionId: null })) };
  }
  const seenKey = new Set();
  const sections = rawSections
    .map((s, idx) => {
      const title = String(s?.title || '').trim();
      if (title.length < 2 || title.length > 100) {
        throw new AppError('Section titles must be between 2 and 100 characters.', {
          statusCode: 400,
          code: 'INVALID_SECTION',
        });
      }
      const key = String(s?._id || s?.key || `sec_${idx}`);
      if (seenKey.has(key)) {
        throw new AppError('Duplicate section identifier.', { statusCode: 400, code: 'INVALID_SECTION' });
      }
      seenKey.add(key);
      return {
        _id: s?._id && mongoose.isValidObjectId(s._id)
          ? new mongoose.Types.ObjectId(s._id)
          : new mongoose.Types.ObjectId(),
        tempKey: key,
        title,
        order: Number.isInteger(s?.order) ? s.order : idx,
      };
    })
    .sort((a, b) => a.order - b.order)
    .map((s, idx) => ({ ...s, order: idx }));

  const keyToId = new Map();
  for (const s of sections) {
    keyToId.set(String(s._id), s._id);
    keyToId.set(s.tempKey, s._id);
  }

  const countBySec = new Map(sections.map((s) => [String(s._id), 0]));
  const items = builtItems.map((it) => {
    const rawSec = it.sectionId ? String(it.sectionId) : '';
    const resolved = keyToId.get(rawSec);
    if (!resolved) {
      throw new AppError('Every question must be assigned to a valid section.', {
        statusCode: 400,
        code: 'INVALID_SECTION',
      });
    }
    countBySec.set(String(resolved), (countBySec.get(String(resolved)) || 0) + 1);
    return { ...it, sectionId: resolved };
  });

  if (items.length > 0) {
    for (const s of sections) {
      if ((countBySec.get(String(s._id)) || 0) === 0) {
        throw new AppError(`Section "${s.title}" has no questions. Remove empty sections or add a question.`, {
          statusCode: 400,
          code: 'EMPTY_SECTION',
        });
      }
    }
  }

  return {
    sections: sections.map(({ _id, title, order }) => ({ _id, title, order })),
    items,
  };
}

function buildSectionSummaries(test, answersByQ = new Map(), includeEarned = false) {
  const sections = [...(test.sections || [])].sort((a, b) => a.order - b.order);
  if (!sections.length) return [];
  const items = test.items || [];
  return sections.map((sec) => {
    const sid = String(sec._id);
    let maxCents = 0;
    let earnedCents = 0;
    let qCount = 0;
    for (const it of items) {
      if (String(it.sectionId || '') !== sid) continue;
      qCount += 1;
      if (it.voided) continue;
      maxCents += toCents(it.marks);
      if (includeEarned) {
        const ans = answersByQ.get(String(it.questionId));
        if (ans?.marks !== null && ans?.marks !== undefined) earnedCents += toCents(ans.marks);
      }
    }
    return {
      id: sid,
      title: sec.title,
      order: sec.order,
      questionCount: qCount,
      maxMarks: fromCents(maxCents),
      ...(includeEarned ? { earnedMarks: fromCents(Math.max(0, earnedCents)) } : {}),
    };
  });
}

async function validateTestItems({
  items = [],
  subjectId,
  allowExistingIds = new Set(),
  forbidDescriptive = false,
}) {
  if (!Array.isArray(items)) {
    throw new AppError('Items must be an array.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  const seen = new Set();
  const qIds = [];
  for (const it of items) {
    const qid = String(it?.questionId || '');
    if (!mongoose.isValidObjectId(qid)) {
      throw new AppError('Invalid question ID.', { statusCode: 400, code: 'INVALID_QUESTION' });
    }
    if (seen.has(qid)) {
      throw new AppError('Duplicate question in test.', {
        statusCode: 400,
        code: 'DUPLICATE_QUESTION',
      });
    }
    seen.add(qid);
    const m = Number(it.marks);
    if (!Number.isFinite(m) || m <= 0 || !hasAtMostTwoDecimals(m)) {
      throw new AppError('Question marks must be greater than 0 with at most 2 decimals.', {
        statusCode: 400,
        code: 'INVALID_MARKS',
      });
    }
    qIds.push(new mongoose.Types.ObjectId(qid));
  }

  if (!qIds.length) return { builtItems: [], maxMarks: 0 };

  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id subjectId type status approved')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  let totalCents = 0;
  const builtItems = [];
  for (const it of items) {
    const qid = String(it.questionId);
    const q = qMap.get(qid);
    if (!q) {
      throw new AppError('One or more questions were not found.', {
        statusCode: 404,
        code: 'QUESTION_NOT_FOUND',
      });
    }
    if (String(q.subjectId) !== String(subjectId)) {
      throw new AppError('All questions must belong to the test subject.', {
        statusCode: 400,
        code: 'SUBJECT_MISMATCH',
      });
    }
    if (q.status === 'retired' && !allowExistingIds.has(qid)) {
      throw new AppError('Cannot add retired questions to a test.', {
        statusCode: 400,
        code: 'QUESTION_RETIRED',
      });
    }
    if (!q.approved) {
      throw new AppError('Unapproved question drafts cannot be added to any test, quiz, or DPP.', {
        statusCode: 400,
        code: 'QUESTION_NOT_APPROVED',
      });
    }
    // Addition #8: strictly block descriptive questions in daily quizzes, DPPs & revision quizzes!
    if (forbidDescriptive && q.type === 'descriptive') {
      throw new AppError('Descriptive questions cannot be added to daily quizzes, DPPs, or revision quizzes.', {
        statusCode: 400,
        code: 'DESCRIPTIVE_NOT_ALLOWED',
      });
    }
    const mCents = toCents(it.marks);
    totalCents += mCents;
    builtItems.push({
      questionId: q._id,
      sectionId: it.sectionId || null,
      marks: fromCents(mCents),
      voided: false,
      voidReason: '',
    });
  }

  return { builtItems, maxMarks: fromCents(totalCents) };
}

/**
 * Finalizes a single overdue `in_progress` attempt atomically (past deadlineAt + 5s grace).
 */
export async function finalizeOverdueAttemptIfNeeded(attempt, now = getNow()) {
  if (!attempt || attempt.status !== 'in_progress') return attempt;
  const cutoffMs = new Date(attempt.deadlineAt).getTime() + SUBMIT_GRACE_MS;
  if (now.getTime() <= cutoffMs) return attempt;

  const test = await Test.findById(attempt.testId).lean();
  if (!test) return attempt;

  const qIds = (test.items || []).map((i) => i.questionId);
  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id topicId type correct numericalAnswer numericalTolerance acceptedAnswers caseSensitive')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  const graded = gradeAttemptPure({
    test,
    questionsById: qMap,
    answers: attempt.answers || [],
  });

  // Addition #5: every submit path sets gradingStatus & score=null while pending!
  const updated = await Attempt.findOneAndUpdate(
    { _id: attempt._id, status: 'in_progress' },
    {
      $set: {
        status: 'auto_submitted',
        submittedAt: new Date(attempt.deadlineAt),
        score: graded.score,
        notScored: graded.notScored,
        gradingStatus: graded.gradingStatus,
        answers: graded.gradedAnswers,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (updated) return updated;
  return Attempt.findById(attempt._id).lean();
}

/**
 * Background sweep to auto-submit overdue attempts even if no one opened them.
 */
export async function runAutoSubmitAttemptsSweep(now = getNow()) {
  const cutoff = new Date(now.getTime() - SUBMIT_GRACE_MS);
  const overdue = await Attempt.find({
    status: 'in_progress',
    deadlineAt: { $lt: cutoff },
  })
    .limit(200)
    .lean();

  let submittedCount = 0;
  for (const att of overdue) {
    const res = await finalizeOverdueAttemptIfNeeded(att, now);
    if (res && res.status === 'auto_submitted') submittedCount += 1;
  }
  return { checkedCount: overdue.length, submittedCount };
}

export async function createTest({ actor, data }) {
  const { openD, closeD, dur } = validateWindowAndDuration({
    opensAt: data.opensAt,
    closesAt: data.closesAt,
    durationMin: data.durationMin,
  });

  const neg = Number(data.negativeMarks || 0);
  if (!Number.isFinite(neg) || neg < 0 || !hasAtMostTwoDecimals(neg)) {
    throw new AppError('Negative marks must be 0 or greater with at most 2 decimals.', {
      statusCode: 400,
      code: 'INVALID_MARKS',
    });
  }

  const { uniqBatchIds } = await validateBatchesAndSubject({
    actor,
    batchIds: data.batchIds,
    subjectId: data.subjectId,
  });

  const testKind = data.kind === 'dpp' || data.kind === 'daily' ? data.kind : 'test';
  const { builtItems: rawBuiltItems, maxMarks } = await validateTestItems({
    items: data.items || [],
    subjectId: data.subjectId,
    forbidDescriptive: testKind === 'dpp' || testKind === 'daily',
  });
  const { sections, items: builtItems } = normalizeSectionsAndMapItems(
    data.sections || [],
    rawBuiltItems
  );

  const created = await Test.create({
    kind: testKind,
    sections,
    title: String(data.title || '').trim(),
    batchIds: uniqBatchIds.map((id) => new mongoose.Types.ObjectId(id)),
    subjectId: new mongoose.Types.ObjectId(data.subjectId),
    items: builtItems,
    maxMarks,
    opensAt: openD,
    closesAt: closeD,
    durationMin: dur,
    negativeMarks: fromCents(toCents(neg)),
    shuffle: Boolean(data.shuffle),
    published: false,
    editVersion: 0,
    regradeVersion: 0,
    createdBy: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'test.create',
    entity: 'tests',
    entityId: created._id,
    after: { title: created.title, batchIds: uniqBatchIds, questionCount: builtItems.length },
  });

  return { id: String(created._id), ...created.toObject(), _id: undefined };
}

export async function updateTest({ actor, testId, data }) {
  const existing = await Test.findById(testId).lean();
  await assertStaffTestAccess(existing, actor);

  const hasAttempts = Boolean(await Attempt.exists({ testId: existing._id }));
  const now = getNow();

  if (hasAttempts) {
    // Locked after first attempt: ONLY extending closesAt BEFORE it has passed is allowed (Correction #1)!
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const nonCloseKeys = keys.filter((k) => k !== 'closesAt');
    if (nonCloseKeys.length > 0 || data.closesAt === undefined) {
      throw new AppError(
        'This test already has attempts and is locked. Only extending the closing time is allowed before it closes.',
        { statusCode: 409, code: 'TEST_LOCKED_HAS_ATTEMPTS' }
      );
    }

    if (now >= new Date(existing.closesAt)) {
      throw new AppError('Closing time can only be extended before the test closes.', {
        statusCode: 409,
        code: 'TEST_ALREADY_CLOSED',
      });
    }

    const newClose = new Date(data.closesAt);
    if (Number.isNaN(newClose.getTime()) || newClose <= new Date(existing.closesAt)) {
      throw new AppError('New closing time must be later than the current closing time.', {
        statusCode: 400,
        code: 'INVALID_CLOSES_AT',
      });
    }

    const updated = await Test.findOneAndUpdate(
      { _id: existing._id, closesAt: { $gt: now } },
      { $set: { closesAt: newClose }, $inc: { editVersion: 1 } },
      { returnDocument: 'after' }
    ).lean();
    if (!updated) {
      throw new AppError('Closing time can only be extended before the test closes.', {
        statusCode: 409,
        code: 'TEST_ALREADY_CLOSED',
      });
    }

    // Recalculate deadlineAt for active unexpired in_progress attempts whose deadline was capped by old closesAt.
    const inProg = await Attempt.find({
      testId: existing._id,
      status: 'in_progress',
      deadlineAt: { $gte: new Date(now.getTime() - SUBMIT_GRACE_MS) },
    })
      .select('_id startedAt deadlineAt')
      .lean();
    for (const att of inProg) {
      const cap = new Date(new Date(att.startedAt).getTime() + existing.durationMin * 60_000);
      const nextDeadline = new Date(Math.min(cap.getTime(), newClose.getTime()));
      if (nextDeadline.getTime() > new Date(att.deadlineAt).getTime()) {
        await Attempt.updateOne({ _id: att._id, status: 'in_progress' }, { $set: { deadlineAt: nextDeadline } });
      }
    }

    await notifyTestStudents(updated, {
      type: 'test_updated',
      title: `Test extended: ${updated.title}`,
      body: 'The closing time for this test has been extended.',
      dedupeSuffix: `ext:${updated.editVersion}`,
    });

    await recordActivity({
      actorId: actor._id,
      action: 'test.extend_close',
      entity: 'tests',
      entityId: updated._id,
      before: { closesAt: existing.closesAt },
      after: { closesAt: updated.closesAt },
    });

    return { id: String(updated._id), ...updated, _id: undefined };
  }

  // No attempts yet — editable & unpublishable (Correction #4)!
  const nextTitle = data.title !== undefined ? String(data.title).trim() : existing.title;
  const nextBatchIds = data.batchIds !== undefined ? data.batchIds : existing.batchIds.map(String);
  const nextSubjectId = data.subjectId !== undefined ? data.subjectId : String(existing.subjectId);
  const nextOpensAt = data.opensAt !== undefined ? data.opensAt : existing.opensAt;
  const nextClosesAt = data.closesAt !== undefined ? data.closesAt : existing.closesAt;
  const nextDurationMin = data.durationMin !== undefined ? data.durationMin : existing.durationMin;
  const nextNeg = data.negativeMarks !== undefined ? Number(data.negativeMarks) : existing.negativeMarks;
  const nextShuffle = data.shuffle !== undefined ? Boolean(data.shuffle) : existing.shuffle;
  const nextPublished = data.published !== undefined ? Boolean(data.published) : existing.published;

  const { openD, closeD, dur } = validateWindowAndDuration({
    opensAt: nextOpensAt,
    closesAt: nextClosesAt,
    durationMin: nextDurationMin,
  });
  if (!Number.isFinite(nextNeg) || nextNeg < 0 || !hasAtMostTwoDecimals(nextNeg)) {
    throw new AppError('Negative marks must be 0 or greater with at most 2 decimals.', {
      statusCode: 400,
      code: 'INVALID_MARKS',
    });
  }

  const { uniqBatchIds } = await validateBatchesAndSubject({
    actor,
    batchIds: nextBatchIds,
    subjectId: nextSubjectId,
  });

  const existingItemQIds = new Set((existing.items || []).map((i) => String(i.questionId)));
  const forbidDesc = existing.kind === 'dpp' || existing.kind === 'daily' || existing.kind === 'revision';
  const { builtItems: rawBuiltItems, maxMarks } =
    data.items !== undefined
      ? await validateTestItems({
          items: data.items,
          subjectId: nextSubjectId,
          allowExistingIds: existingItemQIds,
          forbidDescriptive: forbidDesc,
        })
      : { builtItems: existing.items, maxMarks: existing.maxMarks };

  const rawSections = data.sections !== undefined ? data.sections : existing.sections || [];
  const { sections: nextSections, items: builtItems } = normalizeSectionsAndMapItems(
    rawSections,
    rawBuiltItems
  );

  if (nextPublished && builtItems.length === 0) {
    throw new AppError('Add at least one question before publishing a test.', {
      statusCode: 400,
      code: 'EMPTY_TEST',
    });
  }

  const updated = await Test.findByIdAndUpdate(
    existing._id,
    {
      $set: {
        title: nextTitle,
        batchIds: uniqBatchIds.map((id) => new mongoose.Types.ObjectId(id)),
        subjectId: new mongoose.Types.ObjectId(nextSubjectId),
        sections: nextSections,
        items: builtItems,
        maxMarks,
        opensAt: openD,
        closesAt: closeD,
        durationMin: dur,
        negativeMarks: fromCents(toCents(nextNeg)),
        shuffle: nextShuffle,
        published: nextPublished,
      },
      $inc: { editVersion: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  // Correction #4: notify eligible students if a published test changed or was unpublished!
  if (!existing.published && nextPublished) {
    await notifyTestStudents(updated, {
      type: 'test_published',
      title: `New test: ${updated.title}`,
      body: `Duration ${updated.durationMin} min · Max ${updated.maxMarks} marks.`,
      dedupeSuffix: `pub:${updated.editVersion}`,
    });
  } else if (existing.published && !nextPublished) {
    await notifyTestStudents(existing, {
      type: 'test_updated',
      title: `Test unpublished: ${existing.title}`,
      body: 'This test has been moved back to draft by your teacher.',
      dedupeSuffix: `unpub:${updated.editVersion}`,
    });
  } else if (existing.published && nextPublished) {
    await notifyTestStudents(updated, {
      type: 'test_updated',
      title: `Test updated: ${updated.title}`,
      body: 'Details for this upcoming test were updated. Please check before starting.',
      dedupeSuffix: `upd:${updated.editVersion}`,
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'test.update',
    entity: 'tests',
    entityId: updated._id,
    after: { published: updated.published, editVersion: updated.editVersion },
  });

  return { id: String(updated._id), ...updated, _id: undefined };
}

export async function publishTest({ actor, testId }) {
  return updateTest({ actor, testId, data: { published: true } });
}

export async function listTests({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const now = getNow();
  // Lazy daily quiz auto-creation if the server slept!
  if (!query.kind || query.kind === 'daily' || query.kind === 'all') {
    const { ensureAutoDailyQuizzesForDate } = await import('./quizzesAndOffline.service.js');
    await ensureAutoDailyQuizzesForDate(getTodayIST()).catch(() => {});
  }
  const filter = {};
  if (query.kind && query.kind !== 'all') {
    filter.kind = query.kind;
  } else {
    filter.kind = { $in: ['test', 'daily', 'dpp', 'offline'] };
  }
  if (query.subjectId) filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.batchId) filter.batchIds = new mongoose.Types.ObjectId(query.batchId);
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (safe) filter.title = { $regex: safe, $options: 'i' };
  }

  if (actor.role === 'teacher') {
    const activeBatches = await Batch.find({
      status: 'active',
      'teaching.teacherId': actor._id,
    })
      .select('_id teaching')
      .lean();
    const taughtBatchIds = activeBatches.map((b) => b._id);
    if (!taughtBatchIds.length) {
      return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    const candidates = await Test.find({ ...filter, batchIds: { $in: taughtBatchIds } })
      .sort({ opensAt: -1 })
      .lean();
    const batchMap = new Map(activeBatches.map((b) => [String(b._id), b]));
    const visible = candidates.filter((t) =>
      (t.batchIds || []).every((bid) => {
        const b = batchMap.get(String(bid));
        return (
          b &&
          (b.teaching || []).some(
            (x) => String(x.teacherId) === String(actor._id) && String(x.subjectId) === String(t.subjectId)
          )
        );
      })
    );
    const total = visible.length;
    const paged = visible.slice(skip, skip + limit);
    return {
      items: await enrichTestsForStaff(paged),
      meta: buildPaginationMeta({ page, limit, total }),
    };
  }

  if (actor.role === 'admin') {
    if (query.published === 'true') filter.published = true;
    if (query.published === 'false') filter.published = false;
    const [total, docs] = await Promise.all([
      Test.countDocuments(filter),
      Test.find(filter).sort({ opensAt: -1 }).skip(skip).limit(limit).lean(),
    ]);
    return {
      items: await enrichTestsForStaff(docs),
      meta: buildPaginationMeta({ page, limit, total }),
    };
  }

  // Student or Parent
  let targetStudentIds = [];
  if (actor.role === 'student') {
    targetStudentIds = [actor._id];
  } else if (actor.role === 'parent') {
    const kids = await User.find({
      role: 'student',
      'studentProfile.parentIds': actor._id,
    })
      .select('_id name studentProfile.admissionNo')
      .lean();
    if (!kids.length) return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    if (query.studentId) {
      const match = kids.find((k) => String(k._id) === String(query.studentId));
      if (!match) {
        throw new AppError('Child not found or not linked to your account.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      targetStudentIds = [match._id];
    } else {
      targetStudentIds = kids.map((k) => k._id);
    }
  }

  filter.published = true;
  const [enrollments, attempts] = await Promise.all([
    Enrollment.find({ studentId: { $in: targetStudentIds } })
      .select('studentId batchId status from to subjectIds')
      .lean(),
    Attempt.find({ studentId: { $in: targetStudentIds } }).lean(),
  ]);

  const attemptTestIds = attempts.map((a) => a.testId);
  const enrBatchIds = [...new Set(enrollments.map((e) => String(e.batchId)))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const candidates = await Test.find({
    ...filter,
    $or: [{ batchIds: { $in: enrBatchIds } }, { _id: { $in: attemptTestIds } }],
  })
    .select('-items.correctedCorrect -items.voidReason -items.correctionNote')
    .sort({ opensAt: -1 })
    .lean();

  const [subjects, batches, kidsUsers] = await Promise.all([
    Subject.find({ _id: { $in: [...new Set(candidates.map((c) => String(c.subjectId)))] } }).select('name').lean(),
    Batch.find({ _id: { $in: enrBatchIds } }).select('name').lean(),
    actor.role === 'parent'
      ? User.find({ _id: { $in: targetStudentIds } }).select('name studentProfile.admissionNo').lean()
      : Promise.resolve([]),
  ]);
  const subjMap = new Map(subjects.map((s) => [String(s._id), s.name]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const kidMap = new Map(kidsUsers.map((k) => [String(k._id), k]));

  // Lazy auto-submit any overdue in_progress attempts!
  const attMap = new Map();
  for (let a of attempts) {
    if (a.status === 'in_progress') {
      a = await finalizeOverdueAttemptIfNeeded(a, now);
    }
    attMap.set(`${String(a.studentId)}::${String(a.testId)}`, a);
  }

  const rows = [];
  for (const sid of targetStudentIds) {
    const sEnrs = enrollments.filter((e) => String(e.studentId) === String(sid));
    for (const t of candidates) {
      let att = attMap.get(`${String(sid)}::${String(t._id)}`) || null;
      const tBatchSet = new Set((t.batchIds || []).map(String));
      const matchingActive = sEnrs.find(
        (e) =>
          e.status === 'active' &&
          tBatchSet.has(String(e.batchId)) &&
          enrollmentTakesSubject(e, t.subjectId)
      );
      if (!att && !matchingActive) continue; // Left students without an attempt don't see new unattempted tests

      const opensDateIST = t.date || toISTDateString(t.opensAt);
      const isLateJoiner = Boolean(matchingActive && matchingActive.from > opensDateIST);
      const isOffline = t.kind === 'offline';
      const isOpen = !isOffline && now >= new Date(t.opensAt) && now < new Date(t.closesAt);
      const isClosed = isOffline ? Boolean(t.published) : now >= new Date(t.closesAt);
      const effMax = isOffline ? t.maxMarks : getEffectiveMaxMarks(t);

      let displayStatus = 'upcoming';
      if (att?.status === 'absent') displayStatus = 'absent';
      else if (att?.status === 'in_progress') displayStatus = 'in_progress';
      else if (att?.status === 'submitted' || att?.status === 'auto_submitted') {
        displayStatus = isAttemptMarkingPending(att) ? 'marking_pending' : 'completed';
      } else if (isOpen) displayStatus = isLateJoiner ? 'optional' : 'available';
      else if (isClosed) displayStatus = isLateJoiner ? 'optional' : 'missed';

      const kid = kidMap.get(String(sid));
      rows.push({
        id: String(t._id),
        kind: t.kind,
        date: t.date || '',
        isAutoGenerated: Boolean(t.isAutoGenerated),
        title: t.title,
        subjectId: String(t.subjectId),
        subjectName: subjMap.get(String(t.subjectId)) || '',
        batchId: String(att?.batchId || matchingActive?.batchId || ''),
        batchName: batchMap.get(String(att?.batchId || matchingActive?.batchId || '')) || '',
        ...(actor.role === 'parent'
          ? {
              studentId: String(sid),
              studentName: kid?.name || '',
              admissionNo: kid?.studentProfile?.admissionNo || '',
            }
          : {}),
        questionCount: (t.items || []).length,
        maxMarks: t.maxMarks,
        effectiveMaxMarks: effMax,
        opensAt: t.opensAt,
        closesAt: t.closesAt,
        durationMin: t.durationMin,
        negativeMarks: t.negativeMarks,
        shuffle: Boolean(t.shuffle),
        isOptional: isLateJoiner,
        isClosed,
        canStart: actor.role === 'student' && !isOffline && !att && Boolean(matchingActive) && isOpen,
        canResume: actor.role === 'student' && !isOffline && att?.status === 'in_progress',
        canReview: Boolean(!isOffline && att && att.status !== 'in_progress' && isClosed),
        displayStatus,
        attempt: att
          ? {
              id: String(att._id),
              status: att.status,
              gradingStatus: att.gradingStatus || 'complete',
              startedAt: att.startedAt,
              deadlineAt: att.deadlineAt,
              submittedAt: att.submittedAt,
              score:
                att.status === 'in_progress' || isAttemptMarkingPending(att)
                  ? null
                  : att.score,
              notScored: Boolean(att.notScored),
            }
          : null,
      });
    }
  }

  const total = rows.length;
  return {
    items: rows.slice(skip, skip + limit),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

async function enrichTestsForStaff(docs) {
  if (!docs.length) return [];
  const subjIds = [...new Set(docs.map((d) => String(d.subjectId)))];
  const batchIds = [...new Set(docs.flatMap((d) => (d.batchIds || []).map(String)))];
  const testIds = docs.map((d) => d._id);
  const [subjects, batches, attemptCounts] = await Promise.all([
    Subject.find({ _id: { $in: subjIds } }).select('name').lean(),
    Batch.find({ _id: { $in: batchIds } }).select('name').lean(),
    Attempt.aggregate([
      { $match: { testId: { $in: testIds } } },
      { $group: { _id: '$testId', count: { $sum: 1 } } },
    ]),
  ]);
  const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
  const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const cMap = new Map(attemptCounts.map((c) => [String(c._id), c.count]));
  const now = getNow();
  return docs.map((t) => ({
    id: String(t._id),
    kind: t.kind,
    date: t.date || '',
    isAutoGenerated: Boolean(t.isAutoGenerated),
    title: t.title,
    subjectId: String(t.subjectId),
    subjectName: sMap.get(String(t.subjectId)) || '',
    batchIds: (t.batchIds || []).map(String),
    batchNames: (t.batchIds || []).map((id) => bMap.get(String(id)) || '').filter(Boolean),
    questionCount: (t.items || []).length,
    maxMarks: t.maxMarks,
    effectiveMaxMarks: getEffectiveMaxMarks(t),
    originalMaxMarks: t.originalMaxMarks,
    opensAt: t.opensAt,
    closesAt: t.closesAt,
    durationMin: t.durationMin,
    negativeMarks: t.negativeMarks,
    shuffle: Boolean(t.shuffle),
    published: Boolean(t.published),
    attemptCount: cMap.get(String(t._id)) || 0,
    isLocked: (cMap.get(String(t._id)) || 0) > 0,
    isClosed: now >= new Date(t.closesAt),
    regradeVersion: t.regradeVersion || 0,
    editVersion: t.editVersion || 0,
    createdAt: t.createdAt,
  }));
}

export async function getTestById({ actor, testId }) {
  const test = await Test.findById(testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  if (actor.role === 'admin' || actor.role === 'teacher') {
    await assertStaffTestAccess(test, actor);
    const qIds = (test.items || []).map((i) => i.questionId);
    const [questions, subjects, batches, attemptCount] = await Promise.all([
      Question.find({ _id: { $in: qIds } }).lean(),
      Subject.findById(test.subjectId).select('name units').lean(),
      Batch.find({ _id: { $in: test.batchIds || [] } }).select('name').lean(),
      Attempt.countDocuments({ testId: test._id }),
    ]);
    const qMap = new Map(questions.map((q) => [String(q._id), q]));
    const topicNameMap = new Map();
    for (const u of subjects?.units || []) {
      for (const tp of u.topics || []) topicNameMap.set(String(tp._id), tp.name);
    }
    return {
      id: String(test._id),
      title: test.title,
      subjectId: String(test.subjectId),
      subjectName: subjects?.name || '',
      batchIds: (test.batchIds || []).map(String),
      batchNames: batches.map((b) => b.name),
      opensAt: test.opensAt,
      closesAt: test.closesAt,
      durationMin: test.durationMin,
      negativeMarks: test.negativeMarks,
      shuffle: Boolean(test.shuffle),
      published: Boolean(test.published),
      maxMarks: test.maxMarks,
      effectiveMaxMarks: getEffectiveMaxMarks(test),
      originalMaxMarks: test.originalMaxMarks,
      attemptCount,
      isLocked: attemptCount > 0,
      isClosed: getNow() >= new Date(test.closesAt),
      items: (test.items || []).map((it) => {
        const q = qMap.get(String(it.questionId));
        return {
          questionId: String(it.questionId),
          marks: it.marks,
          voided: Boolean(it.voided),
          voidReason: it.voidReason || '',
          correctedCorrect: it.correctedCorrect ? it.correctedCorrect.map(String) : null,
          correctionNote: it.correctionNote || '',
          question: q
            ? {
                id: String(q._id),
                type: q.type,
                text: q.text,
                topicId: String(q.topicId),
                topicName: topicNameMap.get(String(q.topicId)) || '',
                hasImage: Boolean(q.image?.publicId),
                options: (q.options || []).map((o) => ({ id: String(o._id), text: o.text })),
                correct: (q.correct || []).map(String),
                explanation: q.explanation || '',
                difficulty: q.difficulty,
                status: q.status,
              }
            : null,
        };
      }),
    };
  }

  // Student or Parent NEVER receives questions, correct answers, or explanations from GET /tests/:id!
  if (!test.published) {
    throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const now = getNow();
  const studentId = actor.role === 'student' ? actor._id : null;
  let att = null;
  if (studentId) {
    att = await Attempt.findOne({ testId: test._id, studentId }).lean();
    if (att) att = await finalizeOverdueAttemptIfNeeded(att, now);
    const activeEnr = await Enrollment.findOne({
      studentId,
      batchId: { $in: test.batchIds || [] },
      status: 'active',
    }).lean();
    if (!att && (!activeEnr || !enrollmentTakesSubject(activeEnr, test.subjectId))) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  } else {
    // Parent
    const kids = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id }).select('_id').lean();
    const kidIds = kids.map((k) => k._id);
    const hasAccess =
      (await Enrollment.exists({ studentId: { $in: kidIds }, batchId: { $in: test.batchIds || [] } })) ||
      (await Attempt.exists({ studentId: { $in: kidIds }, testId: test._id }));
    if (!hasAccess) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const subj = await Subject.findById(test.subjectId).select('name').lean();
  return {
    id: String(test._id),
    title: test.title,
    subjectId: String(test.subjectId),
    subjectName: subj?.name || '',
    sections: [...(test.sections || [])]
      .sort((a, b) => a.order - b.order)
      .map((s) => ({ id: String(s._id), title: s.title, order: s.order })),
    questionCount: (test.items || []).length,
    maxMarks: test.maxMarks,
    effectiveMaxMarks: getEffectiveMaxMarks(test),
    opensAt: test.opensAt,
    closesAt: test.closesAt,
    durationMin: test.durationMin,
    negativeMarks: test.negativeMarks,
    shuffle: Boolean(test.shuffle),
    isClosed: now >= new Date(test.closesAt),
    serverNow: now.toISOString(),
    attempt: att
      ? {
          id: String(att._id),
          status: att.status,
          gradingStatus: att.gradingStatus || 'complete',
          startedAt: att.startedAt,
          deadlineAt: att.deadlineAt,
          submittedAt: att.submittedAt,
          score:
            att.status === 'in_progress' || isAttemptMarkingPending(att)
              ? null
              : att.score,
          notScored: Boolean(att.notScored),
        }
      : null,
  };
}

/**
 * Starts OR resumes a student's single attempt.
 * - Late joiners may start while open.
 * - Transferred/withdrawn students CANNOT start a new attempt (403), but MAY resume/finish an active in_progress attempt (Correction #5)!
 * - Returns exact questionOrder, optionOrders, saved answers AND per-question `clientSeq` (Correction #2).
 */
export async function startOrResumeAttempt({ actor, testId }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can take tests.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  const test = await Test.findById(testId).lean();
  if (!test || !test.published) {
    throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (test.kind === 'offline') {
    throw new AppError('Offline exams cannot be attempted online.', {
      statusCode: 400,
      code: 'OFFLINE_EXAM',
    });
  }
  if (test.kind === 'revision' && String(test.studentId) !== String(actor._id)) {
    throw new AppError('This revision quiz belongs to another student.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  let existing = await Attempt.findOne({ testId: test._id, studentId: actor._id }).lean();
  if (existing) {
    existing = await finalizeOverdueAttemptIfNeeded(existing, now);
    return buildAttemptPayload({ actor, test, attempt: existing, now });
  }

  // Starting a brand new attempt requires active enrollment!
  const activeEnr = await Enrollment.findOne({
    studentId: actor._id,
    batchId: { $in: test.batchIds || [] },
    status: 'active',
  })
    .select('batchId subjectIds')
    .lean();
  if (!activeEnr || !enrollmentTakesSubject(activeEnr, test.subjectId)) {
    throw new AppError('Only students currently enrolled in this batch and subject can start this test.', {
      statusCode: 403,
      code: 'NOT_ENROLLED_IN_BATCH',
    });
  }

  if (now < new Date(test.opensAt)) {
    throw new AppError('This test has not opened yet.', {
      statusCode: 400,
      code: 'TEST_NOT_OPEN',
    });
  }
  if (now >= new Date(test.closesAt)) {
    throw new AppError('This test has closed.', {
      statusCode: 400,
      code: 'TEST_CLOSED',
    });
  }
  if (!(test.items || []).length) {
    throw new AppError('This test has no questions.', {
      statusCode: 400,
      code: 'EMPTY_TEST',
    });
  }

  const qIds = test.items.map((i) => i.questionId);
  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id topicId options._id')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  // Shuffle ONLY inside each section (sections always remain in order)!
  const orderedSections = [...(test.sections || [])].sort((a, b) => a.order - b.order);
  let questionOrder;
  if (orderedSections.length > 0) {
    questionOrder = [];
    for (const sec of orderedSections) {
      const secQIds = test.items
        .filter((i) => String(i.sectionId || '') === String(sec._id))
        .map((i) => i.questionId);
      questionOrder.push(...(test.shuffle ? shuffleArray(secQIds) : secQIds));
    }
    const secIdSet = new Set(orderedSections.map((s) => String(s._id)));
    const leftovers = test.items
      .filter((i) => !secIdSet.has(String(i.sectionId || '')))
      .map((i) => i.questionId);
    if (leftovers.length) questionOrder.push(...(test.shuffle ? shuffleArray(leftovers) : leftovers));
  } else {
    questionOrder = test.shuffle ? shuffleArray(qIds) : qIds;
  }

  const optionOrders = qIds.map((qid) => {
    const q = qMap.get(String(qid));
    const optIds = (q?.options || []).map((o) => o._id);
    return {
      questionId: qid,
      optionIds: test.shuffle ? shuffleArray(optIds) : optIds,
    };
  });
  const initialAnswers = qIds.map((qid) => ({
    questionId: qid,
    topicId: qMap.get(String(qid))?.topicId,
    selected: [],
    numericAnswer: '',
    textAnswer: '',
    markedForReview: false,
    clientSeq: 0,
    isCorrect: null,
    marks: null,
    needsManualGrading: false,
    manualFeedback: '',
  }));

  // Untimed DPP has durationMin = null -> deadlineAt = closesAt!
  const deadlineAt = test.durationMin
    ? new Date(Math.min(now.getTime() + test.durationMin * 60_000, new Date(test.closesAt).getTime()))
    : new Date(test.closesAt);

  try {
    const created = await Attempt.create({
      testId: test._id,
      studentId: actor._id,
      batchId: activeEnr.batchId,
      status: 'in_progress',
      startedAt: now,
      deadlineAt,
      answers: initialAnswers,
      questionOrder,
      optionOrders,
    });
    return buildAttemptPayload({ actor, test, attempt: created.toObject(), now });
  } catch (err) {
    if (err?.code === 11000) {
      // Double-click start race — return the existing attempt safely!
      let raced = await Attempt.findOne({ testId: test._id, studentId: actor._id }).lean();
      raced = await finalizeOverdueAttemptIfNeeded(raced, now);
      return buildAttemptPayload({ actor, test, attempt: raced, now });
    }
    throw err;
  }
}

async function buildAttemptPayload({ actor, test, attempt, now = getNow() }) {
  const isStaff = actor.role === 'admin' || actor.role === 'teacher';
  const testClosed = now >= new Date(test.closesAt);
  const qIds = (attempt.questionOrder?.length ? attempt.questionOrder : test.items.map((i) => i.questionId));
  // Staff / eligible post-close review needs +modelAnswer; zero-leak enforced per question below!
  const questions = await Question.find({ _id: { $in: qIds } }).select('+modelAnswer').lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));
  const itemMap = new Map((test.items || []).map((i) => [String(i.questionId), i]));
  const sectionTitleMap = new Map((test.sections || []).map((s) => [String(s._id), s.title]));
  const optOrderMap = new Map(
    (attempt.optionOrders || []).map((oo) => [String(oo.questionId), oo.optionIds.map(String)])
  );
  const ansMap = new Map((attempt.answers || []).map((a) => [String(a.questionId), a]));

  // Correction #6: check cross-test open leaks for students & parents!
  let blockedByOtherOpenTest = new Set();
  if (!isStaff && testClosed && attempt.status !== 'in_progress') {
    blockedByOtherOpenTest = await getQuestionIdsInOpenTestsForStudent(
      attempt.studentId,
      qIds,
      now
    );
  }

  const canRevealReviewGlobal = isStaff || (testClosed && attempt.status !== 'in_progress');
  const effMax = getEffectiveMaxMarks(test);
  const isPending = isAttemptMarkingPending(attempt);

  const renderedQuestions = [];
  for (const rawQid of qIds) {
    const qid = String(rawQid);
    const q = qMap.get(qid);
    const item = itemMap.get(qid);
    const ans = ansMap.get(qid);
    if (!q || !item) continue;

    const storedOrder = optOrderMap.get(qid);
    const rawOptMap = new Map((q.options || []).map((o) => [String(o._id), o]));
    const orderedOptions = storedOrder?.length
      ? storedOrder.map((oid) => rawOptMap.get(oid)).filter(Boolean)
      : q.options || [];

    const revealThis = canRevealReviewGlobal && !blockedByOtherOpenTest.has(qid);

    const correctKey =
      Array.isArray(item.correctedCorrect) && item.correctedCorrect.length > 0
        ? item.correctedCorrect.map(String)
        : (q.correct || []).map(String);

    const itemNumAnswer =
      item.correctedNumericalAnswer !== undefined
        ? item.correctedNumericalAnswer
        : q.numericalAnswer;
    const itemNumTol =
      item.correctedTolerance !== undefined
        ? item.correctedTolerance
        : q.numericalTolerance ?? '0';
    const itemAccepted =
      Array.isArray(item.correctedAcceptedAnswers) && item.correctedAcceptedAnswers.length > 0
        ? item.correctedAcceptedAnswers
        : q.acceptedAnswers || [];
    const itemCaseSensitive =
      item.correctedCaseSensitive !== undefined
        ? Boolean(item.correctedCaseSensitive)
        : Boolean(q.caseSensitive);

    renderedQuestions.push({
      questionId: qid,
      sectionId: item.sectionId ? String(item.sectionId) : null,
      sectionTitle: item.sectionId ? sectionTitleMap.get(String(item.sectionId)) || '' : '',
      type: q.type,
      text: q.text,
      marks: item.marks,
      maxLength: q.type === 'descriptive' ? q.maxLength || 2000 : undefined,
      formatHint: q.type === 'numerical' ? NUMERICAL_FORMAT_HINT : undefined,
      voided: Boolean(item.voided),
      hasImage: Boolean(q.image?.publicId),
      options: orderedOptions.map((o) => ({ id: String(o._id), text: o.text })),
      selected: (ans?.selected || []).map(String),
      numericAnswer: typeof ans?.numericAnswer === 'string' ? ans.numericAnswer : '',
      textAnswer: typeof ans?.textAnswer === 'string' ? ans.textAnswer : '',
      markedForReview: Boolean(ans?.markedForReview),
      needsManualGrading: Boolean(ans?.needsManualGrading && !item.voided),
      clientSeq: Number(ans?.clientSeq || 0),
      ...(revealThis
        ? {
            ...(q.type === 'single' || q.type === 'multiple' || q.type === 'truefalse'
              ? { correct: correctKey }
              : {}),
            ...(q.type === 'numerical'
              ? { numericalAnswer: itemNumAnswer, numericalTolerance: itemNumTol }
              : {}),
            ...(q.type === 'fillblank'
              ? { acceptedAnswers: itemAccepted, caseSensitive: itemCaseSensitive }
              : {}),
            ...(q.type === 'descriptive' ? { modelAnswer: q.modelAnswer || '' } : {}),
            explanation: q.explanation || '',
            isCorrect: ans?.isCorrect ?? null,
            // Never expose null/ungraded descriptive answer as 0 earned marks!
            earnedMarks: ans?.needsManualGrading && !item.voided ? null : ans?.marks ?? null,
            manualFeedback: ans?.manualFeedback || '',
            voidReason: item.voidReason || '',
          }
        : {}),
      ...(canRevealReviewGlobal && !revealThis
        ? {
            answerWithheldReason: 'This question is in another open test and its solution will be revealed once that test closes.',
          }
        : {}),
    });
  }

  const answeredCount = (attempt.answers || []).filter((a) => isAnswerProvided(a)).length;
  const markedCount = (attempt.answers || []).filter((a) => Boolean(a.markedForReview)).length;
  const sectionSummaries = buildSectionSummaries(
    test,
    ansMap,
    canRevealReviewGlobal && !isPending && !attempt.notScored
  );

  return {
    id: String(attempt._id),
    testId: String(test._id),
    testTitle: test.title,
    studentId: String(attempt.studentId),
    batchId: String(attempt.batchId),
    status: attempt.status,
    gradingStatus: attempt.gradingStatus || 'complete',
    gradingRevision: Number(attempt.gradingRevision || 0),
    startedAt: attempt.startedAt,
    deadlineAt: attempt.deadlineAt,
    submittedAt: attempt.submittedAt,
    serverNow: now.toISOString(),
    isClosed: testClosed,
    reviewUnlocked: canRevealReviewGlobal,
    durationMin: test.durationMin,
    negativeMarks: test.negativeMarks,
    maxMarks: test.maxMarks,
    effectiveMaxMarks: effMax,
    originalMaxMarks: test.originalMaxMarks,
    // NEVER show partial/ungraded score while marking is pending!
    score: attempt.status === 'in_progress' || isPending ? null : attempt.score,
    notScored: Boolean(attempt.notScored),
    sections: sectionSummaries,
    answeredCount,
    markedCount,
    totalQuestions: renderedQuestions.length,
    questions:
      attempt.status === 'in_progress' || canRevealReviewGlobal
        ? renderedQuestions
        : [],
  };
}

export async function getAttemptById({ actor, attemptId }) {
  let attempt = await Attempt.findById(attemptId).lean();
  if (!attempt) throw new AppError('Attempt not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const test = await Test.findById(attempt.testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  if (actor.role === 'student') {
    if (String(attempt.studentId) !== String(actor._id)) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  } else if (actor.role === 'parent') {
    const linked = await User.exists({
      _id: attempt.studentId,
      role: 'student',
      'studentProfile.parentIds': actor._id,
    });
    if (!linked) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  } else {
    await assertStaffTestAccess(test, actor);
  }

  const now = getNow();
  attempt = await finalizeOverdueAttemptIfNeeded(attempt, now);
  return buildAttemptPayload({ actor, test, attempt, now });
}

/**
 * Autosaves answers with per-question monotonic `clientSeq`!
 * - Out-of-order stale requests (`incomingSeq <= storedSeq`) are safely ignored.
 * - Multi-device updates to different questions never overwrite each other.
 * - Accepts saves up to 5s grace after `deadlineAt` (Correction #3); NEVER later!
 * - Transferred/withdrawn students may still finish an existing `in_progress` attempt (Correction #5).
 */
export async function autosaveAttempt({ actor, attemptId, updates = [] }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can save answers.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  let attempt = await Attempt.findById(attemptId).lean();
  if (!attempt) throw new AppError('Attempt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (String(attempt.studentId) !== String(actor._id)) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (attempt.status !== 'in_progress') {
    throw new AppError('This attempt has already been submitted.', {
      statusCode: 409,
      code: 'ATTEMPT_CLOSED',
    });
  }

  const cutoffMs = new Date(attempt.deadlineAt).getTime() + SUBMIT_GRACE_MS;
  if (now.getTime() > cutoffMs) {
    await finalizeOverdueAttemptIfNeeded(attempt, now);
    throw new AppError('Deadline has passed. Your attempt was automatically submitted.', {
      statusCode: 409,
      code: 'DEADLINE_PASSED',
    });
  }

  const test = await Test.findById(attempt.testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const qIds = (test.items || []).map((i) => i.questionId);
  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id type options._id maxLength')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  const applied = [];
  const ignored = [];

  for (const upd of updates) {
    const qid = String(upd.questionId || '');
    const q = qMap.get(qid);
    if (!q) continue;

    const incomingSeq = Math.floor(Number(upd.clientSeq || 0));
    if (!Number.isFinite(incomingSeq) || incomingSeq < 1) continue;

    const setFields = {
      'answers.$[elem].clientSeq': incomingSeq,
    };
    if (q.type === 'numerical') {
      // Addition #7: autosave accepts incomplete text (e.g. "-", "3.") up to 20 chars!
      setFields['answers.$[elem].numericAnswer'] = String(upd.numericAnswer ?? '').slice(0, NUMERICAL_MAX_LEN);
      setFields['answers.$[elem].selected'] = [];
    } else if (q.type === 'fillblank') {
      setFields['answers.$[elem].textAnswer'] = String(upd.textAnswer ?? '').slice(0, 200);
      setFields['answers.$[elem].selected'] = [];
    } else if (q.type === 'descriptive') {
      const cap = Math.min(5000, Math.max(100, q.maxLength || 2000));
      setFields['answers.$[elem].textAnswer'] = String(upd.textAnswer ?? '').slice(0, cap);
      setFields['answers.$[elem].selected'] = [];
    } else {
      const optSet = new Set((q.options || []).map((o) => String(o._id)));
      let selected = [...new Set((upd.selected || []).map(String))].filter((id) => optSet.has(id));
      if (q.type !== 'multiple' && selected.length > 1) {
        selected = [selected[0]];
      }
      setFields['answers.$[elem].selected'] = selected.map((id) => new mongoose.Types.ObjectId(id));
    }
    if (upd.markedForReview !== undefined) {
      setFields['answers.$[elem].markedForReview'] = Boolean(upd.markedForReview);
    }

    // Atomic conditional update: ONLY apply if `status === 'in_progress'` AND `clientSeq < incomingSeq`!
    // Put $elemMatch in the main filter so MongoDB does NOT bump updatedAt on non-matching stale writes.
    const res = await Attempt.updateOne(
      {
        _id: attempt._id,
        status: 'in_progress',
        answers: {
          $elemMatch: {
            questionId: q._id,
            clientSeq: { $lt: incomingSeq },
          },
        },
      },
      { $set: setFields },
      {
        arrayFilters: [
          {
            'elem.questionId': q._id,
            'elem.clientSeq': { $lt: incomingSeq },
          },
        ],
      }
    );

    if (res.modifiedCount > 0) applied.push({ questionId: qid, clientSeq: incomingSeq });
    else ignored.push({ questionId: qid, clientSeq: incomingSeq });
  }

  return {
    applied,
    ignored,
    serverNow: now.toISOString(),
    deadlineAt: attempt.deadlineAt,
  };
}

/**
 * Manual submit — atomic, safe to repeat/double-click, 5s grace window after deadline (Correction #3).
 */
export async function submitAttempt({ actor, attemptId }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can submit tests.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  let attempt = await Attempt.findById(attemptId).lean();
  if (!attempt) throw new AppError('Attempt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (String(attempt.studentId) !== String(actor._id)) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const test = await Test.findById(attempt.testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  // Repeat submit returns the finalized attempt idempotently!
  if (attempt.status !== 'in_progress') {
    return buildAttemptPayload({ actor, test, attempt, now });
  }

  const cutoffMs = new Date(attempt.deadlineAt).getTime() + SUBMIT_GRACE_MS;
  const finalStatus = now.getTime() > cutoffMs ? 'auto_submitted' : 'submitted';
  const submittedAt =
    finalStatus === 'auto_submitted' ? new Date(attempt.deadlineAt) : now;

  const qIds = (test.items || []).map((i) => i.questionId);
  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id topicId type correct numericalAnswer numericalTolerance acceptedAnswers caseSensitive')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  const graded = gradeAttemptPure({
    test,
    questionsById: qMap,
    answers: attempt.answers || [],
  });

  // Addition #5: every submit path sets gradingStatus & score=null while pending!
  const updated = await Attempt.findOneAndUpdate(
    { _id: attempt._id, status: 'in_progress' },
    {
      $set: {
        status: finalStatus,
        submittedAt,
        score: graded.score,
        notScored: graded.notScored,
        gradingStatus: graded.gradingStatus,
        answers: graded.gradedAnswers,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  const finalAttempt = updated || (await Attempt.findById(attempt._id).lean());
  if (test.kind === 'revision' && updated) {
    try {
      const { applyRevisionAttemptResults } = await import('./revision.service.js');
      await applyRevisionAttemptResults({ test, attempt: finalAttempt, now });
    } catch {
      // Never break attempt submission if spaced-repetition update fails.
    }
  }
  return buildAttemptPayload({ actor, test, attempt: finalAttempt, now });
}

/**
 * Authorized fresh signed URL for a question image during a long test or review.
 * - Staff: allowed if teaching/admin.
 * - Student: allowed ONLY while having an `in_progress` attempt OR post-close review on this test!
 * - Parent: allowed ONLY post-close if child attempted.
 */
export async function getTestQuestionImageUrl({ actor, testId, questionId }) {
  const test = await Test.findById(testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const inTest = (test.items || []).some((i) => String(i.questionId) === String(questionId));
  if (!inTest) throw new AppError('Question not in this test.', { statusCode: 404, code: 'NOT_FOUND' });

  if (actor.role === 'admin' || actor.role === 'teacher') {
    await assertStaffTestAccess(test, actor);
  } else if (actor.role === 'student') {
    const now = getNow();
    const att = await Attempt.findOne({ testId: test._id, studentId: actor._id })
      .select('status')
      .lean();
    if (!att) throw new AppError('Start the test to view question images.', { statusCode: 403, code: 'FORBIDDEN' });
    const isClosed = now >= new Date(test.closesAt);
    if (att.status !== 'in_progress' && !isClosed) {
      throw new AppError('Test images are available during the attempt or after closing.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role === 'parent') {
    const isClosed = getNow() >= new Date(test.closesAt);
    if (!isClosed) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    const kids = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id }).select('_id').lean();
    const att = await Attempt.exists({ testId: test._id, studentId: { $in: kids.map((k) => k._id) } });
    if (!att) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const q = await Question.findById(questionId).select('image').lean();
  if (!q?.image?.publicId) {
    throw new AppError('Question has no image.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return getExpiringStudyDownloadUrl(q.image, {
    ttlSec: QUESTION_IMAGE_LINK_TTL_SEC,
    attachment: false,
  });
}

/**
 * Wrong key correction or voiding a question + full regrade of all submitted/auto-submitted attempts!
 * - Confirmation #1: voided question is excluded from effectiveMaxMarks; if nothing is left, `notScored: true`, `score: null`.
 * - Optionally retires old question & creates corrected copy in the question bank.
 * - Notifies ONLY students whose score actually changed!
 */
export async function regradeTest({
  actor,
  testId,
  action,
  questionId,
  correctedCorrect,
  correctedNumericalAnswer,
  correctedTolerance,
  correctedAcceptedAnswers,
  correctedCaseSensitive,
  reason,
  alsoUpdateBank = false,
}) {
  const test = await Test.findById(testId).lean();
  await assertStaffTestAccess(test, actor);

  const itemIdx = (test.items || []).findIndex((i) => String(i.questionId) === String(questionId));
  if (itemIdx < 0) {
    throw new AppError('Question not found in this test.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const q = await Question.findById(questionId).select('+modelAnswer').lean();
  if (!q) throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const now = getNow();
  const nextItems = (test.items || []).map((i) => ({ ...i }));
  const target = nextItems[itemIdx];

  if (action === 'void') {
    target.voided = true;
    target.voidReason = String(reason || '').trim();
    target.correctedAt = now;
    target.correctedBy = actor._id;
  } else if (action === 'unvoid') {
    target.voided = false;
    target.voidReason = '';
    target.correctedAt = now;
    target.correctedBy = actor._id;
  } else if (action === 'correct_key') {
    if (q.type === 'descriptive') {
      throw new AppError('Descriptive questions do not have an auto-graded answer key. Use void/unvoid or manual marking.', {
        statusCode: 400,
        code: 'DESCRIPTIVE_NO_KEY',
      });
    } else if (q.type === 'numerical') {
      const nextAns = String(correctedNumericalAnswer ?? '').trim();
      const nextTol = String(correctedTolerance ?? '0').trim() || '0';
      if (!isValidNumericalString(nextAns, { allowNegative: true })) {
        throw new AppError(`Invalid numerical answer. ${NUMERICAL_FORMAT_HINT}`, {
          statusCode: 400,
          code: 'INVALID_NUMERICAL_ANSWER',
        });
      }
      if (!isValidNumericalString(nextTol, { allowNegative: false })) {
        throw new AppError('Tolerance must be >= 0 with up to 6 decimals.', {
          statusCode: 400,
          code: 'INVALID_TOLERANCE',
        });
      }
      target.voided = false;
      target.voidReason = '';
      target.correctedNumericalAnswer = nextAns;
      target.correctedTolerance = nextTol;
      target.correctedAt = now;
      target.correctedBy = actor._id;
      target.correctionNote = String(reason || '').trim();

      if (alsoUpdateBank && q.status === 'active') {
        await Question.updateOne({ _id: q._id }, { $set: { status: 'retired' } });
        await Question.create({
          subjectId: q.subjectId, topicId: q.topicId, type: q.type, text: q.text,
          normalizedText: q.normalizedText, image: q.image, options: [], correct: [],
          numericalAnswer: nextAns, numericalTolerance: nextTol,
          status: 'active', explanation: q.explanation, difficulty: q.difficulty,
          source: q.source, approved: q.approved, replacesQuestionId: q._id, createdBy: actor._id,
        });
      }
    } else if (q.type === 'fillblank') {
      const cs = Boolean(correctedCaseSensitive);
      const cleaned = [...new Set(
        (correctedAcceptedAnswers || [])
          .map((a) => String(a ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim())
          .filter(Boolean)
      )];
      if (!cleaned.length || cleaned.length > 20) {
        throw new AppError('Provide 1 to 20 accepted answers.', { statusCode: 400, code: 'INVALID_ACCEPTED_ANSWER' });
      }
      target.voided = false;
      target.voidReason = '';
      target.correctedAcceptedAnswers = cleaned;
      target.correctedCaseSensitive = cs;
      target.correctedAt = now;
      target.correctedBy = actor._id;
      target.correctionNote = String(reason || '').trim();

      if (alsoUpdateBank && q.status === 'active') {
        await Question.updateOne({ _id: q._id }, { $set: { status: 'retired' } });
        await Question.create({
          subjectId: q.subjectId, topicId: q.topicId, type: q.type, text: q.text,
          normalizedText: q.normalizedText, image: q.image, options: [], correct: [],
          acceptedAnswers: cleaned, caseSensitive: cs,
          status: 'active', explanation: q.explanation, difficulty: q.difficulty,
          source: q.source, approved: q.approved, replacesQuestionId: q._id, createdBy: actor._id,
        });
      }
    } else {
      const validOptSet = new Set((q.options || []).map((o) => String(o._id)));
      const cleaned = [...new Set((correctedCorrect || []).map(String))].filter((id) => validOptSet.has(id));
      if (q.type === 'multiple' && cleaned.length < 1) {
        throw new AppError('Select at least one valid correct option.', { statusCode: 400, code: 'INVALID_CORRECT_OPTIONS' });
      }
      if (q.type !== 'multiple' && cleaned.length !== 1) {
        throw new AppError('Select exactly one valid correct option.', { statusCode: 400, code: 'INVALID_CORRECT_OPTIONS' });
      }
      target.voided = false;
      target.voidReason = '';
      target.correctedCorrect = cleaned.map((id) => new mongoose.Types.ObjectId(id));
      target.correctedAt = now;
      target.correctedBy = actor._id;
      target.correctionNote = String(reason || '').trim();

      if (alsoUpdateBank && q.status === 'active') {
        await Question.updateOne({ _id: q._id }, { $set: { status: 'retired' } });
        const oldToNew = new Map();
        const newOpts = (q.options || []).map((o) => {
          const nid = new mongoose.Types.ObjectId();
          oldToNew.set(String(o._id), nid);
          return { _id: nid, text: o.text };
        });
        await Question.create({
          subjectId: q.subjectId, topicId: q.topicId, type: q.type, text: q.text,
          normalizedText: q.normalizedText, image: q.image, options: newOpts,
          correct: cleaned.map((id) => oldToNew.get(id)).filter(Boolean),
          status: 'active', explanation: q.explanation, difficulty: q.difficulty,
          source: q.source, approved: q.approved, replacesQuestionId: q._id, createdBy: actor._id,
        });
      }
    }
  } else {
    throw new AppError('Invalid regrade action.', { statusCode: 400, code: 'INVALID_ACTION' });
  }

  const originalMax = test.originalMaxMarks != null ? test.originalMaxMarks : test.maxMarks;
  const effMax = getEffectiveMaxMarks({ items: nextItems });
  const nextRegradeVer = (test.regradeVersion || 0) + 1;

  const updatedTest = await Test.findByIdAndUpdate(
    test._id,
    {
      $set: {
        items: nextItems,
        originalMaxMarks: originalMax,
        regradeVersion: nextRegradeVer,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  const allQIds = updatedTest.items.map((i) => i.questionId);
  const allQs = await Question.find({ _id: { $in: allQIds } })
    .select('_id topicId type correct numericalAnswer numericalTolerance acceptedAnswers caseSensitive')
    .lean();
  const qMap = new Map(allQs.map((x) => [String(x._id), x]));

  const attempts = await Attempt.find({
    testId: updatedTest._id,
    status: { $in: ['submitted', 'auto_submitted'] },
  }).lean();

  let changedCount = 0;
  let conflictsCount = 0;
  for (const att of attempts) {
    const graded = gradeAttemptPure({
      test: updatedTest,
      questionsById: qMap,
      answers: att.answers || [],
    });
    const prevPending = isAttemptMarkingPending(att);
    const nextPending = graded.gradingStatus === 'pending';
    const scoreChanged =
      prevPending !== nextPending ||
      att.score !== graded.score ||
      Boolean(att.notScored) !== Boolean(graded.notScored);

    // Addition #4: share gradingRevision with manual grading so concurrent writes NEVER overwrite each other!
    const expectedRev = Number(att.gradingRevision || 0);
    const saved = await Attempt.findOneAndUpdate(
      { _id: att._id, gradingRevision: expectedRev },
      {
        $set: {
          score: graded.score,
          notScored: graded.notScored,
          gradingStatus: graded.gradingStatus,
          answers: graded.gradedAnswers,
        },
        $inc: { gradingRevision: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!saved) {
      conflictsCount += 1;
      continue;
    }

    if (scoreChanged && !nextPending) {
      changedCount += 1;
      const oldLabel = prevPending ? 'marking pending' : att.notScored ? 'not scored' : `${att.score}`;
      const newLabel = graded.notScored ? 'not scored' : `${graded.score}/${graded.effectiveMaxMarks}`;
      await notifyUserWithPrefs({
        userId: att.studentId,
        type: 'test_regraded',
        title: `Score updated: ${updatedTest.title}`,
        body: `After an answer key update, your score changed from ${oldLabel} to ${newLabel}.`,
        link: '/student/tests',
        dedupeKey: `test_regrade:${updatedTest._id}:v${nextRegradeVer}:${att.studentId}`,
      });
    }
  }

  if (conflictsCount > 0) {
    throw new AppError(
      `${conflictsCount} attempt(s) were being manually graded at the same time. Please re-run regrade.`,
      { statusCode: 409, code: 'GRADING_REVISION_CONFLICT', fields: { conflictsCount } }
    );
  }

  await recordActivity({
    actorId: actor._id,
    action: `test.regrade_${action}`,
    entity: 'tests',
    entityId: updatedTest._id,
    after: { questionId: String(questionId), effectiveMaxMarks: effMax, changedCount, regradeVersion: nextRegradeVer },
  });

  return {
    testId: String(updatedTest._id),
    regradeVersion: nextRegradeVer,
    effectiveMaxMarks: effMax,
    originalMaxMarks: originalMax,
    notScored: effMax === 0,
    regradedAttempts: attempts.length,
    changedScores: changedCount,
  };
}

/**
 * Basic attempt results & question-wise accuracy for Teacher/Admin (rank/leaderboard/offline marks in 5.3!).
 */
export async function getTestResults({ actor, testId }) {
  const test = await Test.findById(testId).lean();
  await assertStaffTestAccess(test, actor);
  const now = getNow();

  const isOffline = test.kind === 'offline';
  const isClosed = isOffline ? Boolean(test.published) : now >= new Date(test.closesAt);
  const enrFilter = isOffline
    ? { batchId: { $in: test.batchIds || [] }, from: { $lte: test.date } }
    : { batchId: { $in: test.batchIds || [] }, status: 'active' };

  const [rawEnrollments, rawAttempts, qDocs, batches, subjectDoc] = await Promise.all([
    Enrollment.find(enrFilter)
      .select('studentId batchId from to subjectIds status')
      .lean(),
    Attempt.find({ testId: test._id }).lean(),
    isOffline
      ? Promise.resolve([])
      : Question.find({ _id: { $in: (test.items || []).map((i) => i.questionId) } })
          .select('_id text type topicId')
          .lean(),
    Batch.find({ _id: { $in: test.batchIds || [] } }).select('name').lean(),
    Subject.findById(test.subjectId).select('units').lean(),
  ]);

  const enrollments = isOffline
    ? rawEnrollments.filter((e) => (!e.from || e.from <= test.date) && (!e.to || test.date < e.to))
    : rawEnrollments;

  const attempts = [];
  for (let a of rawAttempts) {
    if (a.status === 'in_progress') a = await finalizeOverdueAttemptIfNeeded(a, now);
    attempts.push(a);
  }

  const attByStudent = new Map(attempts.map((a) => [String(a.studentId), a]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const opensDateIST = test.date || toISTDateString(test.opensAt);

  const studentIds = [
    ...new Set([
      ...enrollments
        .filter((e) => enrollmentTakesSubject(e, test.subjectId))
        .map((e) => String(e.studentId)),
      ...attempts.map((a) => String(a.studentId)),
    ]),
  ];
  const users = studentIds.length
    ? await User.find({ _id: { $in: studentIds } })
        .select('name studentProfile.admissionNo status')
        .lean()
    : [];
  const uMap = new Map(users.map((u) => [String(u._id), u]));

  const rows = [];
  for (const sid of studentIds) {
    const u = uMap.get(sid);
    const att = attByStudent.get(sid);
    const enr = enrollments.find((e) => String(e.studentId) === sid && enrollmentTakesSubject(e, test.subjectId));
    const isLateJoiner = Boolean(!isOffline && enr && enr.from > opensDateIST);
    let status = 'not_started';
    if (att) status = att.status;
    else if (isLateJoiner) status = 'optional';
    else if (isClosed && !isOffline) status = 'missed';

    rows.push({
      studentId: sid,
      name: u?.name || 'Student',
      admissionNo: u?.studentProfile?.admissionNo || '',
      batchName: batchMap.get(String(att?.batchId || enr?.batchId || '')) || '',
      attemptId: att ? String(att._id) : null,
      status,
      gradingStatus: att?.gradingStatus || 'complete',
      gradingRevision: Number(att?.gradingRevision || 0),
      isOptional: isLateJoiner,
      startedAt: att?.startedAt || null,
      submittedAt: att?.submittedAt || null,
      score:
        att &&
        att.status !== 'in_progress' &&
        att.status !== 'absent' &&
        !isAttemptMarkingPending(att)
          ? att.score
          : null,
      notScored: Boolean(att?.notScored),
      rank: null,
    });
  }

  // Addition #3: ranks appear ONLY after close AND when NO attempt in this test is pending manual marking!
  const hasPendingMarking = attempts.some((a) => isAttemptMarkingPending(a));
  if (isClosed && !hasPendingMarking) {
    const rankable = rows
      .filter(
        (r) =>
          (r.status === 'submitted' || r.status === 'auto_submitted') &&
          r.gradingStatus !== 'pending' &&
          !r.notScored &&
          r.score != null
      )
      .sort((a, b) => b.score - a.score);
    let prevScore = null;
    let prevRank = 0;
    for (let i = 0; i < rankable.length; i += 1) {
      const s = rankable[i].score;
      const rk = prevScore !== null && s === prevScore ? prevRank : i + 1;
      rankable[i].rank = rk;
      prevScore = s;
      prevRank = rk;
    }
  }

  const effMax = isOffline ? test.maxMarks : getEffectiveMaxMarks(test);
  const scoredAttempts = attempts.filter(
    (a) =>
      (a.status === 'submitted' || a.status === 'auto_submitted') &&
      !isAttemptMarkingPending(a) &&
      !a.notScored &&
      a.score != null
  );
  const scores = scoredAttempts.map((a) => a.score);
  const summary = {
    totalStudents: rows.length,
    submittedCount: attempts.filter((a) => a.status === 'submitted' || a.status === 'auto_submitted').length,
    pendingMarkingCount: attempts.filter((a) => isAttemptMarkingPending(a)).length,
    hasPendingMarking,
    absentCount: attempts.filter((a) => a.status === 'absent').length,
    inProgressCount: attempts.filter((a) => a.status === 'in_progress').length,
    avgScore: !hasPendingMarking && scores.length ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 100) / 100 : null,
    highestScore: !hasPendingMarking && scores.length ? Math.max(...scores) : null,
    lowestScore: !hasPendingMarking && scores.length ? Math.min(...scores) : null,
    effectiveMaxMarks: effMax,
    notScored: !isOffline && effMax === 0,
  };

  const qMap = new Map(qDocs.map((q) => [String(q._id), q]));
  const topicNameMap = new Map();
  for (const u of subjectDoc?.units || []) {
    for (const tp of u.topics || []) topicNameMap.set(String(tp._id), tp.name);
  }
  const topicAgg = new Map();
  const questionStats = (test.items || []).map((it) => {
    const qid = String(it.questionId);
    const q = qMap.get(qid);
    let attempted = 0;
    let correct = 0;
    let wrong = 0;
    let pendingMarking = 0;
    for (const a of attempts) {
      if (a.status === 'in_progress' || a.status === 'absent') continue;
      const ans = (a.answers || []).find((x) => String(x.questionId) === qid);
      if (ans && isAnswerProvided(ans)) {
        attempted += 1;
        if (isAttemptMarkingPending(a)) {
          pendingMarking += 1;
          continue;
        }
        if (ans.isCorrect === true) correct += 1;
        else if (ans.isCorrect === false) wrong += 1;
        if (!it.voided && q?.topicId && ans.isCorrect != null) {
          const tpId = String(q.topicId);
          if (!topicAgg.has(tpId)) {
            topicAgg.set(tpId, { topicId: tpId, topicName: topicNameMap.get(tpId) || 'Topic', attempted: 0, correct: 0 });
          }
          const ta = topicAgg.get(tpId);
          ta.attempted += 1;
          if (ans.isCorrect) ta.correct += 1;
        }
      }
    }
    const gradedAttempted = Math.max(0, attempted - pendingMarking);
    return {
      questionId: qid,
      text: q?.text || '',
      type: q?.type || '',
      marks: it.marks,
      voided: Boolean(it.voided),
      voidReason: it.voidReason || '',
      attempted,
      correct,
      wrong,
      pendingMarking,
      accuracyPercent: gradedAttempted > 0 ? Math.round((correct / gradedAttempted) * 100) : null,
    };
  });

  const topicAccuracy = [...topicAgg.values()].map((t) => ({
    ...t,
    accuracyPercent: t.attempted > 0 ? Math.round((t.correct / t.attempted) * 100) : null,
  }));

  return {
    testId: String(test._id),
    kind: test.kind,
    date: test.date || '',
    maxMarks: test.maxMarks,
    published: Boolean(test.published),
    title: test.title,
    isClosed,
    hasPendingMarking,
    sections: buildSectionSummaries(test),
    summary,
    rows,
    questionStats,
    topicAccuracy,
  };
}

/**
 * Manual marking queue (FE5):
 * - Addition #1: teachers see ONLY attempts from batches where they currently teach `test.subjectId`.
 * - Addition #2: opens ONLY after `test.closesAt`.
 */
export async function getManualGradingQueue({ actor, testId }) {
  const test = await Test.findById(testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  let allowedBatchIds = null;
  if (actor.role === 'teacher') {
    const batches = await Batch.find({
      _id: { $in: test.batchIds || [] },
      status: 'active',
      teaching: { $elemMatch: { teacherId: actor._id, subjectId: test.subjectId } },
    })
      .select('_id')
      .lean();
    if (!batches.length) {
      throw new AppError('You do not currently teach this subject in any batch for this test.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    allowedBatchIds = batches.map((b) => b._id);
  } else if (actor.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const now = getNow();
  if (test.kind !== 'offline' && now < new Date(test.closesAt)) {
    throw new AppError('Manual marking opens after the test closes.', {
      statusCode: 409,
      code: 'TEST_STILL_OPEN',
    });
  }

  const qIds = (test.items || []).map((i) => i.questionId);
  const descQuestions = await Question.find({ _id: { $in: qIds }, type: 'descriptive' })
    .select('+modelAnswer _id text type maxLength topicId')
    .lean();
  const descQMap = new Map(descQuestions.map((q) => [String(q._id), q]));
  const itemMap = new Map((test.items || []).map((i) => [String(i.questionId), i]));

  const attFilter = {
    testId: test._id,
    status: { $in: ['submitted', 'auto_submitted'] },
  };
  if (allowedBatchIds) attFilter.batchId = { $in: allowedBatchIds };

  const rawAttempts = await Attempt.find(attFilter).sort({ submittedAt: 1 }).lean();
  const studentIds = [...new Set(rawAttempts.map((a) => String(a.studentId)))];
  const users = studentIds.length
    ? await User.find({ _id: { $in: studentIds } }).select('name studentProfile.admissionNo').lean()
    : [];
  const uMap = new Map(users.map((u) => [String(u._id), u]));

  const items = rawAttempts.map((att) => {
    const u = uMap.get(String(att.studentId));
    const descriptiveAnswers = [];
    for (const it of test.items || []) {
      const q = descQMap.get(String(it.questionId));
      if (!q) continue;
      const ans = (att.answers || []).find((a) => String(a.questionId) === String(it.questionId));
      const textAnswer = typeof ans?.textAnswer === 'string' ? ans.textAnswer : '';
      descriptiveAnswers.push({
        questionId: String(q._id),
        text: q.text,
        modelAnswer: q.modelAnswer || '',
        maxMarks: itemMap.get(String(q._id))?.marks ?? it.marks,
        voided: Boolean(it.voided),
        textAnswer,
        isBlank: textAnswer.trim() === '',
        needsManualGrading: Boolean(ans?.needsManualGrading && !it.voided),
        marks: ans?.needsManualGrading && !it.voided ? null : ans?.marks ?? 0,
        manualFeedback: ans?.manualFeedback || '',
      });
    }
    return {
      attemptId: String(att._id),
      studentId: String(att.studentId),
      studentName: u?.name || 'Student',
      admissionNo: u?.studentProfile?.admissionNo || '',
      gradingStatus: att.gradingStatus || 'complete',
      gradingRevision: Number(att.gradingRevision || 0),
      pendingCount: descriptiveAnswers.filter((d) => d.needsManualGrading).length,
      score: isAttemptMarkingPending(att) ? null : att.score,
      descriptiveAnswers,
    };
  });

  return {
    testId: String(test._id),
    title: test.title,
    isClosed: true,
    descriptiveQuestionCount: descQuestions.length,
    effectiveMaxMarks: getEffectiveMaxMarks(test),
    attempts: items,
  };
}

/**
 * Atomic manual marking of descriptive answers (FE5):
 * - Addition #1: teacher must currently teach `test.subjectId` in `attempt.batchId`.
 * - Addition #2: only allowed after `test.closesAt`.
 * - Addition #4: shares `gradingRevision` with regrade/void (`409 GRADING_REVISION_CONFLICT`).
 * - Answer #1: full marks = true, strictly below half = false, middle = null.
 */
export async function submitManualGrades({
  actor,
  attemptId,
  expectedGradingRevision,
  grades = [],
}) {
  const attempt = await Attempt.findById(attemptId).lean();
  if (!attempt) throw new AppError('Attempt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (attempt.status !== 'submitted' && attempt.status !== 'auto_submitted') {
    throw new AppError('Only submitted attempts can be manually graded.', {
      statusCode: 409,
      code: 'ATTEMPT_NOT_SUBMITTED',
    });
  }

  const test = await Test.findById(attempt.testId).lean();
  if (!test) throw new AppError('Test not found.', { statusCode: 404, code: 'NOT_FOUND' });

  // Addition #1: strict batch + subject check for teacher!
  if (actor.role === 'teacher') {
    const allowed = await Batch.exists({
      _id: attempt.batchId,
      status: 'active',
      teaching: { $elemMatch: { teacherId: actor._id, subjectId: test.subjectId } },
    });
    if (!allowed) {
      throw new AppError('You do not currently teach this subject in this student’s batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  // Addition #2: manual marking opens ONLY after the test closes!
  const now = getNow();
  if (test.kind !== 'offline' && now < new Date(test.closesAt)) {
    throw new AppError('Manual marking opens after the test closes.', {
      statusCode: 409,
      code: 'TEST_STILL_OPEN',
    });
  }

  const itemMap = new Map((test.items || []).map((i) => [String(i.questionId), i]));
  const qIds = (test.items || []).map((i) => i.questionId);
  const questions = await Question.find({ _id: { $in: qIds } })
    .select('_id topicId type correct numericalAnswer numericalTolerance acceptedAnswers caseSensitive')
    .lean();
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  const nextAnswers = (attempt.answers || []).map((a) => ({ ...a }));
  const ansByQ = new Map(nextAnswers.map((a) => [String(a.questionId), a]));

  for (const g of grades) {
    const qid = String(g.questionId);
    const q = qMap.get(qid);
    const item = itemMap.get(qid);
    if (!q || !item) {
      throw new AppError('Question not found in this test.', { statusCode: 404, code: 'QUESTION_NOT_FOUND' });
    }
    if (q.type !== 'descriptive') {
      throw new AppError('Only descriptive questions can be manually graded.', {
        statusCode: 400,
        code: 'NOT_DESCRIPTIVE',
      });
    }
    if (item.voided) {
      throw new AppError('Voided questions cannot be graded.', { statusCode: 400, code: 'QUESTION_VOIDED' });
    }
    const maxCents = toCents(item.marks);
    const mNum = Number(g.marks);
    if (!Number.isFinite(mNum) || mNum < 0 || !hasAtMostTwoDecimals(mNum) || toCents(mNum) > maxCents) {
      throw new AppError(`Marks must be between 0 and ${item.marks} with at most 2 decimals.`, {
        statusCode: 400,
        code: 'INVALID_MARKS',
      });
    }

    const ans = ansByQ.get(qid);
    if (!ans) continue;
    ans.marks = fromCents(toCents(mNum));
    ans.isCorrect = descriptiveIsCorrect(toCents(mNum), maxCents);
    ans.needsManualGrading = false;
    ans.manualFeedback = String(g.feedback || '').trim();
    ans.gradedBy = actor._id;
    ans.gradedAt = now;
  }

  // Recompute total score across ALL non-voided items!
  const graded = gradeAttemptPure({
    test,
    questionsById: qMap,
    answers: nextAnswers,
  });

  const prevPending = isAttemptMarkingPending(attempt);
  const nextPending = graded.gradingStatus === 'pending';

  // Atomic shared revision guard (Addition #4)
  const saved = await Attempt.findOneAndUpdate(
    { _id: attempt._id, gradingRevision: Number(expectedGradingRevision) },
    {
      $set: {
        answers: graded.gradedAnswers,
        score: graded.score,
        notScored: graded.notScored,
        gradingStatus: graded.gradingStatus,
      },
      $inc: { gradingRevision: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!saved) {
    throw new AppError(
      'This attempt was just updated by another marker or a regrade. Reload and try again.',
      { statusCode: 409, code: 'GRADING_REVISION_CONFLICT' }
    );
  }

  // Notify student & linked parents when marking completes OR score changes later!
  const scoreChanged = !prevPending && attempt.score !== saved.score;
  if ((prevPending && !nextPending) || scoreChanged) {
    const student = await User.findById(attempt.studentId)
      .select('studentProfile.parentIds')
      .lean();
    const recipients = [attempt.studentId, ...(student?.studentProfile?.parentIds || [])];
    const type = prevPending ? 'test_graded' : 'test_score_updated';
    const title = prevPending
      ? `Result ready: ${test.title}`
      : `Score updated: ${test.title}`;
    const body = saved.notScored
      ? `${test.title} is marked as not scored.`
      : `Your score is ${saved.score}/${graded.effectiveMaxMarks}.`;
    await Promise.all(
      recipients.map((uid) =>
        notifyUserWithPrefs({
          userId: uid,
          type,
          title,
          body,
          link: String(uid) === String(attempt.studentId) ? '/student/tests' : '/parent/tests',
          dedupeKey: `manual_grade:${saved._id}:r${saved.gradingRevision}:${uid}`,
        }).catch(() => {})
      )
    );
  }

  await recordActivity({
    actorId: actor._id,
    action: 'attempt.manual_grade',
    entity: 'attempts',
    entityId: saved._id,
    after: {
      gradingStatus: saved.gradingStatus,
      gradingRevision: saved.gradingRevision,
      score: saved.score,
    },
  });

  return {
    attemptId: String(saved._id),
    gradingStatus: saved.gradingStatus,
    gradingRevision: saved.gradingRevision,
    score: saved.score,
    pendingManualCount: graded.pendingManualCount,
  };
}
