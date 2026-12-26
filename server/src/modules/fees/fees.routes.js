import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { runFeeReminders } from '../../services/feeReminder.service.js';

const remindersBodySchema = z
  .object({
    stage: z.enum(['all', 'upcoming_3d', 'overdue']).optional().default('all'),
    dryRun: z.boolean().optional().default(false),
  })
  .strict();

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.post(
  '/reminders',
  validate({ body: remindersBodySchema }),
  asyncHandler(async (req, res) => {
    const report = await runFeeReminders(req.validated.body);
    return sendSuccess(res, { report });
  })
);

export default router;
