import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  checkOrderStatusController,
  createOrderController,
  getReceiptPdfController,
  initiateRefundController,
  listPaymentRefundsController,
  listPaymentsController,
  previewOfflinePaymentController,
  previewRefundController,
  recordOfflinePaymentController,
  resolveUnallocatedController,
  reversePaymentController,
  verifyPaymentController,
} from './payments.controller.js';
import {
  createOfflinePaymentSchema,
  createRazorpayOrderSchema,
  initiateRefundSchema,
  listPaymentsQuerySchema,
  orderIdParamsSchema,
  paymentIdParamsSchema,
  previewOfflinePaymentSchema,
  refundPreviewSchema,
  resolveUnallocatedSchema,
  reversePaymentSchema,
  verifyRazorpaySchema,
} from './payments.validation.js';

const router = Router();

// Teachers get 403 on ALL fee endpoints.
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'accountant', 'student', 'parent'),
  validate({ query: listPaymentsQuerySchema }),
  listPaymentsController
);

router.post(
  '/offline/preview',
  requireRole('admin', 'accountant'),
  validate({ body: previewOfflinePaymentSchema }),
  previewOfflinePaymentController
);

router.post(
  '/offline',
  requireRole('admin', 'accountant'),
  validate({ body: createOfflinePaymentSchema }),
  recordOfflinePaymentController
);

router.post(
  '/order',
  requireRole('student', 'parent'),
  validate({ body: createRazorpayOrderSchema }),
  createOrderController
);

router.post(
  '/verify',
  requireRole('student', 'parent'),
  validate({ body: verifyRazorpaySchema }),
  verifyPaymentController
);

router.post(
  '/orders/:id/check-status',
  requireRole('admin', 'student', 'parent'),
  validate({ params: orderIdParamsSchema }),
  checkOrderStatusController
);

router.post(
  '/:id/resolve-unallocated',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema, body: resolveUnallocatedSchema }),
  resolveUnallocatedController
);

router.get(
  '/:id/receipt',
  requireRole('admin', 'accountant', 'student', 'parent'),
  validate({ params: paymentIdParamsSchema }),
  getReceiptPdfController
);

router.post(
  '/:id/reverse',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema, body: reversePaymentSchema }),
  reversePaymentController
);

// Razorpay test-mode refunds (admin only; accountant strictly blocked by allowlist + requireRole)
router.post(
  '/:id/refund/preview',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema, body: refundPreviewSchema }),
  previewRefundController
);

router.post(
  '/:id/refund',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema, body: initiateRefundSchema }),
  initiateRefundController
);

router.get(
  '/:id/refunds',
  requireRole('admin'),
  validate({ params: paymentIdParamsSchema }),
  listPaymentRefundsController
);

export default router;
