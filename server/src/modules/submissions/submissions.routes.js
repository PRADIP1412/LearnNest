import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  getSubmissionFileLink,
  gradeSubmission,
  returnSubmissionForResubmission,
} from '../../services/assignments.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const idParams = z.object({ id: objectId });
const fileParams = z.object({ id: objectId, index: z.coerce.number().int().min(0).max(4) });

const gradeBody = z.object({
  marks: z.coerce.number().min(0),
  feedback: z.string().trim().max(2000).optional(),
  expectedRevision: z.coerce.number().int().min(0),
});

const returnBody = z.object({
  note: z.string().trim().min(2).max(1000).optional(),
  expectedRevision: z.coerce.number().int().min(0).optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged);

router.patch(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: gradeBody }),
  asyncHandler(async (req, res) => {
    const submission = await gradeSubmission({
      submissionId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, { submission });
  })
);

router.post(
  '/:id/return',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: returnBody }),
  asyncHandler(async (req, res) => {
    const submission = await returnSubmissionForResubmission({
      submissionId: req.validated.params.id,
      actor: req.user,
      note: req.validated.body.note,
      expectedRevision: req.validated.body.expectedRevision,
    });
    return sendSuccess(res, { submission });
  })
);

router.get(
  '/:id/files/:index',
  requireRole('admin', 'teacher', 'student', 'parent'),
  validate({ params: fileParams }),
  asyncHandler(async (req, res) => {
    const data = await getSubmissionFileLink({
      submissionId: req.validated.params.id,
      fileIndex: req.validated.params.index,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

export default router;
