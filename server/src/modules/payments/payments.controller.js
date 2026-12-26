import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  listPayments,
  previewOfflinePayment,
  recordOfflinePayment,
  reversePayment,
} from './payments.service.js';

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
