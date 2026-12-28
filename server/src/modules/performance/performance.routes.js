import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  getPerformance,
  getReportCardData,
} from '../../services/performance.service.js';
import { buildReportCardPdfBuffer } from '../../services/reportCardPdf.service.js';
import { getInstituteSettings } from '../../services/settings.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const perfQuery = z.object({
  batchId: objectId.optional(),
  studentId: objectId.optional(),
});

const reportQuery = z.object({
  studentId: objectId.optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  validate({ query: perfQuery }),
  asyncHandler(async (req, res) => {
    const data = await getPerformance({
      actor: req.user,
      query: req.validated.query,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/report-card',
  validate({ query: reportQuery }),
  asyncHandler(async (req, res) => {
    const [report, institute] = await Promise.all([
      getReportCardData({
        actor: req.user,
        studentId: req.validated.query.studentId,
      }),
      getInstituteSettings(),
    ]);
    const pdf = await buildReportCardPdfBuffer(report, institute);
    const safeName = String(report.student.admissionNo || 'student').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="report-card-${safeName}.pdf"`);
    return res.status(200).send(pdf);
  })
);

export default router;
