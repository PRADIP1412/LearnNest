import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { getPublicGamificationRules } from '../../config/gamification.js';
import {
  getBatchXpLeaderboard,
  getMyGamification,
  getStudentGamificationForActor,
} from '../../services/gamification.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/rules',
  requireRole('admin', 'teacher', 'student', 'parent'),
  asyncHandler(async (_req, res) => {
    return sendSuccess(res, getPublicGamificationRules());
  })
);

router.get(
  '/me',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const data = await getMyGamification(req.user);
    return sendSuccess(res, data);
  })
);

router.get(
  '/students/:studentId',
  requireRole('admin', 'teacher', 'student', 'parent'),
  validate({ params: z.object({ studentId: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getStudentGamificationForActor({
      actor: req.user,
      studentId: req.validated.params.studentId,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/batches/:batchId/leaderboard',
  requireRole('admin', 'teacher', 'student'),
  validate({ params: z.object({ batchId: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getBatchXpLeaderboard({
      actor: req.user,
      batchId: req.validated.params.batchId,
    });
    return sendSuccess(res, data);
  })
);

export default router;
