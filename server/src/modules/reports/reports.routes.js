import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import { buildFeeReport, feeReportToCsv } from '../../services/feeReports.service.js';

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

const feesReportQuerySchema = z.object({
  view: z
    .enum(['daily', 'monthly', 'fy', 'by_method', 'outstanding_by_batch'])
    .default('daily'),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
  fy: z.string().regex(/^FY\d{4}-\d{2}$/, { error: 'FY format must be FY2026-27' }).optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const router = Router();
// Teachers get 403 on fee reports!
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get(
  '/fees',
  validate({ query: feesReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const { format, ...opts } = req.validated.query;
    const report = await buildFeeReport(opts);

    if (format === 'csv') {
      const csv = feeReportToCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="learnnest-fees-${report.view}.csv"`);
      return res.status(200).send(csv);
    }

    return sendSuccess(res, { report });
  })
);

export default router;
