import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  addRemarkController,
  createUserController,
  getUserByIdController,
  listUsersController,
  resetUserPasswordController,
  updateUserController,
} from './users.controller.js';
import {
  addRemarkSchema,
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  userIdParamsSchema,
} from './users.validation.js';
import { getStudentAcademicHistory } from '../../services/academicHistory.service.js';
import {
  buildStudentImportTemplateCsv,
  commitStudentImportChunk,
  previewStudentImport,
} from '../../services/studentImport.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { z } from 'zod';

const importPreviewSchema = z.object({
  csvText: z.string().min(1, { error: 'CSV content is required' }).max(2_000_000),
  batchId: z.string().regex(/^[0-9a-fA-F]{24}$/).nullable().optional(),
});

const importCommitSchema = z.object({
  rows: z.array(z.record(z.string(), z.any())).min(1).max(100),
  batchId: z.string().regex(/^[0-9a-fA-F]{24}$/).nullable().optional(),
  allowDuplicateRowIndices: z.array(z.number().int().min(1)).default([]),
  sendEmail: z.boolean().default(false),
});

const router = Router();

router.use(auth, requirePasswordChanged);

// Admin lists all; Teacher reads own actively enrolled students only.
router.get(
  '/',
  requireRole('admin', 'teacher'),
  validate({ query: listUsersQuerySchema }),
  listUsersController
);

router.post(
  '/',
  requireRole('admin'),
  validate({ body: createUserSchema }),
  createUserController
);

// CSV student import (K5 / B1 — admin only; MUST be declared before /:id routes!)
router.get(
  '/import/template',
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const csv = buildStudentImportTemplateCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="learnnest-students-template.csv"');
    return res.status(200).send(csv);
  })
);

router.post(
  '/import/preview',
  requireRole('admin'),
  validate({ body: importPreviewSchema }),
  asyncHandler(async (req, res) => {
    const data = await previewStudentImport({
      csvText: req.validated.body.csvText,
      batchId: req.validated.body.batchId || null,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/import/commit',
  requireRole('admin'),
  validate({ body: importCommitSchema }),
  asyncHandler(async (req, res) => {
    const data = await commitStudentImportChunk({
      actorId: req.user._id,
      rows: req.validated.body.rows,
      batchId: req.validated.body.batchId || null,
      allowDuplicateRowIndices: req.validated.body.allowDuplicateRowIndices,
      sendEmail: req.validated.body.sendEmail,
    });
    return sendSuccess(res, data);
  })
);

// Academic history (B3): admin, teacher (current taught subjects only), student (own/'me'), parent (studentProfile.parentIds only).
router.get(
  '/:id/history',
  requireRole('admin', 'teacher', 'student', 'parent'),
  asyncHandler(async (req, res) => {
    const history = await getStudentAcademicHistory({
      actor: req.user,
      targetUserId: req.params.id,
    });
    return sendSuccess(res, history);
  })
);

// Admin full; Teacher limited own students; Parent limited linked children (visible remarks only).
router.get(
  '/:id',
  requireRole('admin', 'teacher', 'parent'),
  validate({ params: userIdParamsSchema }),
  getUserByIdController
);

router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: userIdParamsSchema, body: updateUserSchema }),
  updateUserController
);

router.post(
  '/:id/reset-password',
  requireRole('admin'),
  validate({ params: userIdParamsSchema }),
  resetUserPasswordController
);

router.post(
  '/:id/remarks',
  requireRole('admin', 'teacher'),
  validate({ params: userIdParamsSchema, body: addRemarkSchema }),
  addRemarkController
);

export default router;
