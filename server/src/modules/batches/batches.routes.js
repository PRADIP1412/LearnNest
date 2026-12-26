import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { Batch } from '../../models/Batch.js';
import { upsertAutoDailyQuizConfig } from '../../services/quizzesAndOffline.service.js';
import {
  createBatchController,
  getBatchByIdController,
  getBatchProgressController,
  listBatchesController,
  saveBatchPreviouslyCoveredController,
  saveBatchSlotsController,
  saveBatchSubjectTargetsController,
  updateBatchController,
} from './batches.controller.js';
import {
  batchIdParamsSchema,
  batchProgressQuerySchema,
  createBatchSchema,
  listBatchesQuerySchema,
  saveBatchSlotsSchema,
  savePreviouslyCoveredSchema,
  saveSubjectTargetsSchema,
  updateBatchSchema,
} from './batches.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listBatchesQuerySchema }), listBatchesController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createBatchSchema }),
  createBatchController
);
router.get('/:id', validate({ params: batchIdParamsSchema }), getBatchByIdController);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: updateBatchSchema }),
  updateBatchController
);
router.put(
  '/:id/slots',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: saveBatchSlotsSchema }),
  saveBatchSlotsController
);
router.get(
  '/:id/progress',
  validate({ params: batchIdParamsSchema, query: batchProgressQuerySchema }),
  getBatchProgressController
);
router.put(
  '/:id/previously-covered',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: savePreviouslyCoveredSchema }),
  saveBatchPreviouslyCoveredController
);
router.put(
  '/:id/subject-targets',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: saveSubjectTargetsSchema }),
  saveBatchSubjectTargetsController
);
router.get(
  '/:id/auto-daily-quiz',
  requireRole('admin', 'teacher'),
  validate({ params: batchIdParamsSchema }),
  asyncHandler(async (req, res) => {
    const batch = await Batch.findById(req.validated.params.id).select('autoDailyQuiz').lean();
    return sendSuccess(res, { autoDailyQuiz: batch?.autoDailyQuiz || [] });
  })
);
router.put(
  '/:id/auto-daily-quiz',
  requireRole('admin', 'teacher'),
  validate({
    params: batchIdParamsSchema,
    body: z.object({
      subjectId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      enabled: z.boolean(),
      questionCount: z.coerce.number().int().min(1).max(20).optional(),
      avoidRepeatDays: z.coerce.number().int().min(0).max(60).optional(),
      difficulty: z.enum(['any', 'easy', 'medium', 'hard']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const config = await upsertAutoDailyQuizConfig({
      actor: req.user,
      batchId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { config });
  })
);

export default router;
