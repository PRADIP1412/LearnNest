import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { getDashboardForUser } from '../../services/dashboard.service.js';

const router = Router();

const dashboardQuerySchema = z.object({
  childId: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid child ID format' })
    .optional(),
});

router.use(auth, requirePasswordChanged);

router.get(
  '/',
  validate({ query: dashboardQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await getDashboardForUser({
      user: req.user,
      childId: req.validated.query.childId || null,
    });
    return sendSuccess(res, data);
  })
);

export default router;
