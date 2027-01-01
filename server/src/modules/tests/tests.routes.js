import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createTest,
  getManualGradingQueue,
  getTestById,
  getTestQuestionImageUrl,
  getTestResults,
  listTests,
  publishTest,
  regradeTest,
  startOrResumeAttempt,
  updateTest,
} from '../../services/tests.service.js';
import {
  createDppFromTodayLectures,
  createManualDailyQuiz,
  createOfflineExam,
  publishOfflineExam,
  saveOfflineExamResults,
} from '../../services/quizzesAndOffline.service.js';
import { Test } from '../../models/Test.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const sectionInput = z.object({
  _id: objectId.optional(),
  key: z.string().trim().min(1).max(60).optional(),
  title: z.string().trim().min(2).max(100),
  order: z.coerce.number().int().min(0).optional(),
});

const itemInput = z.object({
  questionId: objectId,
  sectionId: z.string().trim().max(60).nullable().optional(),
  marks: z.coerce.number().positive().max(1000),
});

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  kind: z.enum(['all', 'test', 'daily', 'dpp', 'offline']).optional(),
  subjectId: objectId.optional(),
  batchId: objectId.optional(),
  studentId: objectId.optional(),
  published: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(120).optional(),
});

const dailyBody = z.object({
  batchId: objectId,
  subjectId: objectId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  title: z.string().trim().max(160).optional(),
  items: z.array(itemInput).min(1).max(50),
  durationMin: z.coerce.number().int().min(1).max(120).optional(),
  negativeMarks: z.coerce.number().min(0).max(1000).optional(),
  shuffle: z.boolean().optional(),
});

const dppFromTodayBody = z.object({
  batchId: objectId,
  subjectId: objectId,
  title: z.string().trim().max(160).optional(),
  questionCount: z.coerce.number().int().min(1).max(50).optional(),
  closesAt: z.string().optional(),
  shuffle: z.boolean().optional(),
  confirmDuplicate: z.boolean().optional(),
});

const offlineBody = z.object({
  title: z.string().trim().min(2).max(160),
  batchIds: z.array(objectId).min(1).max(50),
  subjectId: objectId,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxMarks: z.coerce.number().positive().max(10000),
});

const offlineResultsBody = z.object({
  maxMarks: z.coerce.number().positive().max(10000).optional(),
  entries: z
    .array(
      z.object({
        studentId: objectId,
        absent: z.boolean().optional(),
        score: z.coerce.number().min(0).max(10000).nullable().optional(),
      })
    )
    .max(500),
});

const createBody = z.object({
  kind: z.enum(['test', 'dpp', 'daily']).optional(),
  title: z.string().trim().min(2).max(160),
  batchIds: z.array(objectId).min(1).max(50),
  subjectId: objectId,
  sections: z.array(sectionInput).max(30).optional(),
  items: z.array(itemInput).max(200).optional(),
  opensAt: z.string().min(1),
  closesAt: z.string().min(1),
  durationMin: z.coerce.number().int().min(1).max(600),
  negativeMarks: z.coerce.number().min(0).max(1000).optional(),
  shuffle: z.boolean().optional(),
});

const updateBody = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  batchIds: z.array(objectId).min(1).max(50).optional(),
  subjectId: objectId.optional(),
  sections: z.array(sectionInput).max(30).optional(),
  items: z.array(itemInput).max(200).optional(),
  opensAt: z.string().min(1).optional(),
  closesAt: z.string().min(1).optional(),
  durationMin: z.coerce.number().int().min(1).max(600).optional(),
  negativeMarks: z.coerce.number().min(0).max(1000).optional(),
  shuffle: z.boolean().optional(),
  published: z.boolean().optional(),
});

const regradeBody = z.object({
  action: z.enum(['void', 'unvoid', 'correct_key']),
  questionId: objectId,
  correctedCorrect: z.array(objectId).optional(),
  correctedNumericalAnswer: z.string().trim().max(20).optional(),
  correctedTolerance: z.string().trim().max(20).optional(),
  correctedAcceptedAnswers: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  correctedCaseSensitive: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
  alsoUpdateBank: z.boolean().optional(),
});

const idParams = z.object({ id: objectId });
const imgParams = z.object({ id: objectId, questionId: objectId });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listTests({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items, { meta });
  })
);

router.post(
  '/',
  requireRole('admin', 'teacher'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const test = await createTest({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { test }, { statusCode: 201 });
  })
);

router.post(
  '/daily',
  requireRole('admin', 'teacher'),
  validate({ body: dailyBody }),
  asyncHandler(async (req, res) => {
    const test = await createManualDailyQuiz({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { test }, { statusCode: 201 });
  })
);

router.post(
  '/dpp/from-today',
  requireRole('admin', 'teacher'),
  validate({ body: dppFromTodayBody }),
  asyncHandler(async (req, res) => {
    const test = await createDppFromTodayLectures({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { test }, { statusCode: 201 });
  })
);

router.post(
  '/offline',
  requireRole('admin', 'teacher'),
  validate({ body: offlineBody }),
  asyncHandler(async (req, res) => {
    const test = await createOfflineExam({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { test }, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const test = await getTestById({ actor: req.user, testId: req.validated.params.id });
    return sendSuccess(res, { test });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const test = await updateTest({
      actor: req.user,
      testId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { test });
  })
);

router.post(
  '/:id/publish',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const existing = await Test.findById(req.validated.params.id).select('kind').lean();
    const test = existing?.kind === 'offline'
      ? await publishOfflineExam({ actor: req.user, testId: req.validated.params.id })
      : await publishTest({ actor: req.user, testId: req.validated.params.id });
    return sendSuccess(res, { test });
  })
);

router.put(
  '/:id/results',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: offlineResultsBody }),
  asyncHandler(async (req, res) => {
    const data = await saveOfflineExamResults({
      actor: req.user,
      testId: req.validated.params.id,
      ...req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/attempts',
  requireRole('student'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const attempt = await startOrResumeAttempt({
      actor: req.user,
      testId: req.validated.params.id,
    });
    return sendSuccess(res, { attempt });
  })
);

router.get(
  '/:id/questions/:questionId/image',
  validate({ params: imgParams }),
  asyncHandler(async (req, res) => {
    const data = await getTestQuestionImageUrl({
      actor: req.user,
      testId: req.validated.params.id,
      questionId: req.validated.params.questionId,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/results',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getTestResults({ actor: req.user, testId: req.validated.params.id });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/manual-grading',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getManualGradingQueue({ actor: req.user, testId: req.validated.params.id });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/regrade',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: regradeBody }),
  asyncHandler(async (req, res) => {
    const data = await regradeTest({
      actor: req.user,
      testId: req.validated.params.id,
      ...req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

export default router;
