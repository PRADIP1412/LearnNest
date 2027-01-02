import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { escapeRegex } from '../../utils/academics.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { Batch } from '../../models/Batch.js';
import { Enrollment } from '../../models/Enrollment.js';
import { User } from '../../models/User.js';
import { runFeeReminders } from '../../services/feeReminder.service.js';

const remindersBodySchema = z
  .object({
    stage: z.enum(['all', 'upcoming_3d', 'overdue']).optional().default('all'),
    dryRun: z.boolean().optional().default(false),
  })
  .strict();

const feeStudentsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const feeBatchesQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'accountant'));

router.post(
  '/reminders',
  validate({ body: remindersBodySchema }),
  asyncHandler(async (req, res) => {
    const report = await runFeeReminders(req.validated.body);
    return sendSuccess(res, { report });
  })
);

// Minimal student picker for fee desk (ONLY name, admissionNo & batch — zero private details).
router.get(
  '/students',
  validate({ query: feeStudentsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { search, ...paging } = req.validated.query;
    const { page, limit, skip } = parsePagination(paging, { defaultLimit: 20, maxLimit: 100 });
    const filter = { role: 'student' };
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: rx }, { 'studentProfile.admissionNo': rx }];
    }
    const [rows, total] = await Promise.all([
      User.find(filter)
        .select('name studentProfile.admissionNo')
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);
    const studentIds = rows.map((u) => u._id);
    const activeEnrs = studentIds.length
      ? await Enrollment.find({ studentId: { $in: studentIds }, status: 'active' })
          .select('studentId batchId')
          .populate('batchId', 'name academicYear')
          .lean()
      : [];
    const batchByStudent = new Map(
      activeEnrs.map((e) => [
        String(e.studentId),
        e.batchId?.name || '',
      ])
    );
    const students = rows.map((u) => ({
      id: String(u._id),
      name: u.name,
      admissionNo: u.studentProfile?.admissionNo || '',
      activeBatchName: batchByStudent.get(String(u._id)) || '',
    }));
    return sendSuccess(res, { students }, { meta: buildPaginationMeta({ page, limit, total }) });
  })
);

// Minimal batch picker for fee plans & invoice generation (no timetable/teachers/roster).
router.get(
  '/batches',
  validate({ query: feeBatchesQuerySchema }),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.validated.query.status) filter.status = req.validated.query.status;
    const rows = await Batch.find(filter)
      .select('name academicYear status')
      .sort({ academicYear: -1, name: 1 })
      .lean();
    const batches = rows.map((b) => ({
      id: String(b._id),
      name: b.name,
      academicYear: b.academicYear,
      status: b.status,
    }));
    return sendSuccess(res, { batches });
  })
);

export default router;
