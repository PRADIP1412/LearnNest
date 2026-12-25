import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createUserController,
  getUserByIdController,
  listUsersController,
  resetUserPasswordController,
  updateUserController,
} from './users.controller.js';
import {
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  userIdParamsSchema,
} from './users.validation.js';

const router = Router();

// Admin only in Section 1.3 (teacher access comes with batches in Section 2).
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get('/', validate({ query: listUsersQuerySchema }), listUsersController);
router.post('/', validate({ body: createUserSchema }), createUserController);
router.get('/:id', validate({ params: userIdParamsSchema }), getUserByIdController);
router.patch(
  '/:id',
  validate({ params: userIdParamsSchema, body: updateUserSchema }),
  updateUserController
);
router.post(
  '/:id/reset-password',
  validate({ params: userIdParamsSchema }),
  resetUserPasswordController
);

export default router;
