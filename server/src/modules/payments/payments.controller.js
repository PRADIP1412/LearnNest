import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  listPayments,
  previewOfflinePayment,
  recordOfflinePayment,
  reversePayment,
} from './payments.service.js';
import {
  checkRazorpayOrderStatus,
  createRazorpayOrder,
  generateReceiptPdfForPayment,
  handleRazorpayWebhook,
  resolveUnallocatedPayment,
  verifyRazorpayPayment,
} from './paymentsOnline.service.js';
import {
  initiateRazorpayRefund,
  listRefundsForPayment,
  previewRazorpayRefund,
} from './refunds.service.js';

export const listPaymentsController = asyncHandler(async (req, res) => {
  const { payments, meta } = await listPayments({
    actor: req.user,
    query: req.validated.query,
  });
  return sendSuccess(res, { payments }, { meta });
});

export const previewOfflinePaymentController = asyncHandler(async (req, res) => {
  const preview = await previewOfflinePayment({ data: req.validated.body });
  return sendSuccess(res, { preview });
});

export const recordOfflinePaymentController = asyncHandler(async (req, res) => {
  const headerKey = req.get('Idempotency-Key');
  const { payment, duplicate } = await recordOfflinePayment({
    actorId: req.user._id,
    data: req.validated.body,
    headerIdempotencyKey: headerKey,
  });
  return sendSuccess(
    res,
    { payment, duplicate },
    { statusCode: duplicate ? 200 : 201 }
  );
});

export const reversePaymentController = asyncHandler(async (req, res) => {
  const reversal = await reversePayment({
    actorId: req.user._id,
    paymentId: req.validated.params.id,
    reason: req.validated.body.reason,
  });
  return sendSuccess(res, { reversal }, { statusCode: 201 });
});

export const createOrderController = asyncHandler(async (req, res) => {
  const result = await createRazorpayOrder({
    actor: req.user,
    data: req.validated.body,
  });
  return sendSuccess(res, result, { statusCode: result.reused ? 200 : 201 });
});

export const verifyPaymentController = asyncHandler(async (req, res) => {
  const result = await verifyRazorpayPayment({
    actor: req.user,
    data: req.validated.body,
  });
  return sendSuccess(res, result);
});

export const webhookController = asyncHandler(async (req, res) => {
  const result = await handleRazorpayWebhook({
    rawBodyBuffer: req.body,
    signature: req.get('X-Razorpay-Signature'),
    eventId: req.get('X-Razorpay-Event-Id') || null,
  });
  return sendSuccess(res, result);
});

export const checkOrderStatusController = asyncHandler(async (req, res) => {
  const result = await checkRazorpayOrderStatus({
    actor: req.user,
    orderId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});

export const resolveUnallocatedController = asyncHandler(async (req, res) => {
  const payment = await resolveUnallocatedPayment({
    actorId: req.user._id,
    paymentId: req.validated.params.id,
    data: req.validated.body,
  });
  return sendSuccess(res, { payment });
});

export const getReceiptPdfController = asyncHandler(async (req, res) => {
  const { buffer, filename } = await generateReceiptPdfForPayment({
    actor: req.user,
    paymentId: req.validated.params.id,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.status(200).send(buffer);
});

export const previewRefundController = asyncHandler(async (req, res) => {
  const preview = await previewRazorpayRefund({
    paymentId: req.validated.params.id,
    data: req.validated.body,
  });
  return sendSuccess(res, { preview });
});

export const initiateRefundController = asyncHandler(async (req, res) => {
  const result = await initiateRazorpayRefund({
    actorId: req.user._id,
    paymentId: req.validated.params.id,
    data: req.validated.body,
    headerIdempotencyKey: req.get('Idempotency-Key'),
  });
  const statusCode = result.uncertain ? 202 : result.duplicate ? 200 : 201;
  return sendSuccess(res, result, { statusCode });
});

export const listPaymentRefundsController = asyncHandler(async (req, res) => {
  const result = await listRefundsForPayment({
    paymentId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});
