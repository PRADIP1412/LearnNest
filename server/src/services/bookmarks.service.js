import mongoose from 'mongoose';
import { Bookmark } from '../models/Bookmark.js';
import { Lecture } from '../models/Lecture.js';
import { Question } from '../models/Question.js';
import { Test } from '../models/Test.js';
import { Attempt } from '../models/Attempt.js';
import { Subject } from '../models/Subject.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { parseYouTubeId } from '../utils/youtube.js';
import { getQuestionIdsInOpenTestsForStudent } from './tests.service.js';
import { assertQuestionBankSubjectAccess } from './questions.service.js';

/**
 * Lists ONLY the authenticated user's private bookmarks.
 * - Video bookmarks: checks `youtubeId` against `recordingParts` (reorder-safe).
 * - Question bookmarks (G7 + Correction #6): strictly hides answers & explanations
 *   if the question appears in ANY currently open test eligible for this student!
 */
export async function listBookmarks({ actor, query = {} }) {
  const filter = { userId: actor._id };
  if (query.kind) filter.kind = query.kind;
  if (query.refId) filter.refId = new mongoose.Types.ObjectId(query.refId);

  const items = await Bookmark.find(filter).sort({ createdAt: -1 }).lean();
  const videoRefIds = [
    ...new Set(items.filter((b) => b.kind === 'video').map((b) => String(b.refId))),
  ];
  const questionRefIds = [
    ...new Set(items.filter((b) => b.kind === 'question').map((b) => String(b.refId))),
  ];

  const [lectures, questions] = await Promise.all([
    videoRefIds.length
      ? Lecture.find({ _id: { $in: videoRefIds } })
          .select('_id title recordingParts hidden')
          .lean()
      : Promise.resolve([]),
    questionRefIds.length
      ? Question.find({ _id: { $in: questionRefIds } })
          .select(
            '_id subjectId topicId type text options correct numericalAnswer numericalTolerance acceptedAnswers caseSensitive +modelAnswer explanation difficulty'
          )
          .lean()
      : Promise.resolve([]),
  ]);

  const lecMap = new Map(lectures.map((l) => [String(l._id), l]));
  const qMap = new Map(questions.map((q) => [String(q._id), q]));

  const subjectIds = [...new Set(questions.map((q) => String(q.subjectId)))];
  const subjects = subjectIds.length
    ? await Subject.find({ _id: { $in: subjectIds } }).select('name units').lean()
    : [];
  const subjMap = new Map();
  const topicMap = new Map();
  for (const s of subjects) {
    subjMap.set(String(s._id), s.name);
    for (const u of s.units || []) {
      for (const t of u.topics || []) topicMap.set(String(t._id), t.name);
    }
  }

  // Correction #6: check open tests containing ANY saved question for students!
  const openBlockedSet =
    actor.role === 'student' && questionRefIds.length
      ? await getQuestionIdsInOpenTestsForStudent(actor._id, questionRefIds, getNow())
      : new Set();

  return items.map((b) => {
    const out = {
      id: String(b._id),
      kind: b.kind,
      refId: String(b.refId),
      youtubeId: b.youtubeId || '',
      positionSec: b.positionSec || 0,
      note: b.note || '',
      createdAt: b.createdAt,
      available: true,
      partTitle: '',
    };
    if (b.kind === 'video') {
      const lec = lecMap.get(String(b.refId));
      if (!lec || lec.hidden) {
        out.available = false;
      } else if (b.youtubeId) {
        const part = (lec.recordingParts || []).find((p) => p.youtubeId === b.youtubeId);
        if (!part) out.available = false;
        else {
          out.available = true;
          out.partTitle = part.title || '';
        }
      }
    } else if (b.kind === 'question') {
      const q = qMap.get(String(b.refId));
      if (!q) {
        out.available = false;
      } else {
        const withheld = actor.role === 'student' && openBlockedSet.has(String(q._id));
        out.question = {
          id: String(q._id),
          subjectId: String(q.subjectId),
          subjectName: subjMap.get(String(q.subjectId)) || '',
          topicId: String(q.topicId),
          topicName: topicMap.get(String(q.topicId)) || '',
          type: q.type,
          text: q.text,
          difficulty: q.difficulty,
          options: (q.options || []).map((o) => ({ id: String(o._id), text: o.text })),
          ...(withheld
            ? {
                answerWithheldReason:
                  'This question is currently in an open test. Its answer and explanation will appear once that test closes.',
              }
            : {
                ...(q.type === 'single' || q.type === 'multiple' || q.type === 'truefalse'
                  ? { correct: (q.correct || []).map(String) }
                  : {}),
                ...(q.type === 'numerical'
                  ? { numericalAnswer: q.numericalAnswer, numericalTolerance: q.numericalTolerance ?? '0' }
                  : {}),
                ...(q.type === 'fillblank'
                  ? { acceptedAnswers: q.acceptedAnswers || [], caseSensitive: Boolean(q.caseSensitive) }
                  : {}),
                ...(q.type === 'descriptive'
                  ? { modelAnswer: q.modelAnswer || '' }
                  : {}),
                explanation: q.explanation || '',
              }),
        };
      }
    }
    return out;
  });
}

