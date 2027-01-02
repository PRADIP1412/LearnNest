import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import {
  checkRefundStatus,
  listAllRefunds,
  markTimedOutRefundFailed,
} from './refunds.service.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

const listRefundsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['pending', 'processed', 'failed']).optional(),
  origin: z.enum(['app', 'dashboard']).optional(),
  studentId: objectIdSchema.optional(),
  needsReconcile: z.coerce.boolean().optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
});

const refundIdParamsSchema = z.object({ id: objectIdSchema });

const markFailedSchema = z
  .object({
    confirm: z.literal(true, {
      error: 'Explicit confirmation is required to mark a timed-out refund failed.',
    }),
    reason: z
      .string({ error: 'A reason is required.' })
      .trim()
      .min(3, { error: 'Reason must be at least 3 characters.' })
      .max(240),
  })
  .strict();

const router = Router();
// Strictly admin only — accountant and all other roles receive 403.
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get(
  '/',
  validate({ query: listRefundsQuerySchema }),
  asyncHandler(async (req, res) => {
    const result = await listAllRefunds({ query: req.validated.query });
    return sendSuccess(res, { refunds: result.refunds }, { meta: result.meta });
  })
);

router.post(
  '/:id/check-status',
  validate({ params: refundIdParamsSchema }),
  asyncHandler(async (req, res) => {
    const result = await checkRefundStatus({
      actorId: req.user._id,
      refundId: req.validated.params.id,
    });
    return sendSuccess(res, result);
  })
);

router.post(
  '/:id/mark-failed',
  validate({ params: refundIdParamsSchema, body: markFailedSchema }),
  asyncHandler(async (req, res) => {
    const result = await markTimedOutRefundFailed({
      actorId: req.user._id,
      refundId: req.validated.params.id,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, result);
  })
);

export default router;
