import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  autosaveAttempt,
  getAttemptById,
  submitAttempt,
  submitManualGrades,
} from '../../services/tests.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const idParams = z.object({ id: objectId });

const autosaveBody = z.object({
  updates: z
    .array(
      z.object({
        questionId: objectId,
        selected: z.array(objectId).max(6).default([]),
        numericAnswer: z.string().max(20).optional(),
        textAnswer: z.string().max(5000).optional(),
        markedForReview: z.boolean().optional(),
        clientSeq: z.coerce.number().int().min(1).max(1_000_000_000),
      })
    )
    .min(1)
    .max(200),
});

const manualGradeBody = z.object({
  expectedGradingRevision: z.coerce.number().int().min(0),
  grades: z
    .array(
      z.object({
        questionId: objectId,
        marks: z.coerce.number().min(0).max(1000),
        feedback: z.string().trim().max(1000).optional(),
      })
    )
    .min(1)
    .max(200),
});

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const attempt = await getAttemptById({
      actor: req.user,
      attemptId: req.validated.params.id,
    });
    return sendSuccess(res, { attempt });
  })
);

router.patch(
  '/:id',
  requireRole('student'),
  validate({ params: idParams, body: autosaveBody }),
  asyncHandler(async (req, res) => {
    const data = await autosaveAttempt({
      actor: req.user,
      attemptId: req.validated.params.id,
      updates: req.validated.body.updates,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/submit',
  requireRole('student'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const attempt = await submitAttempt({
      actor: req.user,
      attemptId: req.validated.params.id,
    });
    return sendSuccess(res, { attempt });
  })
);

router.patch(
  '/:id/manual-grade',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: manualGradeBody }),
  asyncHandler(async (req, res) => {
    const data = await submitManualGrades({
      actor: req.user,
      attemptId: req.validated.params.id,
      expectedGradingRevision: req.validated.body.expectedGradingRevision,
      grades: req.validated.body.grades,
    });
    return sendSuccess(res, data);
  })
);

export default router;