export async function createBookmark({ actor, data }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot create bookmarks.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  let youtubeId = '';
  let posSec = 0;

  if (data.kind === 'video') {
    const parsed = parseYouTubeId(data.youtubeId);
    if (!parsed) {
      throw new AppError('Valid youtubeId is required for video bookmarks.', {
        statusCode: 400,
        code: 'INVALID_YOUTUBE_URL',
      });
    }
    youtubeId = parsed;
    const lec = await Lecture.findById(data.refId).select('_id recordingParts hidden').lean();
    if (!lec || lec.hidden) {
      throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    if (!(lec.recordingParts || []).some((p) => p.youtubeId === youtubeId)) {
      throw new AppError('Selected video part no longer exists on this class.', {
        statusCode: 400,
        code: 'VIDEO_PART_NOT_FOUND',
      });
    }
    posSec = Math.max(0, Math.floor(Number(data.positionSec || 0)));
  } else if (data.kind === 'question') {
    const q = await Question.findById(data.refId).select('_id subjectId').lean();
    if (!q) {
      throw new AppError('Question not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    if (actor.role === 'student') {
      const now = getNow();
      // Must have a submitted/auto_submitted attempt on a CLOSED test containing this question!
      const myAttempts = await Attempt.find({
        studentId: actor._id,
        status: { $in: ['submitted', 'auto_submitted'] },
        'answers.questionId': q._id,
      })
        .select('testId')
        .lean();
      if (!myAttempts.length) {
        throw new AppError('You can only save questions from tests you have completed and reviewed.', {
          statusCode: 403,
          code: 'QUESTION_NOT_REVIEWED',
        });
      }
      const hasClosedReviewedTest = await Test.exists({
        _id: { $in: myAttempts.map((a) => a.testId) },
        published: true,
        closesAt: { $lte: now },
        'items.questionId': q._id,
      });
      if (!hasClosedReviewedTest) {
        throw new AppError('Questions can only be saved after the test has closed.', {
          statusCode: 403,
          code: 'TEST_NOT_CLOSED',
        });
      }
      // Correction #6: block saving while the question is ALSO in another open test!
      const openBlocked = await getQuestionIdsInOpenTestsForStudent(actor._id, [q._id], now);
      if (openBlocked.has(String(q._id))) {
        throw new AppError(
          'This question is currently part of an open test and cannot be saved until that test closes.',
          { statusCode: 403, code: 'QUESTION_IN_OPEN_TEST' }
        );
      }
    } else if (actor.role === 'teacher') {
      await assertQuestionBankSubjectAccess(actor, q.subjectId);
    }
  }

  try {
    const created = await Bookmark.create({
      userId: actor._id,
      kind: data.kind,
      refId: data.refId,
      youtubeId,
      positionSec: posSec,
      note: String(data.note || '').trim().slice(0, 500),
    });
    return {
      id: String(created._id),
      kind: created.kind,
      refId: String(created.refId),
      youtubeId: created.youtubeId,
      positionSec: created.positionSec,
      note: created.note,
      available: true,
      createdAt: created.createdAt,
    };
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('Already saved in your bookmarks.', {
        statusCode: 409,
        code: 'DUPLICATE_BOOKMARK',
      });
    }
    throw err;
  }
}

export async function deleteBookmark({ actor, bookmarkId }) {
  const deleted = await Bookmark.findOneAndDelete({
    _id: bookmarkId,
    userId: actor._id,
  }).lean();
  if (!deleted) {
    throw new AppError('Bookmark not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return { id: String(deleted._id), deleted: true };
}
