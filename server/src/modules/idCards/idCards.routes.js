import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  generateIdCardPdfForStudent,
  getMyIdCardMeta,
  getStudentCardHistoryForAdmin,
  issueIdCardForStudent,
  reissueIdCardForStudent,
  revokeIdCard,
  verifyIdCardByToken,
} from '../../services/idCard.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const reasonBody = z.object({
  reason: z.string().trim().max(300).optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged);

// Staff QR verification (requires admin or teacher login!)
router.get(
  '/verify/:token',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ token: z.string().trim().min(10).max(120) }) }),
  asyncHandler(async (req, res) => {
    const data = await verifyIdCardByToken({ token: req.validated.params.token });
    return sendSuccess(res, data);
  })
);

// Student self-service
router.get(
  '/me',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const data = await getMyIdCardMeta({ actor: req.user });
    return sendSuccess(res, data);
  })
);

router.get(
  '/me/pdf',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const { buffer, filename } = await generateIdCardPdfForStudent({
      actor: req.user,
      studentId: req.user._id,
      allowAutoIssue: true,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  })
);

// Admin card management
router.get(
  '/students/:studentId',
  requireRole('admin'),
  validate({ params: z.object({ studentId: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getStudentCardHistoryForAdmin({
      studentId: req.validated.params.studentId,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/students/:studentId/issue',
  requireRole('admin'),
  validate({ params: z.object({ studentId: objectId }) }),
  asyncHandler(async (req, res) => {
    const card = await issueIdCardForStudent({
      actor: req.user,
      studentId: req.validated.params.studentId,
    });
    return sendSuccess(res, card, { statusCode: 201 });
  })
);

router.post(
  '/students/:studentId/reissue',
  requireRole('admin'),
  validate({ params: z.object({ studentId: objectId }), body: reasonBody }),
  asyncHandler(async (req, res) => {
    const card = await reissueIdCardForStudent({
      actor: req.user,
      studentId: req.validated.params.studentId,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, card, { statusCode: 201 });
  })
);

router.get(
  '/students/:studentId/pdf',
  requireRole('admin'),
  validate({ params: z.object({ studentId: objectId }) }),
  asyncHandler(async (req, res) => {
    const { buffer, filename } = await generateIdCardPdfForStudent({
      actor: req.user,
      studentId: req.validated.params.studentId,
      allowAutoIssue: false,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  })
);

router.post(
  '/:id/revoke',
  requireRole('admin'),
  validate({ params: z.object({ id: objectId }), body: reasonBody }),
  asyncHandler(async (req, res) => {
    const card = await revokeIdCard({
      actor: req.user,
      cardId: req.validated.params.id,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, card);
  })
);

export default router;
