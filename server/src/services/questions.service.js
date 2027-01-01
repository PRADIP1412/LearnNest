import mongoose from 'mongoose';
import { parse as parseCsv } from 'csv-parse/sync';
import { Batch } from '../models/Batch.js';
import { Subject } from '../models/Subject.js';
import { Question } from '../models/Question.js';
import { Test } from '../models/Test.js';
import { Attempt } from '../models/Attempt.js';
import { AppError } from '../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import {
  isValidNumericalString,
  normalizeBlankAnswer,
  NUMERICAL_FORMAT_HINT,
} from '../utils/questionTypes.js';
import {
  deleteStudyFile,
  getExpiringStudyDownloadUrl,
  QUESTION_IMAGE_LINK_TTL_SEC,
  verifyUploadedStudyFile,
} from './studyFiles.service.js';

export const CSV_IMPORT_MAX_ROWS = 500;

export function normalizeQuestionText(raw = '') {
  return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function cleanText(raw = '') {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

function escapeRegex(s = '') {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTopicMap(subject) {
  const byId = new Map();
  const byNormName = new Map();
  for (const unit of subject?.units || []) {
    for (const topic of unit?.topics || []) {
      const info = {
        id: String(topic._id),
        name: topic.name,
        unitId: String(unit._id),
        unitTitle: unit.title,
        status: unit.status === 'retired' || topic.status === 'retired' ? 'retired' : 'active',
      };
      byId.set(info.id, info);
      const norm = normalizeQuestionText(topic.name);
      if (norm && !byNormName.has(norm)) byNormName.set(norm, info);
    }
  }
  return { byId, byNormName };
}

/**
 * Confirmation #3: teacher access strictly uses active `batch.teaching`!
 * Admin has full access. Student/Parent always get 403 on question bank.
 */
export async function getTeacherActiveSubjectIds(teacherId) {
  const batches = await Batch.find({
    status: 'active',
    'teaching.teacherId': teacherId,
  })
    .select('teaching')
    .lean();
  const ids = new Set();
  for (const b of batches) {
    for (const t of b.teaching || []) {
      if (String(t.teacherId) === String(teacherId)) {
        ids.add(String(t.subjectId));
      }
    }
  }
  return ids;
}

export async function assertQuestionBankSubjectAccess(actor, subjectId) {
  if (actor.role === 'admin') return;
  if (actor.role !== 'teacher') {
    throw new AppError('Only teachers and administrators can access the question bank.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const allowed = await Batch.exists({
    status: 'active',
    teaching: { $elemMatch: { teacherId: actor._id, subjectId } },
  });
  if (!allowed) {
    throw new AppError('You do not currently teach this subject in any active batch.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

/**
 * Deletes a question image from Cloudinary ONLY when no other Question document references it.
 * Prevents deleting shared images when editing a used question retires the old copy.
 */
async function deleteQuestionImageIfUnused(imageObj, excludeQuestionId = null) {
  if (!imageObj?.publicId) return;
  const query = { 'image.publicId': imageObj.publicId };
  if (excludeQuestionId) query._id = { $ne: excludeQuestionId };
  const stillUsed = await Question.exists(query);
  if (!stillUsed) {
    await deleteStudyFile(imageObj);
  }
}

/**
 * Validates and builds { options, correct } with stable ObjectIds.
 */
function normalizeOptionsAndCorrect({ type, options = [], correctIndices = null, correctIds = null }) {
  if (type === 'truefalse') {
    const rawOpts = Array.isArray(options) && options.length === 2
      ? options.map((o) => cleanText(typeof o === 'string' ? o : o?.text || ''))
      : ['True', 'False'];
    if (!rawOpts[0] || !rawOpts[1] || rawOpts[0].toLowerCase() === rawOpts[1].toLowerCase()) {
      throw new AppError('True/False questions must have two distinct options.', {
        statusCode: 400,
        code: 'INVALID_OPTIONS',
      });
    }
    const built = rawOpts.map((text, idx) => ({
      _id: options[idx]?._id && mongoose.isValidObjectId(options[idx]._id)
        ? new mongoose.Types.ObjectId(options[idx]._id)
        : new mongoose.Types.ObjectId(),
      text,
    }));
    let resolved = [];
    if (Array.isArray(correctIds) && correctIds.length > 0) {
      resolved = correctIds.map(String).filter((id) => built.some((o) => String(o._id) === id));
    } else if (Array.isArray(correctIndices) && correctIndices.length > 0) {
      resolved = correctIndices.map((idx) => (built[idx] ? String(built[idx]._id) : null)).filter(Boolean);
    }
    resolved = [...new Set(resolved)];
    if (resolved.length !== 1) {
      throw new AppError('True/False questions must have exactly one correct option.', {
        statusCode: 400,
        code: 'INVALID_CORRECT_OPTIONS',
      });
    }
    return { options: built, correct: resolved.map((id) => new mongoose.Types.ObjectId(id)) };
  }

  if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
    throw new AppError('Questions must have between 2 and 6 options.', {
      statusCode: 400,
      code: 'INVALID_OPTIONS',
    });
  }

  const seenNorm = new Set();
  const built = [];
  for (const o of options) {
    const text = cleanText(typeof o === 'string' ? o : o?.text || '');
    if (!text) {
      throw new AppError('Option text cannot be empty.', { statusCode: 400, code: 'INVALID_OPTIONS' });
    }
    const norm = text.toLowerCase();
    if (seenNorm.has(norm)) {
      throw new AppError(`Duplicate option text: "${text}".`, {
        statusCode: 400,
        code: 'DUPLICATE_OPTION',
      });
    }
    seenNorm.add(norm);
    built.push({
      _id: o?._id && mongoose.isValidObjectId(o._id)
        ? new mongoose.Types.ObjectId(o._id)
        : new mongoose.Types.ObjectId(),
      text,
    });
  }

  let resolved = [];
  if (Array.isArray(correctIds) && correctIds.length > 0) {
    const idSet = new Set(built.map((o) => String(o._id)));
    resolved = correctIds.map(String).filter((id) => idSet.has(id));
  } else if (Array.isArray(correctIndices) && correctIndices.length > 0) {
    resolved = correctIndices
      .map((idx) => (Number.isInteger(idx) && built[idx] ? String(built[idx]._id) : null))
      .filter(Boolean);
  }
  resolved = [...new Set(resolved)];

  if (type === 'single' && resolved.length !== 1) {
    throw new AppError('Single-choice questions must have exactly one correct option.', {
      statusCode: 400,
      code: 'INVALID_CORRECT_OPTIONS',
    });
  }
  if (type === 'multiple' && resolved.length < 1) {
    throw new AppError('Multiple-choice questions must have at least one correct option.', {
      statusCode: 400,
      code: 'INVALID_CORRECT_OPTIONS',
    });
  }

  return { options: built, correct: resolved.map((id) => new mongoose.Types.ObjectId(id)) };
}

/**
 * Confirmation #2:
 * Edit IN PLACE while only unpublished drafts use it.
 * Retire & copy once ANY published test OR ANY attempt uses it!
 */
export async function isQuestionLockedByPublishedOrAttempt(questionId, session = null) {
  const qPub = Test.exists({ published: true, 'items.questionId': questionId });
  if (session) qPub.session(session);
  if (await qPub) return true;

  const qAtt = Attempt.exists({ 'answers.questionId': questionId });
  if (session) qAtt.session(session);
  return Boolean(await qAtt);
}

function normalizeTypeSpecificFields({
  type,
  options,
  correctIndices,
  correctIds,
  numericalAnswer,
  numericalTolerance,
  acceptedAnswers,
  caseSensitive,
  modelAnswer,
  maxLength,
}) {
  if (type === 'numerical') {
    const ans = String(numericalAnswer ?? '').trim();
    if (!isValidNumericalString(ans, { allowNegative: true })) {
      throw new AppError(`Invalid numerical answer. ${NUMERICAL_FORMAT_HINT}`, {
        statusCode: 400,
        code: 'INVALID_NUMERICAL_ANSWER',
      });
    }
    const tolRaw = numericalTolerance === null || numericalTolerance === undefined || String(numericalTolerance).trim() === ''
      ? '0'
      : String(numericalTolerance).trim();
    if (!isValidNumericalString(tolRaw, { allowNegative: false })) {
      throw new AppError('Tolerance must be a non-negative number with up to 6 decimal places.', {
        statusCode: 400,
        code: 'INVALID_TOLERANCE',
      });
    }
    return {
      options: [],
      correct: [],
      numericalAnswer: ans,
      numericalTolerance: tolRaw,
      acceptedAnswers: [],
      caseSensitive: false,
      modelAnswer: '',
      maxLength: 2000,
    };
  }

  if (type === 'fillblank') {
    const cs = Boolean(caseSensitive);
    const rawList = Array.isArray(acceptedAnswers) ? acceptedAnswers : [];
    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const display = String(item ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
      const key = normalizeBlankAnswer(display, { caseSensitive: cs });
      if (!key || seen.has(key)) continue;
      if (display.length > 200) {
        throw new AppError('Each accepted answer must be 200 characters or fewer.', {
          statusCode: 400,
          code: 'INVALID_ACCEPTED_ANSWER',
        });
      }
      seen.add(key);
      cleaned.push(display);
    }
    if (cleaned.length < 1 || cleaned.length > 20) {
      throw new AppError('Provide between 1 and 20 accepted answers for fill-in-the-blank.', {
        statusCode: 400,
        code: 'INVALID_ACCEPTED_ANSWER',
      });
    }
    return {
      options: [],
      correct: [],
      numericalAnswer: null,
      numericalTolerance: '0',
      acceptedAnswers: cleaned,
      caseSensitive: cs,
      modelAnswer: '',
      maxLength: 2000,
    };
  }

  if (type === 'descriptive') {
    const maxLen = Math.min(5000, Math.max(100, Number(maxLength || 2000)));
    return {
      options: [],
      correct: [],
      numericalAnswer: null,
      numericalTolerance: '0',
      acceptedAnswers: [],
      caseSensitive: false,
      modelAnswer: String(modelAnswer || '').trim(),
      maxLength: maxLen,
    };
  }

  const { options: builtOpts, correct: builtCorrect } = normalizeOptionsAndCorrect({
    type,
    options,
    correctIndices,
    correctIds,
  });
  return {
    options: builtOpts,
    correct: builtCorrect,
    numericalAnswer: null,
    numericalTolerance: '0',
    acceptedAnswers: [],
    caseSensitive: false,
    modelAnswer: '',
    maxLength: 2000,
  };
}

function serializeQuestionForStaff(q, { subjectName = '', topicName = '', isLocked = false } = {}) {
  return {
    id: String(q._id),
    subjectId: String(q.subjectId),
    subjectName,
    topicId: String(q.topicId),
    topicName,
    type: q.type,
    text: q.text,
    hasImage: Boolean(q.image?.publicId),
    image: q.image
      ? {
          publicId: q.image.publicId,
          name: q.image.name,
          type: q.image.type,
          size: q.image.size,
        }
      : null,
    options: (q.options || []).map((o) => ({ id: String(o._id), text: o.text })),
    correct: (q.correct || []).map(String),
    numericalAnswer: q.numericalAnswer ?? null,
    numericalTolerance: q.numericalTolerance ?? '0',
    acceptedAnswers: q.acceptedAnswers || [],
    caseSensitive: Boolean(q.caseSensitive),
    modelAnswer: q.modelAnswer || '',
    maxLength: q.maxLength || 2000,
    status: q.status,
    explanation: q.explanation || '',
    difficulty: q.difficulty || 'medium',
    source: q.source || 'manual',
    approved: Boolean(q.approved),
    replacesQuestionId: q.replacesQuestionId ? String(q.replacesQuestionId) : null,
    createdBy: String(q.createdBy),
    isUsedInPublishedOrAttempt: Boolean(isLocked),
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  };
}

export async function listQuestions({ actor, query = {} }) {
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Only teachers and administrators can access the question bank.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};

  if (actor.role === 'teacher') {
    const allowedSubjectIds = await getTeacherActiveSubjectIds(actor._id);
    if (query.subjectId) {
      if (!allowedSubjectIds.has(String(query.subjectId))) {
        throw new AppError('You do not currently teach this subject in any active batch.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
    } else if (allowedSubjectIds.size === 0) {
      return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    } else {
      filter.subjectId = { $in: [...allowedSubjectIds].map((id) => new mongoose.Types.ObjectId(id)) };
    }
  } else if (query.subjectId) {
    filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  }

  if (query.topicId) filter.topicId = new mongoose.Types.ObjectId(query.topicId);
  if (query.type) filter.type = query.type;
  if (query.difficulty) filter.difficulty = query.difficulty;
  if (query.source) filter.source = query.source;
  if (query.approved === 'true' || query.approved === true) filter.approved = true;
  if (query.approved === 'false' || query.approved === false) filter.approved = false;
  filter.status = query.status || 'active';

  if (query.search) {
    const safe = escapeRegex(String(query.search).trim());
    if (safe) filter.text = { $regex: safe, $options: 'i' };
  }

  const [total, docs] = await Promise.all([
    Question.countDocuments(filter),
    Question.find(filter).select('+modelAnswer').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
  ]);

  if (!docs.length) {
    return { items: [], meta: buildPaginationMeta({ page, limit, total }) };
  }

  const subjectIds = [...new Set(docs.map((d) => String(d.subjectId)))];
  const questionIds = docs.map((d) => d._id);
  const [subjects, publishedUsed, attemptUsed] = await Promise.all([
    Subject.find({ _id: { $in: subjectIds } }).select('name units').lean(),
    Test.distinct('items.questionId', { published: true, 'items.questionId': { $in: questionIds } }),
    Attempt.distinct('answers.questionId', { 'answers.questionId': { $in: questionIds } }),
  ]);

  const subjectMap = new Map(subjects.map((s) => [String(s._id), { name: s.name, ...buildTopicMap(s) }]));
  const lockedSet = new Set([...publishedUsed.map(String), ...attemptUsed.map(String)]);

  const items = docs.map((q) => {
    const sm = subjectMap.get(String(q.subjectId));
    const topicName = sm?.byId.get(String(q.topicId))?.name || '';
    return serializeQuestionForStaff(q, {
      subjectName: sm?.name || '',
      topicName,
      isLocked: lockedSet.has(String(q._id)),
    });
  });

  return { items, meta: buildPaginationMeta({ page, limit, total }) };
}

export async function createQuestion({ actor, data }) {
  await assertQuestionBankSubjectAccess(actor, data.subjectId);

  const subject = await Subject.findById(data.subjectId).select('name status units').lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (subject.status !== 'active') {
    throw new AppError('Cannot add questions to an archived subject.', {
      statusCode: 400,
      code: 'SUBJECT_ARCHIVED',
    });
  }

  const topicMap = buildTopicMap(subject);
  const topic = topicMap.byId.get(String(data.topicId));
  if (!topic) {
    throw new AppError('Topic does not belong to this subject.', {
      statusCode: 400,
      code: 'INVALID_TOPIC',
    });
  }
  if (topic.status === 'retired') {
    throw new AppError('Cannot add questions to a retired topic.', {
      statusCode: 400,
      code: 'TOPIC_RETIRED',
    });
  }

  const text = cleanText(data.text);
  const normalizedText = normalizeQuestionText(text);
  if (!text) {
    throw new AppError('Question text is required.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }

  const normalized = normalizeTypeSpecificFields({
    type: data.type,
    options: data.options,
    correctIndices: data.correctIndices,
    correctIds: data.correctIds,
    numericalAnswer: data.numericalAnswer,
    numericalTolerance: data.numericalTolerance,
    acceptedAnswers: data.acceptedAnswers,
    caseSensitive: data.caseSensitive,
    modelAnswer: data.modelAnswer,
    maxLength: data.maxLength,
  });

  let verifiedImage = null;
  if (data.image?.publicId) {
    verifiedImage = await verifyUploadedStudyFile({
      publicId: data.image.publicId,
      userId: actor._id,
      scope: 'question',
      originalName: data.image.name || 'question-image',
    });
  }

  const created = await Question.create({
    subjectId: subject._id,
    topicId: topic.id,
    type: data.type,
    text,
    normalizedText,
    image: verifiedImage,
    ...normalized,
    status: 'active',
    explanation: String(data.explanation || '').trim(),
    difficulty: data.difficulty || 'medium',
    source: 'manual',
    approved: true,
    createdBy: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'question.create',
    entity: 'questions',
    entityId: created._id,
    after: { subjectId: String(subject._id), topicId: topic.id, type: created.type },
  });

  return serializeQuestionForStaff(created.toObject(), {
    subjectName: subject.name,
    topicName: topic.name,
    isLocked: false,
  });
}

export async function updateQuestion({ actor, questionId, data }) {
  // Addition #6: explicitly select +modelAnswer so retire+copy NEVER loses modelAnswer!
  const existing = await Question.findById(questionId).select('+modelAnswer').lean();
  if (!existing) throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });
  await assertQuestionBankSubjectAccess(actor, existing.subjectId);
  if (existing.status === 'retired') {
    throw new AppError('Retired questions cannot be edited.', {
      statusCode: 400,
      code: 'QUESTION_RETIRED',
    });
  }

  const targetSubjectId = data.subjectId || String(existing.subjectId);
  if (String(targetSubjectId) !== String(existing.subjectId)) {
    await assertQuestionBankSubjectAccess(actor, targetSubjectId);
  }
  const subject = await Subject.findById(targetSubjectId).select('name status units').lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const topicMap = buildTopicMap(subject);
  const targetTopicId = data.topicId || String(existing.topicId);
  const topic = topicMap.byId.get(String(targetTopicId));
  if (!topic) {
    throw new AppError('Topic does not belong to this subject.', {
      statusCode: 400,
      code: 'INVALID_TOPIC',
    });
  }
  if (topic.status === 'retired' && String(targetTopicId) !== String(existing.topicId)) {
    throw new AppError('Cannot move a question to a retired topic.', {
      statusCode: 400,
      code: 'TOPIC_RETIRED',
    });
  }

  const nextType = data.type || existing.type;
  const nextText = data.text !== undefined ? cleanText(data.text) : existing.text;
  if (!nextText) {
    throw new AppError('Question text is required.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  const nextNorm = normalizeQuestionText(nextText);

  const normalized = normalizeTypeSpecificFields({
    type: nextType,
    options: data.options !== undefined ? data.options : existing.options,
    correctIndices: data.correctIndices,
    correctIds:
      data.correctIds !== undefined
        ? data.correctIds
        : data.correctIndices === undefined
          ? existing.correct.map(String)
          : null,
    numericalAnswer:
      data.numericalAnswer !== undefined ? data.numericalAnswer : existing.numericalAnswer,
    numericalTolerance:
      data.numericalTolerance !== undefined ? data.numericalTolerance : existing.numericalTolerance,
    acceptedAnswers:
      data.acceptedAnswers !== undefined ? data.acceptedAnswers : existing.acceptedAnswers,
    caseSensitive:
      data.caseSensitive !== undefined ? data.caseSensitive : existing.caseSensitive,
    modelAnswer: data.modelAnswer !== undefined ? data.modelAnswer : existing.modelAnswer,
    maxLength: data.maxLength !== undefined ? data.maxLength : existing.maxLength,
  });
  const { options, correct } = normalized;

  let nextImage = existing.image || null;
  let newUploadedImage = null;
  if (data.image === null) {
    nextImage = null;
  } else if (data.image?.publicId) {
    if (existing.image?.publicId === data.image.publicId) {
      nextImage = existing.image;
    } else {
      newUploadedImage = await verifyUploadedStudyFile({
        publicId: data.image.publicId,
        userId: actor._id,
        scope: 'question',
        originalName: data.image.name || 'question-image',
      });
      nextImage = newUploadedImage;
    }
  }

  const nextExplanation =
    data.explanation !== undefined ? String(data.explanation || '').trim() : existing.explanation;
  const nextDifficulty = data.difficulty || existing.difficulty || 'medium';

  const mustClone = await isQuestionLockedByPublishedOrAttempt(existing._id);

  if (mustClone) {
    // Confirmation #2: retire old question and create a new copy in a single transaction!
    const session = await mongoose.startSession();
    let clonedDoc;
    try {
      await session.withTransaction(async () => {
        const retired = await Question.findOneAndUpdate(
          { _id: existing._id, status: 'active' },
          { $set: { status: 'retired' } },
          { session, returnDocument: 'after' }
        );
        if (!retired) {
          throw new AppError('Question was already retired.', {
            statusCode: 409,
            code: 'QUESTION_ALREADY_RETIRED',
          });
        }
        // Generate fresh ObjectIds for copied options and remap correct IDs cleanly.
        const oldToNewOptId = new Map();
        const clonedOpts = options.map((o) => {
          const newId = new mongoose.Types.ObjectId();
          oldToNewOptId.set(String(o._id), newId);
          return { _id: newId, text: o.text };
        });
        const clonedCorrect = correct
          .map((id) => oldToNewOptId.get(String(id)))
          .filter(Boolean);

        const [inserted] = await Question.create(
          [
            {
              subjectId: subject._id,
              topicId: topic.id,
              type: nextType,
              text: nextText,
              normalizedText: nextNorm,
              image: nextImage,
              options: clonedOpts,
              correct: clonedCorrect,
              numericalAnswer: normalized.numericalAnswer,
              numericalTolerance: normalized.numericalTolerance,
              acceptedAnswers: normalized.acceptedAnswers,
              caseSensitive: normalized.caseSensitive,
              modelAnswer: normalized.modelAnswer,
              maxLength: normalized.maxLength,
              status: 'active',
              explanation: nextExplanation,
              difficulty: nextDifficulty,
              source: existing.source || 'manual',
              approved: existing.approved,
              replacesQuestionId: existing._id,
              createdBy: actor._id,
            },
          ],
          { session }
        );
        clonedDoc = inserted.toObject();
      });
    } catch (err) {
      if (newUploadedImage) await deleteQuestionImageIfUnused(newUploadedImage);
      throw err;
    } finally {
      await session.endSession();
    }

    // Do NOT delete old image because the retired copy still references it!
    await recordActivity({
      actorId: actor._id,
      action: 'question.retire_and_copy',
      entity: 'questions',
      entityId: clonedDoc._id,
      after: { retiredQuestionId: String(existing._id), cloned: true },
    });

    return {
      question: serializeQuestionForStaff(clonedDoc, {
        subjectName: subject.name,
        topicName: topic.name,
        isLocked: false,
      }),
      cloned: true,
      retiredQuestionId: String(existing._id),
    };
  }

  // Edit IN PLACE (unused or only in unpublished draft tests!)
  const updated = await Question.findByIdAndUpdate(
    existing._id,
    {
      $set: {
        subjectId: subject._id,
        topicId: topic.id,
        type: nextType,
        text: nextText,
        normalizedText: nextNorm,
        image: nextImage,
        options,
        correct,
        numericalAnswer: normalized.numericalAnswer,
        numericalTolerance: normalized.numericalTolerance,
        acceptedAnswers: normalized.acceptedAnswers,
        caseSensitive: normalized.caseSensitive,
        modelAnswer: normalized.modelAnswer,
        maxLength: normalized.maxLength,
        explanation: nextExplanation,
        difficulty: nextDifficulty,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (existing.image?.publicId && existing.image.publicId !== nextImage?.publicId) {
    await deleteQuestionImageIfUnused(existing.image);
  }

  await recordActivity({
    actorId: actor._id,
    action: 'question.update',
    entity: 'questions',
    entityId: updated._id,
    after: { subjectId: String(subject._id), topicId: topic.id, cloned: false },
  });

  return {
    question: serializeQuestionForStaff(updated, {
      subjectName: subject.name,
      topicName: topic.name,
      isLocked: false,
    }),
    cloned: false,
    retiredQuestionId: null,
  };
}

export async function retireQuestion({ actor, questionId }) {
  // Addition #6: explicitly select +modelAnswer so retire+copy NEVER loses modelAnswer!
  const existing = await Question.findById(questionId).select('+modelAnswer').lean();
  if (!existing) throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });
  await assertQuestionBankSubjectAccess(actor, existing.subjectId);

  if (existing.status === 'retired') {
    return { id: String(existing._id), status: 'retired' };
  }

  await Question.updateOne({ _id: existing._id }, { $set: { status: 'retired' } });
  await recordActivity({
    actorId: actor._id,
    action: 'question.retire',
    entity: 'questions',
    entityId: existing._id,
    after: { status: 'retired' },
  });
  return { id: String(existing._id), status: 'retired' };
}

export async function getStaffQuestionImageUrl({ actor, questionId }) {
  const q = await Question.findById(questionId).select('subjectId image').lean();
  if (!q) throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });
  await assertQuestionBankSubjectAccess(actor, q.subjectId);
  if (!q.image?.publicId) {
    throw new AppError('Question has no image.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return getExpiringStudyDownloadUrl(q.image, {
    ttlSec: QUESTION_IMAGE_LINK_TTL_SEC,
    attachment: false,
  });
}

export function getQuestionsCsvTemplate() {
  return [
    'topic,type,text,optionA,optionB,optionC,optionD,optionE,optionF,correct,difficulty,explanation,numericalAnswer,tolerance,acceptedAnswers,caseSensitive,modelAnswer,maxLength',
    'Clustering,single,"Which algorithm partitions data into k clusters?",K-Means,Apriori,Naive Bayes,ID3,,,A,easy,"K-Means assigns points to k centroids.",,,,,,',
    'Association Rules,multiple,"Select valid association rule metrics:",Support,Confidence,Entropy,Lift,,,A;B;D,medium,"Entropy is used in decision trees.",,,,,,',
    'Clustering,truefalse,"K-Means requires specifying k beforehand.",True,False,,,,,True,easy,"The number of clusters k is an input parameter.",,,,,,',
    'Clustering,numerical,"What is -2.5 + 1.25?",,,,,,,,easy,"Add the decimals.",-1.25,0.01,,,,',
    'Clustering,fillblank,"The centroid update uses the ____ of assigned points.",,,,,,,,easy,"Mean minimizes squared distance.",,,"mean|average",false,,',
    'Clustering,descriptive,"Explain how K-Means converges.",,,,,,,,medium,"Explain both steps.",,,,,"Repeat assignment and centroid update until centroids stabilize.",1500',
  ].join('\n');
}

function parseCorrectTokens(rawCorrect, type, optionCount) {
  const cleaned = String(rawCorrect || '').trim();
  if (!cleaned) return [];
  const tokens = cleaned
    .split(/[;,|]/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (type === 'truefalse') {
    const t = tokens[0]?.toLowerCase();
    if (t === 'true' || t === 'a' || t === '1') return [0];
    if (t === 'false' || t === 'b' || t === '2') return [1];
    return [];
  }

  const indices = [];
  for (const tok of tokens) {
    const upper = tok.toUpperCase();
    if (upper.length === 1 && upper >= 'A' && upper <= 'F') {
      const idx = upper.charCodeAt(0) - 65;
      if (idx >= 0 && idx < optionCount) indices.push(idx);
      else return [];
    } else if (/^[1-6]$/.test(tok)) {
      const idx = Number(tok) - 1;
      if (idx >= 0 && idx < optionCount) indices.push(idx);
      else return [];
    } else {
      return [];
    }
  }
  return [...new Set(indices)];
}

export async function importQuestionsFromCsv({ actor, subjectId, csvText, mode = 'preview' }) {
  await assertQuestionBankSubjectAccess(actor, subjectId);

  const subject = await Subject.findById(subjectId).select('name status units').lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (subject.status !== 'active') {
    throw new AppError('Cannot import questions into an archived subject.', {
      statusCode: 400,
      code: 'SUBJECT_ARCHIVED',
    });
  }

  const rawCsv = String(csvText || '');
  if (!rawCsv.trim()) {
    throw new AppError('CSV content is empty.', { statusCode: 400, code: 'EMPTY_CSV' });
  }

  let records;
  try {
    records = parseCsv(rawCsv, {
      bom: true,
      columns: (headers) => headers.map((h) => String(h || '').trim().toLowerCase()),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch (err) {
    throw new AppError(`Invalid CSV syntax: ${err.message}`, {
      statusCode: 400,
      code: 'INVALID_CSV',
    });
  }

  if (records.length === 0) {
    throw new AppError('CSV contains no data rows.', { statusCode: 400, code: 'EMPTY_CSV' });
  }
  if (records.length > CSV_IMPORT_MAX_ROWS) {
    throw new AppError(`CSV exceeds the maximum limit of ${CSV_IMPORT_MAX_ROWS} rows (found ${records.length}).`, {
      statusCode: 400,
      code: 'CSV_TOO_MANY_ROWS',
    });
  }

  const topicMap = buildTopicMap(subject);

  // Load existing active normalized texts for duplicate detection in one query!
  const existingDocs = await Question.find({ subjectId: subject._id, status: 'active' })
    .select('topicId normalizedText')
    .lean();
  const dbKeys = new Set(existingDocs.map((d) => `${String(d.topicId)}::${d.normalizedText}`));
  const seenCsvKeys = new Set();

  const rows = [];
  const toInsert = [];
  let validCount = 0;
  let errorCount = 0;
  let duplicateCount = 0;

  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    const rowNo = i + 2; // 1-indexed header + row
    const errors = [];

    const topicRaw = String(r.topic || '').trim();
    let topic = topicMap.byId.get(topicRaw) || topicMap.byNormName.get(normalizeQuestionText(topicRaw));
    if (!topic) {
      errors.push(`Topic "${topicRaw || '(blank)'}" not found in ${subject.name}.`);
    } else if (topic.status === 'retired') {
      errors.push(`Topic "${topic.name}" is retired.`);
    }

    const type = String(r.type || '').trim().toLowerCase();
    const validTypes = ['single', 'multiple', 'truefalse', 'numerical', 'fillblank', 'descriptive'];
    if (!validTypes.includes(type)) {
      errors.push(`Invalid type "${r.type || ''}". Use single, multiple, truefalse, numerical, fillblank, or descriptive.`);
    }

    const text = cleanText(r.text || '');
    if (!text) errors.push('Question text is required.');
    const normText = normalizeQuestionText(text);

    const rawOpts = [r.optiona, r.optionb, r.optionc, r.optiond, r.optione, r.optionf]
      .map((v) => cleanText(v || ''))
      .filter(Boolean);

    let optList = [];
    let correctIndices = [];
    let typeFields = {
      numericalAnswer: null,
      numericalTolerance: '0',
      acceptedAnswers: [],
      caseSensitive: false,
      modelAnswer: '',
      maxLength: 2000,
    };

    if (type === 'numerical') {
      const ans = String(r.numericalanswer ?? '').trim();
      const tol = String(r.numericaltolerance ?? r.tolerance ?? '0').trim() || '0';
      if (!isValidNumericalString(ans, { allowNegative: true })) {
        errors.push(`Invalid numericalAnswer "${ans}". ${NUMERICAL_FORMAT_HINT}`);
      }
      if (!isValidNumericalString(tol, { allowNegative: false })) {
        errors.push(`Invalid tolerance "${tol}". Must be >= 0 with up to 6 decimals.`);
      }
      typeFields.numericalAnswer = ans;
      typeFields.numericalTolerance = tol;
    } else if (type === 'fillblank') {
      const csRaw = String(r.casesensitive ?? 'false').trim().toLowerCase();
      const cs = csRaw === 'true' || csRaw === '1' || csRaw === 'yes';
      const accepted = String(r.acceptedanswers ?? '')
        .split(/[|;]/)
        .map((a) => String(a).normalize('NFC').replace(/\s+/gu, ' ').trim())
        .filter(Boolean);
      if (accepted.length < 1 || accepted.length > 20) {
        errors.push('fillblank requires 1 to 20 acceptedAnswers separated by |.');
      }
      typeFields.acceptedAnswers = [...new Set(accepted)];
      typeFields.caseSensitive = cs;
    } else if (type === 'descriptive') {
      const mlRaw = r.maxlength ? Number(r.maxlength) : 2000;
      if (!Number.isInteger(mlRaw) || mlRaw < 100 || mlRaw > 5000) {
        errors.push('descriptive maxLength must be an integer between 100 and 5000.');
      }
      typeFields.modelAnswer = String(r.modelanswer || '').trim();
      typeFields.maxLength = Number.isInteger(mlRaw) ? Math.min(5000, Math.max(100, mlRaw)) : 2000;
    } else {
      optList = type === 'truefalse' && rawOpts.length === 0 ? ['True', 'False'] : rawOpts;
      if (type === 'truefalse') {
        if (optList.length !== 2) errors.push('True/False questions must have 2 options (or leave blank for True/False).');
      } else if (['single', 'multiple'].includes(type)) {
        if (optList.length < 2 || optList.length > 6) {
          errors.push(`Provide 2 to 6 options (found ${optList.length}).`);
        }
      }

      const optLower = new Set();
      for (const o of optList) {
        const k = o.toLowerCase();
        if (optLower.has(k)) errors.push(`Duplicate option "${o}".`);
        optLower.add(k);
      }

      correctIndices = parseCorrectTokens(r.correct, type, optList.length);
      if (type === 'single' && correctIndices.length !== 1) {
        errors.push('Single-choice requires exactly 1 valid correct option (e.g. A or 1).');
      } else if (type === 'truefalse' && correctIndices.length !== 1) {
        errors.push('True/False requires True, False, A, or B as correct.');
      } else if (type === 'multiple' && correctIndices.length < 1) {
        errors.push('Multiple-choice requires 1+ valid correct options (e.g. A;C or 1;3).');
      }
    }

    const difficultyRaw = String(r.difficulty || 'medium').trim().toLowerCase();
    const difficulty = ['easy', 'medium', 'hard'].includes(difficultyRaw) ? difficultyRaw : null;
    if (!difficulty) errors.push(`Invalid difficulty "${r.difficulty}". Use easy, medium, or hard.`);

    const explanation = String(r.explanation || '').trim();

    if (errors.length > 0) {
      errorCount += 1;
      rows.push({ rowNo, status: 'error', errors, text, topic: topic?.name || topicRaw, type });
      continue;
    }

    const dupKey = `${topic.id}::${normText}`;
    if (dbKeys.has(dupKey)) {
      duplicateCount += 1;
      rows.push({
        rowNo,
        status: 'duplicate',
        errors: ['Duplicate: identical active question already exists in this topic.'],
        text,
        topic: topic.name,
        type,
      });
      continue;
    }
    if (seenCsvKeys.has(dupKey)) {
      duplicateCount += 1;
      rows.push({
        rowNo,
        status: 'duplicate',
        errors: ['Duplicate: repeated earlier in this CSV.'],
        text,
        topic: topic.name,
        type,
      });
      continue;
    }
    seenCsvKeys.add(dupKey);

    const builtOpts = optList.map((o) => ({ _id: new mongoose.Types.ObjectId(), text: o }));
    const correctIds = correctIndices.map((idx) => builtOpts[idx]._id);

    validCount += 1;
    rows.push({ rowNo, status: 'valid', errors: [], text, topic: topic.name, type, difficulty });
    toInsert.push({
      subjectId: subject._id,
      topicId: topic.id,
      type,
      text,
      normalizedText: normText,
      image: null,
      options: builtOpts,
      correct: correctIds,
      ...typeFields,
      status: 'active',
      explanation,
      difficulty,
      source: 'csv',
      approved: true,
      createdBy: actor._id,
    });
  }

  let importedCount = 0;
  if (mode === 'commit' && toInsert.length > 0) {
    const inserted = await Question.insertMany(toInsert);
    importedCount = inserted.length;
    await recordActivity({
      actorId: actor._id,
      action: 'question.csv_import',
      entity: 'questions',
      entityId: subject._id,
      after: { importedCount, duplicateCount, errorCount },
    });
  }

  return {
    mode,
    totalRows: records.length,
    validCount,
    errorCount,
    duplicateCount,
    importedCount,
    rows,
  };
}

export async function approveQuestion({ actor, questionId }) {
  // Addition #6: explicitly select +modelAnswer so retire+copy NEVER loses modelAnswer!
  const existing = await Question.findById(questionId).select('+modelAnswer').lean();
  if (!existing) {
    throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  await assertQuestionBankSubjectAccess(actor, existing.subjectId);
  if (existing.status === 'retired') {
    throw new AppError('Cannot approve a retired question.', {
      statusCode: 400,
      code: 'QUESTION_RETIRED',
    });
  }
  const updated = await Question.findByIdAndUpdate(
    existing._id,
    { $set: { approved: true } },
    { returnDocument: 'after' }
  ).lean();
  await recordActivity({
    actorId: actor._id,
    action: 'question.approve',
    entity: 'questions',
    entityId: existing._id,
    before: { approved: Boolean(existing.approved) },
    after: { approved: true },
  });
  return { id: String(updated._id), approved: true };
}
