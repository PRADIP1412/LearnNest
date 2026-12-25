import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { isValidDateString } from '../../utils/date.js';
import { calculateTeacherWorkload } from '../../services/cover.service.js';

const router = Router();

const paramsSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid teacher ID' }),
});

const querySchema = z.object({
  fromDate: z.string().refine((v) => isValidDateString(v), { error: 'Invalid date' }).optional(),
  toDate: z.string().refine((v) => isValidDateString(v), { error: 'Invalid date' }).optional(),
});

router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher'));

router.get(
  '/:id/workload',
  validate({ params: paramsSchema, query: querySchema }),
  asyncHandler(async (req, res) => {
    const teacherId = req.validated.params.id;
    if (req.user.role === 'teacher' && String(req.user._id) !== teacherId) {
      throw new AppError('Teachers can only view their own workload.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const workload = await calculateTeacherWorkload({
      teacherId,
      fromDate: req.validated.query.fromDate,
      toDate: req.validated.query.toDate,
    });
    return sendSuccess(res, { workload });
  })
);

export default router;
