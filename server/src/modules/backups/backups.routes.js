import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  getBackupById,
  getBackupStatusOverview,
  runDatabaseBackup,
} from '../../services/backup.service.js';

const idParamsSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID format' }),
});

const router = Router();
// Strictly admin only — accountant and all other roles receive 403.
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const overview = await getBackupStatusOverview({ limit: 20 });
    return sendSuccess(res, overview);
  })
);

router.post(
  '/run',
  asyncHandler(async (req, res) => {
    const result = await runDatabaseBackup({
      trigger: 'manual',
      actorId: req.user._id,
      forceRun: true, // manual trigger checks key & storage even if daily cron is off
    });
    return sendSuccess(res, result, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  validate({ params: idParamsSchema }),
  asyncHandler(async (req, res) => {
    const backup = await getBackupById(req.validated.params.id);
    return sendSuccess(res, { backup });
  })
);

export default router;
