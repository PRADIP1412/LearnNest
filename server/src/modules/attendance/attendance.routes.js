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
  getAttendanceReport,
  getMissedTopicsReport,
} from '../../services/attendance.service.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID format' });
const dateSchema = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const attendanceQuerySchema = z.object({
  studentId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
  subjectId: objectIdSchema.optional(),
  academicYear: z.string().trim().max(20).optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
});

const missedTopicsQuerySchema = z.object({
  studentId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
  subjectId: objectIdSchema.optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student', 'parent'));

router.get(
  '/',
  validate({ query: attendanceQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await getAttendanceReport({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, data);
  })
);

router.get(
  '/missed-topics',
  validate({ query: missedTopicsQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await getMissedTopicsReport({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, data);
  })
);

export default router;
