import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import { SALARY_METHODS, SALARY_STATUSES } from '../../models/Salary.js';
import {
  createSalary,
  deleteSalaryDraft,
  exportSalariesCsv,
  generateSalarySlipPdf,
  getSalaryById,
  listSalaries,
  listSalaryTeachers,
  markSalaryPaid,
  reverseSalary,
  updateSalaryDraft,
} from '../../services/salaries.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: 'Month must be YYYY-MM' });
const dateStr = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const lineItemSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    amount: z.number().int().positive().max(1_000_000_000),
  })
  .strict();

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  teacherId: objectId.optional(),
  month: monthStr.optional(),
  fromMonth: monthStr.optional(),
  toMonth: monthStr.optional(),
  status: z.enum(SALARY_STATUSES).optional(),
});

const createBodySchema = z
  .object({
    teacherId: objectId,
    month: monthStr,
    base: z.number().int().min(0).max(1_000_000_000),
    additions: z.array(lineItemSchema).max(30).optional().default([]),
    deductions: z.array(lineItemSchema).max(30).optional().default([]),
    note: z.string().trim().max(500).optional().default(''),
    reversesSalaryId: objectId.optional(),
  })
  .strict();

const updateBodySchema = z
  .object({
    base: z.number().int().min(0).max(1_000_000_000).optional(),
    additions: z.array(lineItemSchema).max(30).optional(),
    deductions: z.array(lineItemSchema).max(30).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

const payBodySchema = z
  .object({
    paidDate: dateStr.optional(),
    paidMethod: z.enum(SALARY_METHODS),
    paymentReference: z.string().trim().max(100).optional().default(''),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
  })
  .strict();

const reverseBodySchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

const idParams = z.object({ id: objectId });

const router = Router();
router.use(auth, requirePasswordChanged);

// Prevent browser/proxy caching of ALL salary responses, slips, and CSV exports!
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  next();
});

router.get(
  '/teachers',
  requireRole('admin', 'accountant'),
  asyncHandler(async (req, res) => {
    const teachers = await listSalaryTeachers({ actor: req.user });
    return sendSuccess(res, { teachers });
  })
);

router.get(
  '/export',
  requireRole('admin', 'accountant'),
  validate({ query: listQuerySchema }),
  asyncHandler(async (req, res) => {
    const csv = await exportSalariesCsv({ actor: req.user, query: req.validated.query });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="learnnest-salaries.csv"');
    return res.status(200).send(csv);
  })
);

router.get(
  '/',
  requireRole('admin', 'accountant', 'teacher'),
  validate({ query: listQuerySchema }),
  asyncHandler(async (req, res) => {
    const { salaries, meta } = await listSalaries({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, { salaries }, { meta });
  })
);

router.post(
  '/',
  requireRole('admin', 'accountant'),
  validate({ body: createBodySchema }),
  asyncHandler(async (req, res) => {
    const salary = await createSalary({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { salary }, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  requireRole('admin', 'accountant', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const salary = await getSalaryById({ actor: req.user, salaryId: req.validated.params.id });
    return sendSuccess(res, { salary });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'accountant'),
  validate({ params: idParams, body: updateBodySchema }),
  asyncHandler(async (req, res) => {
    const salary = await updateSalaryDraft({
      actor: req.user,
      salaryId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { salary });
  })
);

router.delete(
  '/:id',
  requireRole('admin', 'accountant'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteSalaryDraft({
      actor: req.user,
      salaryId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/pay',
  requireRole('admin', 'accountant'),
  validate({ params: idParams, body: payBodySchema }),
  asyncHandler(async (req, res) => {
    const result = await markSalaryPaid({
      actor: req.user,
      salaryId: req.validated.params.id,
      data: req.validated.body,
      headerIdempotencyKey: req.get('Idempotency-Key'),
    });
    return sendSuccess(res, result, { statusCode: result.duplicate ? 200 : 200 });
  })
);

router.post(
  '/:id/reverse',
  requireRole('admin', 'accountant'),
  validate({ params: idParams, body: reverseBodySchema }),
  asyncHandler(async (req, res) => {
    const salary = await reverseSalary({
      actor: req.user,
      salaryId: req.validated.params.id,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, { salary });
  })
);

router.get(
  '/:id/slip',
  requireRole('admin', 'accountant', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { buffer, filename } = await generateSalarySlipPdf({
      actor: req.user,
      salaryId: req.validated.params.id,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(buffer);
  })
);

export default router;
