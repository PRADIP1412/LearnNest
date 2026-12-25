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
