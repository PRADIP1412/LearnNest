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
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';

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
