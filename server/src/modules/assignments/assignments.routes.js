import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createAssignmentsMultiBatch,
  deleteAssignment,
  getAssignmentById,
  getAssignmentFileLink,
  listAssignments,
  listAssignmentSubmissions,
  updateAssignment,
  upsertStudentSubmission,
} from '../../services/assignments.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const fileInput = z.object({
  publicId: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(160),
});

const listQuery = z.object({
  batchId: objectId.optional(),
  subjectId: objectId.optional(),
  studentId: objectId.optional(),
  status: z.enum(['active', 'archived']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createBody = z.object({
  title: z.string().trim().min(2).max(160),
  instructions: z.string().trim().max(4000).optional(),
  subjectId: objectId,
  batchIds: z.array(objectId).min(1).max(50),
  topicId: objectId.nullable().optional(),
  dueAt: z.string().min(1),
  maxMarks: z.coerce.number().positive(),
  files: z.array(fileInput).max(5).optional(),
});

const updateBody = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  instructions: z.string().trim().max(4000).optional(),
  dueAt: z.string().min(1).optional(),
  maxMarks: z.coerce.number().positive().optional(),
  status: z.enum(['active', 'archived']).optional(),
  files: z.array(fileInput).max(5).optional(),
});

const submitBody = z.object({
  files: z.array(fileInput).min(1).max(5),
});

const subsQuery = z.object({
  status: z.enum(['submitted', 'late', 'missing', 'graded', 'optional', 'returned']).optional(),
});

const idParams = z.object({ id: objectId });
const fileParams = z.object({ id: objectId, index: z.coerce.number().int().min(0).max(4) });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'teacher', 'student', 'parent'),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const result = await listAssignments({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.post(
  '/',
  requireRole('admin', 'teacher'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const assignments = await createAssignmentsMultiBatch({
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, { assignments }, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  requireRole('admin', 'teacher', 'student', 'parent'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getAssignmentById({
      assignmentId: req.validated.params.id,
      actor: req.user,
      studentIdQuery: req.query.studentId || null,
    });
    return sendSuccess(res, data);
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const data = await updateAssignment({
      assignmentId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

router.delete(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteAssignment({
      assignmentId: req.validated.params.id,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/files/:index',
  requireRole('admin', 'teacher', 'student', 'parent'),
  validate({ params: fileParams }),
  asyncHandler(async (req, res) => {
    const data = await getAssignmentFileLink({
      assignmentId: req.validated.params.id,
      fileIndex: req.validated.params.index,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.put(
  '/:id/submission',
  requireRole('student'),
  validate({ params: idParams, body: submitBody }),
  asyncHandler(async (req, res) => {
    const submission = await upsertStudentSubmission({
      assignmentId: req.validated.params.id,
      actor: req.user,
      files: req.validated.body.files,
    });
    return sendSuccess(res, { submission });
  })
);

router.get(
  '/:id/submissions',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, query: subsQuery }),
  asyncHandler(async (req, res) => {
    const data = await listAssignmentSubmissions({
      assignmentId: req.validated.params.id,
      actor: req.user,
      statusFilter: req.validated.query.status || '',
    });
    return sendSuccess(res, data);
  })
);

export default router;
