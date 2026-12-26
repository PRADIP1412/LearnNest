import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  closeEnrollmentController,
  createEnrollmentController,
  getEnrollmentFeeImpactController,
  listEnrollmentsController,
  moveEnrollmentController,
} from './enrollments.controller.js';
import {
  closeEnrollmentSchema,
  createEnrollmentSchema,
  enrollmentIdParamsSchema,
  feeImpactQuerySchema,
  listEnrollmentsQuerySchema,
  moveEnrollmentSchema,
} from './enrollments.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get('/', validate({ query: listEnrollmentsQuerySchema }), listEnrollmentsController);
router.post('/', validate({ body: createEnrollmentSchema }), createEnrollmentController);
router.get(
  '/:id/fee-impact',
  validate({ params: enrollmentIdParamsSchema, query: feeImpactQuerySchema }),
  getEnrollmentFeeImpactController
);
router.post(
  '/:id/move',
  validate({ params: enrollmentIdParamsSchema, body: moveEnrollmentSchema }),
  moveEnrollmentController
);
router.post(
  '/:id/close',
  validate({ params: enrollmentIdParamsSchema, body: closeEnrollmentSchema }),
  closeEnrollmentController
);

export default router;
