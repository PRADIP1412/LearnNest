import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import { recordActivity } from '../../services/activityLog.service.js';
import { buildFeeReport, feeReportToCsv } from '../../services/feeReports.service.js';
import {
  UTF8_BOM,
  attendanceReportToCsv,
  buildAttendanceSummaryReport,
  buildPerformanceExportReport,
  buildStudentsReport,
  performanceReportToCsv,
  studentsReportToCsv,
} from '../../services/generalReports.service.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID format' });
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

const studentsReportQuerySchema = z.object({
  batchId: objectIdSchema.optional(),
  courseId: objectIdSchema.optional(),
  medium: z.enum(['English', 'Gujarati']).optional(),
  academicYear: z.string().trim().max(20).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  enrollmentStatus: z.enum(['active', 'transferred', 'promoted', 'left']).default('active'),
  format: z.enum(['json', 'csv']).default('json'),
});

const attendanceReportQuerySchema = z.object({
  batchId: objectIdSchema.optional(),
  subjectId: objectIdSchema.optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const performanceReportQuerySchema = z.object({
  batchId: objectIdSchema.optional(),
  subjectId: objectIdSchema.optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

const router = Router();
router.use(auth, requirePasswordChanged);

async function auditExport(req, reportType, filters, rowCount) {
  await recordActivity({
    actorId: req.user._id,
    action: 'report.export',
    entity: 'reports',
    entityId: req.user._id,
    after: { reportType, filters, rowCount },
  });
}

// Teachers strictly get 403 on fee reports; accountant may view & export CSV.
router.get(
  '/fees',
  requireRole('admin', 'accountant'),
  validate({ query: feesReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const { format, ...opts } = req.validated.query;
    const report = await buildFeeReport(opts);

    if (format === 'csv') {
      const csv = UTF8_BOM + feeReportToCsv(report);
      await auditExport(req, 'fees', opts, report.rows?.length || 0);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="learnnest-fees-${report.view}.csv"`);
      return res.status(200).send(csv);
    }

    return sendSuccess(res, { report });
  })
);

// Students report (admin full; teacher scoped own batches, NO private contacts/dob/address/parent/concession)
router.get(
  '/students',
  requireRole('admin', 'teacher'),
  validate({ query: studentsReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const { format, ...filters } = req.validated.query;
    const report = await buildStudentsReport({ actor: req.user, filters });

    if (format === 'csv') {
      const csv = studentsReportToCsv(report);
      await auditExport(req, 'students', filters, report.rows.length);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="learnnest-students.csv"');
      return res.status(200).send(csv);
    }

    return sendSuccess(res, { report });
  })
);

router.get(
  '/attendance',
  requireRole('admin', 'teacher'),
  validate({ query: attendanceReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const { format, ...filters } = req.validated.query;
    const report = await buildAttendanceSummaryReport({ actor: req.user, filters });

    if (format === 'csv') {
      const csv = attendanceReportToCsv(report);
      await auditExport(req, 'attendance', filters, report.rows.length);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="learnnest-attendance.csv"');
      return res.status(200).send(csv);
    }

    return sendSuccess(res, { report });
  })
);

// Performance report (Correction #5: closed & published work ONLY)
router.get(
  '/performance',
  requireRole('admin', 'teacher'),
  validate({ query: performanceReportQuerySchema }),
  asyncHandler(async (req, res) => {
    const { format, ...filters } = req.validated.query;
    const report = await buildPerformanceExportReport({ actor: req.user, filters });

    if (format === 'csv') {
      const csv = performanceReportToCsv(report);
      await auditExport(req, 'performance', filters, report.rows.length);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="learnnest-performance.csv"');
      return res.status(200).send(csv);
    }

    return sendSuccess(res, { report });
  })
);

export default router;
