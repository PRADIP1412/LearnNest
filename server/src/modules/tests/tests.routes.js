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
  getTestById,
  getTestQuestionImageUrl,
  getTestResults,
  listTests,
  publishTest,
  regradeTest,
  startOrResumeAttempt,
  updateTest,
} from '../../services/tests.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const itemInput = z.object({
  questionId: objectId,
  marks: z.coerce.number().positive().max(1000),
});

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  subjectId: objectId.optional(),
  batchId: objectId.optional(),
  studentId: objectId.optional(),
  published: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(120).optional(),
});

const createBody = z.object({
  title: z.string().trim().min(2).max(160),
  batchIds: z.array(objectId).min(1).max(50),
  subjectId: objectId,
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
    const test = await publishTest({ actor: req.user, testId: req.validated.params.id });
    return sendSuccess(res, { test });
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
