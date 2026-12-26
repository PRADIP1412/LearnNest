import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  listPaymentsController,
  previewOfflinePaymentController,
  recordOfflinePaymentController,
  reversePaymentController,
} from './payments.controller.js';
import {
  createOfflinePaymentSchema,
  listPaymentsQuerySchema,
  paymentIdParamsSchema,
  previewOfflinePaymentSchema,
  reversePaymentSchema,
} from './payments.validation.js';

const router = Router();

// Teachers get 403 on ALL fee endpoints.
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'student', 'parent'),
  validate({ query: listPaymentsQuerySchema }),
  listPaymentsController
);

router.post(
  '/offline/preview',
  requireRole('admin'),
  validate({ body: previewOfflinePaymentSchema }),
  previewOfflinePaymentController
);

router.post(
  '/offline',
  requireRole('admin'),
  validate({ body: createOfflinePaymentSchema }),
  recordOfflinePaymentController
);

router.post(
  '/:id/reverse',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema, body: reversePaymentSchema }),
  reversePaymentController
);

export default router;
