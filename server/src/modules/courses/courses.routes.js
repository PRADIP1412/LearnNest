import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createCourseController,
  listCoursesController,
  updateCourseController,
} from './courses.controller.js';
import {
  courseIdParamsSchema,
  createCourseSchema,
  listCoursesQuerySchema,
  updateCourseSchema,
} from './courses.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listCoursesQuerySchema }), listCoursesController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createCourseSchema }),
  createCourseController
);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: courseIdParamsSchema, body: updateCourseSchema }),
  updateCourseController
);

export default router;
