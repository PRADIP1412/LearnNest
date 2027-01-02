import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Invoice } from '../../models/Invoice.js';
import { Payment } from '../../models/Payment.js';
import { Refund } from '../../models/Refund.js';
import { Enrollment } from '../../models/Enrollment.js';
import { Batch } from '../../models/Batch.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../../utils/clock.js';
import { toISTDateString } from '../../utils/date.js';
import { formatINR } from '../../utils/money.js';
import { recordActivity } from '../../services/activityLog.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';
import {
  assertStudentFeeAccess,
  computeInvoiceState,
  generateReceiptNo,
  lockStudentForFee,
  notifyStudentAndParentsForFee,
} from '../../services/fee.service.js';
import {
  assertRazorpayTestMode,
  getRazorpayClient,
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from '../../services/razorpay.service.js';
import { buildReceiptPdfBuffer } from '../../services/receiptPdf.service.js';
import { getInstituteSettings } from '../../services/settings.service.js';
import { handleRazorpayRefundWebhook } from './refunds.service.js';

function buildTargetKey({ studentId, amount, invoiceIds }) {
  const sorted = [...new Set(invoiceIds.map(String))].sort();
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ studentId: String(studentId), amount, invoiceIds: sorted }))
    .digest('hex');
}

function resolveCaptureDate(rzpPayment) {
  if (rzpPayment?.created_at && Number.isFinite(Number(rzpPayment.created_at))) {
    const dt = new Date(Number(rzpPayment.created_at) * 1000);
    return { paidAt: dt, paidDate: toISTDateString(dt) };
  }
  const now = getNow();
  return { paidAt: now, paidDate: toISTDateString(now) };
}

async function notifyAdminsUnallocated({ payment, studentName }) {
  const admins = await User.find({ role: 'admin', status: 'active' })
    .select('_id email name notificationPrefs')
    .lean();
  for (const admin of admins) {
    try {
      await notifyUserWithPrefs({
        user: admin,
        type: 'fee_unallocated',
        title: `Unallocated payment needs review (${payment.receiptNo})`,
        body: `${studentName}: ${formatINR(payment.unallocatedAmount)} excess captured online needs to be applied or marked refunded.`,
        link: '/admin/fees',
        dedupeKey: `fee_unallocated:${payment._id}:u:${admin._id}`,
        emailCategory: 'fees',
      });
    } catch {
      // Never fail capture flow for notification errors.
    }
  }
}

/**
 * Creates a Razorpay test-mode order (student/parent only).
 * - Server computes dues; min ₹1 (100 paise), partial allowed, never above total due.
 * - Pending orders NEVER affect invoice balances.
 * - Double-click reuses an open `created` order with the same targetKey (within 24h).
 */
export async function createRazorpayOrder({ actor, data }) {
  const { keyId } = assertRazorpayTestMode();
  await assertStudentFeeAccess(actor, data.studentId);
  if (actor.role !== 'student' && actor.role !== 'parent') {
    throw new AppError('Only students or parents can start online payments.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const todayIST = getTodayIST();
  const uniqueIds = [...new Set(data.invoiceIds.map(String))];
  const invoices = await Invoice.find({
    _id: { $in: uniqueIds.map((id) => new mongoose.Types.ObjectId(id)) },
    studentId: new mongoose.Types.ObjectId(data.studentId),
    status: { $in: ['pending', 'partial'] },
  })
    .sort({ dueDate: 1, instalmentNo: 1, createdAt: 1 })
    .lean();

  if (invoices.length !== uniqueIds.length) {
    throw new AppError('One or more selected invoices are invalid, paid, or cancelled.', {
      statusCode: 400,
      code: 'INVALID_INVOICES',
    });
  }

  const maxPayable = invoices.reduce(
    (sum, inv) => sum + computeInvoiceState(inv, todayIST).totalDue,
    0
  );
  if (maxPayable <= 0) {
    throw new AppError('Selected invoices have no due balance.', {
      statusCode: 400,
      code: 'NO_DUE_AMOUNT',
    });
  }

  const orderAmount = data.amount !== undefined ? data.amount : maxPayable;
  if (orderAmount < 100) {
    throw new AppError('Minimum online payment amount is ₹1.00.', {
      statusCode: 400,
      code: 'BELOW_MIN_AMOUNT',
    });
  }
  if (orderAmount > maxPayable) {
    throw new AppError(
      `Amount (${formatINR(orderAmount)}) exceeds total due (${formatINR(maxPayable)}) for selected invoices.`,
      { statusCode: 400, code: 'OVERPAYMENT', fields: { maxPayable } }
    );
  }

  const targetKey = buildTargetKey({
    studentId: data.studentId,
    amount: orderAmount,
    invoiceIds: uniqueIds,
  });
  const dayAgo = new Date(getNow().getTime() - 24 * 60 * 60 * 1000);

  // Double-click reuse check under student feeLockSeq.
  let reusedDoc = null;
  const checkSession = await mongoose.startSession();
  try {
    await checkSession.withTransaction(async () => {
      await lockStudentForFee(data.studentId, checkSession);
      const existingOpen = await Payment.findOne({
        studentId: new mongoose.Types.ObjectId(data.studentId),
        method: 'razorpay',
        status: 'created',
        targetKey,
        createdAt: { $gte: dayAgo },
      })
        .session(checkSession)
        .lean();
      if (existingOpen) reusedDoc = existingOpen;
    });
  } finally {
    await checkSession.endSession();
  }

  if (reusedDoc) {
    return {
      order: {
        paymentRecordId: String(reusedDoc._id),
        orderId: reusedDoc.orderId,
        amount: reusedDoc.amount,
        currency: 'INR',
        keyId,
        status: reusedDoc.status,
        targetInvoiceIds: (reusedDoc.targetInvoiceIds || []).map(String),
      },
      reused: true,
    };
  }

  const rzp = getRazorpayClient();
  const receiptTag = `ln_${String(data.studentId).slice(-6)}_${Date.now()}`.slice(0, 40);
  const rzpOrder = await rzp.orders.create({
    amount: orderAmount,
    currency: 'INR',
    receipt: receiptTag,
    notes: {
      studentId: String(data.studentId),
      targetKey: targetKey.slice(0, 32),
    },
  });

  const now = getNow();
  const created = await Payment.create({
    studentId: new mongoose.Types.ObjectId(data.studentId),
    allocations: [],
    kind: 'payment',
    amount: orderAmount,
    method: 'razorpay',
    status: 'created',
    orderId: rzpOrder.id,
    targetInvoiceIds: invoices.map((i) => i._id),
    targetKey,
    paidAt: now,
    paidDate: todayIST,
    recordedBy: actor._id,
    note: 'Online payment initiated',
  });

  return {
    order: {
      paymentRecordId: String(created._id),
      orderId: created.orderId,
      amount: created.amount,
      currency: 'INR',
      keyId,
      status: created.status,
      targetInvoiceIds: (created.targetInvoiceIds || []).map(String),
    },
    reused: false,
  };
}

/**
 * Single canonical, idempotent Razorpay capture settler called by:
 *  - checkout verify (`POST /payments/verify`)
 *  - webhook (`POST /payments/webhook`)
 *  - status check (`POST /payments/orders/:id/check-status`)
 *
 * Guarantees:
 *  - Racing callers create EXACTLY ONE payment, ONE FY receipt, ONE invoice credit.
 *  - Never applies offline backdating guard (Addition #1).
 *  - Never loses captured money: excess stored as `unallocatedAmount` (`pending_review`).
 */
export async function settleCapturedRazorpayPayment({
  rzpPayment,
  source = 'verify',
  actorId = null,
}) {
  if (!rzpPayment || !rzpPayment.order_id || !rzpPayment.id) {
    throw new AppError('Incomplete gateway payment data.', {
      statusCode: 400,
      code: 'INVALID_GATEWAY_PAYMENT',
    });
  }
  if (rzpPayment.currency !== 'INR') {
    throw new AppError(`Unexpected currency: ${rzpPayment.currency}`, {
      statusCode: 400,
      code: 'CURRENCY_MISMATCH',
    });
  }
  if (rzpPayment.status !== 'captured') {
    throw new AppError(`Payment is not captured (status: ${rzpPayment.status}).`, {
      statusCode: 400,
      code: 'PAYMENT_NOT_CAPTURED',
    });
  }

  const preOrder = await Payment.findOne({ orderId: rzpPayment.order_id }).lean();
  if (!preOrder) {
    return { notFound: true, alreadySettled: false, payment: null };
  }

  if (Number(rzpPayment.amount) !== preOrder.amount) {
    throw new AppError(
      `Captured amount (${rzpPayment.amount}) does not match order amount (${preOrder.amount}).`,
      { statusCode: 400, code: 'PAYMENT_AMOUNT_MISMATCH' }
    );
  }

  const { paidAt, paidDate } = resolveCaptureDate(rzpPayment);
  const session = await mongoose.startSession();
  let settledDoc = null;
  let alreadySettled = false;

  try {
    await session.withTransaction(async () => {
      await lockStudentForFee(preOrder.studentId, session);

      const current = await Payment.findById(preOrder._id).session(session).lean();
      if (current.status === 'success') {
        settledDoc = current;
        alreadySettled = true;
        return;
      }

      // Allocate strictly at capture time across still-open `targetInvoiceIds`
      // (oldest-first, fine-first). NEVER runs offline backdating check (Addition #1)!
      const targetIds = (current.targetInvoiceIds || []).map(String);
      const openInvoices = targetIds.length
        ? await Invoice.find({
            _id: { $in: targetIds.map((id) => new mongoose.Types.ObjectId(id)) },
            studentId: current.studentId,
            status: { $in: ['pending', 'partial'] },
          })
            .sort({ dueDate: 1, instalmentNo: 1, createdAt: 1 })
            .session(session)
            .lean()
        : [];

      let remaining = Number(rzpPayment.amount);
      const allocations = [];
      for (const inv of openInvoices) {
        if (remaining <= 0) break;
        const state = computeInvoiceState(inv, paidDate);
        if (state.totalDue <= 0) continue;

        const payFine = Math.min(remaining, state.fineDue);
        remaining -= payFine;
        const payPrincipal = Math.min(remaining, state.principalDue);
        remaining -= payPrincipal;

        if (payFine + payPrincipal === 0) continue;

        allocations.push({
          invoiceId: inv._id,
          amount: payPrincipal,
          fine: payFine,
        });

        const newPaidAmount = (inv.paidAmount || 0) + payPrincipal;
        const newFinePaid = (inv.finePaid || 0) + payFine;
        const clearsPrincipal = state.principalDue - payPrincipal === 0;
        const newFineDue = state.fineDue - payFine;
        const nextStatus = clearsPrincipal && newFineDue === 0 ? 'paid' : 'partial';

        const setFields = {
          paidAmount: newPaidAmount,
          finePaid: newFinePaid,
          fine: state.accruedFine,
          status: nextStatus,
        };
        if (clearsPrincipal && !inv.principalClearedDate) {
          setFields.principalClearedDate = paidDate;
        }
        await Invoice.updateOne({ _id: inv._id }, { $set: setFields }, { session });
      }

      const unallocatedAmount = remaining;
      const unallocatedStatus = unallocatedAmount > 0 ? 'pending_review' : 'none';
      const receiptNo = await generateReceiptNo(paidDate);

      const updated = await Payment.findOneAndUpdate(
        { _id: current._id, status: { $in: ['created', 'failed'] } },
        {
          $set: {
            status: 'success',
            paymentId: rzpPayment.id,
            receiptNo,
            allocations,
            unallocatedAmount,
            unallocatedStatus,
            paidAt,
            paidDate,
            failureReason: '',
            note:
              unallocatedAmount > 0
                ? `Online payment captured (${source}) — ${formatINR(unallocatedAmount)} unallocated`
                : `Online payment captured (${source})`,
          },
        },
        { returnDocument: 'after', session }
      ).lean();

      if (!updated) {
        settledDoc = await Payment.findById(current._id).session(session).lean();
        alreadySettled = true;
        return;
      }

      settledDoc = updated;

      await recordActivity({
        actorId: actorId || current.recordedBy || current.studentId,
        action: 'payment.online_capture',
        entity: 'payments',
        entityId: updated._id,
        after: {
          orderId: updated.orderId,
          paymentId: updated.paymentId,
          receiptNo: updated.receiptNo,
          amount: updated.amount,
          unallocatedAmount,
          source,
        },
        session,
      });
    });
  } catch (err) {
    if (err?.code === 11000) {
      const winner = await Payment.findOne({ orderId: rzpPayment.order_id }).lean();
      if (winner && winner.status === 'success') {
        return { payment: winner, alreadySettled: true, notFound: false };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }

  // Addition #7: exactly ONE in-app notice to student & active linked parents on capture!
  if (!alreadySettled && settledDoc) {
    const student = await User.findById(settledDoc.studentId).select('name').lean();
    await notifyStudentAndParentsForFee({
      studentId: settledDoc.studentId,
      type: 'fee_paid',
      title: `Online payment received (${settledDoc.receiptNo})`,
      body:
        settledDoc.unallocatedAmount > 0
          ? `${formatINR(settledDoc.amount)} paid online (${formatINR(settledDoc.unallocatedAmount)} pending review as unallocated).`
          : `${formatINR(settledDoc.amount)} paid online on ${settledDoc.paidDate}.`,
      dedupeKey: `fee_paid:${settledDoc._id}`,
    });
    if (settledDoc.unallocatedAmount > 0) {
      await notifyAdminsUnallocated({
        payment: settledDoc,
        studentName: student?.name || 'Student',
      });
    }
  }

  return { payment: settledDoc, alreadySettled, notFound: false };
}

export async function verifyRazorpayPayment({ actor, data }) {
  assertRazorpayTestMode();
  const order = await Payment.findOne({ orderId: data.razorpay_order_id }).lean();
  if (!order) {
    throw new AppError('Order not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  await assertStudentFeeAccess(actor, order.studentId);

  const validSig = verifyCheckoutSignature({
    orderId: data.razorpay_order_id,
    paymentId: data.razorpay_payment_id,
    signature: data.razorpay_signature,
  });
  if (!validSig) {
    throw new AppError('Payment signature verification failed.', {
      statusCode: 400,
      code: 'INVALID_SIGNATURE',
    });
  }

  // Always fetch payment directly from Razorpay API and verify!
  const rzp = getRazorpayClient();
  const rzpPayment = await rzp.payments.fetch(data.razorpay_payment_id);

  if (rzpPayment.order_id !== order.orderId) {
    throw new AppError('Payment does not belong to this order.', {
      statusCode: 400,
      code: 'ORDER_MISMATCH',
    });
  }

  const settled = await settleCapturedRazorpayPayment({
    rzpPayment,
    source: 'verify',
    actorId: actor._id,
  });
  return {
    payment: serializeSimplePayment(settled.payment),
    alreadySettled: settled.alreadySettled,
  };
}

export async function handleRazorpayWebhook({ rawBodyBuffer, signature, eventId = null }) {
  const validSig = verifyWebhookSignature({ rawBodyBuffer, signature });
  if (!validSig) {
    throw new AppError('Invalid webhook signature.', {
      statusCode: 400,
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });
  }

  let payload;
  try {
    payload = JSON.parse(rawBodyBuffer.toString('utf8'));
  } catch {
    throw new AppError('Malformed webhook payload.', {
      statusCode: 400,
      code: 'INVALID_JSON',
    });
  }

  const event = payload?.event;
  if (
    event === 'refund.created' ||
    event === 'refund.processed' ||
    event === 'refund.failed'
  ) {
    const rzpRefund = payload?.payload?.refund?.entity;
    return handleRazorpayRefundWebhook({ event, eventId, rzpRefund });
  }
  if (event === 'payment.captured' || event === 'order.paid') {
    const rzpPayment = payload?.payload?.payment?.entity;
    if (!rzpPayment?.id || !rzpPayment?.order_id) {
      return { received: true, ignored: true };
    }
    const res = await settleCapturedRazorpayPayment({
      rzpPayment,
      source: 'webhook',
    });
    if (res.notFound) {
      return { received: true, ignored: true };
    }
    return {
      received: true,
      duplicate: res.alreadySettled,
      receiptNo: res.payment?.receiptNo || null,
    };
  }

  if (event === 'payment.failed') {
    const rzpPayment = payload?.payload?.payment?.entity;
    if (!rzpPayment?.order_id) {
      return { received: true, ignored: true };
    }
    // Out-of-order safe: ONLY update `created` -> `failed`, never downgrade `success`!
    await Payment.updateOne(
      { orderId: rzpPayment.order_id, status: 'created' },
      {
        $set: {
          status: 'failed',
          failureReason: rzpPayment.error_description || 'Payment failed',
        },
      }
    );
    return { received: true, handled: 'payment.failed' };
  }

  // Addition #6: unknown events return 200 cleanly so Razorpay stops retrying.
  return { received: true, ignored: true };
}

export async function checkRazorpayOrderStatus({ actor, orderId }) {
  assertRazorpayTestMode();
  const order = await Payment.findOne({ orderId, method: 'razorpay' }).lean();
  if (!order) {
    throw new AppError('Online order not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  await assertStudentFeeAccess(actor, order.studentId);

  if (order.status === 'success') {
    return {
      payment: serializeSimplePayment(order),
      updated: false,
      alreadySettled: true,
    };
  }

  const rzp = getRazorpayClient();
  const list = await rzp.orders.fetchPayments(order.orderId);
  const items = Array.isArray(list?.items) ? list.items : [];

  const captured = items.find((item) => item.status === 'captured');
  if (captured) {
    const res = await settleCapturedRazorpayPayment({
      rzpPayment: captured,
      source: 'status_check',
      actorId: actor._id,
    });
    return {
      payment: serializeSimplePayment(res.payment),
      updated: !res.alreadySettled,
      alreadySettled: res.alreadySettled,
    };
  }

  const hasActiveAttempt = items.some((i) => i.status === 'authorized' || i.status === 'created');
  const allFailed = items.length > 0 && !hasActiveAttempt && items.every((i) => i.status === 'failed');
  if (allFailed && order.status === 'created') {
    const lastFail = items[items.length - 1];
    const updated = await Payment.findOneAndUpdate(
      { _id: order._id, status: 'created' },
      {
        $set: {
          status: 'failed',
          failureReason: lastFail?.error_description || 'All payment attempts failed',
        },
      },
      { returnDocument: 'after' }
    ).lean();
    return {
      payment: serializeSimplePayment(updated || order),
      updated: Boolean(updated),
      alreadySettled: false,
    };
  }

  return {
    payment: serializeSimplePayment(order),
    updated: false,
    alreadySettled: false,
  };
}

/**
 * Addition #2: Admin applies unallocated excess to an open invoice of the same student
 * (NO new Payment row, NO second receipt!) OR marks it refunded with a reference.
 * Conditional status transition ensures NEVER both, NEVER twice!
 */
export async function resolveUnallocatedPayment({ actorId, paymentId, data }) {
  const todayIST = getTodayIST();
  const session = await mongoose.startSession();
  let updatedPayment = null;

  try {
    await session.withTransaction(async () => {
      const pre = await Payment.findById(paymentId).session(session).lean();
      if (!pre) {
        throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      await lockStudentForFee(pre.studentId, session);

      const payment = await Payment.findById(paymentId).session(session).lean();
      if (payment.unallocatedStatus !== 'pending_review' || (payment.unallocatedAmount || 0) <= 0) {
        throw new AppError(
          `No pending unallocated excess on this payment (current status: ${payment.unallocatedStatus}).`,
          { statusCode: 409, code: 'UNALLOCATED_ALREADY_RESOLVED' }
        );
      }

      // Prompt 9.7 #1: Keep gateway excess refunds strictly separate from manual resolution!
      if ((payment.unallocatedGatewayPending || 0) > 0) {
        throw new AppError(
          `Cannot resolve excess manually while a Razorpay excess refund (${formatINR(payment.unallocatedGatewayPending)}) is pending confirmation.`,
          { statusCode: 409, code: 'EXCESS_GATEWAY_REFUND_PENDING' }
        );
      }
      const remainingExcess = Math.max(
        0,
        (payment.unallocatedAmount || 0) - (payment.unallocatedGatewayRefunded || 0)
      );
      if (remainingExcess <= 0) {
        throw new AppError(
          'All unallocated excess on this payment has already been refunded via Razorpay.',
          { statusCode: 409, code: 'EXCESS_ALREADY_GATEWAY_REFUNDED' }
        );
      }

      if (data.action === 'refund') {
        updatedPayment = await Payment.findOneAndUpdate(
          { _id: payment._id, unallocatedStatus: 'pending_review' },
          {
            $set: {
              unallocatedStatus: 'refunded',
              unallocatedManualRefunded: remainingExcess,
              unallocatedRefundRef: data.refundRef.trim(),
              unallocatedResolutionNote: data.note.trim(),
              unallocatedResolvedBy: actorId,
              unallocatedResolvedAt: getNow(),
            },
          },
          { returnDocument: 'after', session }
        ).lean();
        if (!updatedPayment) {
          throw new AppError('Unallocated excess already resolved.', {
            statusCode: 409,
            code: 'UNALLOCATED_ALREADY_RESOLVED',
          });
        }

        await recordActivity({
          actorId,
          action: 'payment.unallocated_refund',
          entity: 'payments',
          entityId: payment._id,
          before: { unallocatedStatus: 'pending_review' },
          after: {
            unallocatedStatus: 'refunded',
            refundRef: data.refundRef.trim(),
            amount: remainingExcess,
          },
          session,
        });
      } else {
        // action === 'apply'
        const inv = await Invoice.findById(data.invoiceId).session(session).lean();
        if (!inv || String(inv.studentId) !== String(payment.studentId)) {
          throw new AppError('Target invoice not found for this student.', {
            statusCode: 404,
            code: 'NOT_FOUND',
          });
        }
        if (inv.status === 'cancelled') {
          throw new AppError('Cannot apply excess money to a cancelled invoice.', {
            statusCode: 400,
            code: 'INVOICE_CANCELLED',
          });
        }

        const state = computeInvoiceState(inv, todayIST);
        const excess = remainingExcess;
        if (excess > state.totalDue) {
          throw new AppError(
            `Unallocated excess (${formatINR(excess)}) exceeds this invoice's due balance (${formatINR(state.totalDue)}). Choose an invoice with at least ${formatINR(excess)} due, or mark refunded.`,
            { statusCode: 400, code: 'EXCESS_EXCEEDS_INVOICE_DUE' }
          );
        }

        const payFine = Math.min(excess, state.fineDue);
        const payPrincipal = excess - payFine;
        const clearsPrincipal = state.principalDue - payPrincipal === 0;
        const newFineDue = state.fineDue - payFine;

        const setInv = {
          paidAmount: (inv.paidAmount || 0) + payPrincipal,
          finePaid: (inv.finePaid || 0) + payFine,
          fine: state.accruedFine,
          status: clearsPrincipal && newFineDue === 0 ? 'paid' : 'partial',
        };
        if (clearsPrincipal && !inv.principalClearedDate) {
          setInv.principalClearedDate = todayIST;
        }
        await Invoice.updateOne({ _id: inv._id }, { $set: setInv }, { session });

        // Append allocation onto the EXISTING payment — NO new Payment, NO second receipt!
        updatedPayment = await Payment.findOneAndUpdate(
          { _id: payment._id, unallocatedStatus: 'pending_review' },
          {
            $push: {
              allocations: { invoiceId: inv._id, amount: payPrincipal, fine: payFine },
            },
            $set: {
              unallocatedStatus: 'applied',
              unallocatedAppliedInvoiceId: inv._id,
              unallocatedAppliedAmount: excess,
              unallocatedResolutionNote: data.note.trim(),
              unallocatedResolvedBy: actorId,
              unallocatedResolvedAt: getNow(),
            },
          },
          { returnDocument: 'after', session }
        ).lean();
        if (!updatedPayment) {
          throw new AppError('Unallocated excess already resolved.', {
            statusCode: 409,
            code: 'UNALLOCATED_ALREADY_RESOLVED',
          });
        }

        await recordActivity({
          actorId,
          action: 'payment.unallocated_apply',
          entity: 'payments',
          entityId: payment._id,
          before: { unallocatedStatus: 'pending_review' },
          after: {
            unallocatedStatus: 'applied',
            invoiceId: String(inv._id),
            appliedAmount: excess,
          },
          session,
        });
      }
    });
  } finally {
    await session.endSession();
  }

  return serializeSimplePayment(updatedPayment);
}

export async function generateReceiptPdfForPayment({ actor, paymentId }) {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment) {
    throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  await assertStudentFeeAccess(actor, payment.studentId);

  if (payment.kind !== 'payment' || payment.status !== 'success') {
    throw new AppError('PDF receipt is only available for successful payments.', {
      statusCode: 400,
      code: 'RECEIPT_UNAVAILABLE',
    });
  }

  const [student, reversal, refunds] = await Promise.all([
    User.findById(payment.studentId).select('name username studentProfile.admissionNo').lean(),
    Payment.findOne({ kind: 'reversal', reversesPaymentId: payment._id })
      .select('paidDate note')
      .lean(),
    Refund.find({ paymentId: payment._id, status: { $in: ['pending', 'processed'] } })
      .sort({ createdAt: 1 })
      .lean(),
  ]);

  const invIds = [
    ...(payment.allocations || []).map((a) => a.invoiceId),
    ...(payment.unallocatedAppliedInvoiceId ? [payment.unallocatedAppliedInvoiceId] : []),
  ];
  const invoices = invIds.length
    ? await Invoice.find({ _id: { $in: invIds } })
        .select('instalmentNo label enrollmentId')
        .lean()
    : [];
  const enrIds = [...new Set(invoices.map((i) => String(i.enrollmentId)))];
  const enrollments = enrIds.length
    ? await Enrollment.find({ _id: { $in: enrIds } }).select('batchId').lean()
    : [];
  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
  const batches = batchIds.length
    ? await Batch.find({ _id: { $in: batchIds } }).select('name').lean()
    : [];

  const batchMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const enrMap = new Map(enrollments.map((e) => [String(e._id), String(e.batchId)]));
  const invMap = new Map(invoices.map((i) => [String(i._id), i]));

  const allocations = (payment.allocations || []).map((a) => {
    const inv = invMap.get(String(a.invoiceId));
    const batchName = inv ? batchMap.get(enrMap.get(String(inv.enrollmentId))) || '' : '';
    return {
      instalmentNo: inv?.instalmentNo,
      label: inv?.label || 'Instalment',
      batchName,
      amount: a.amount || 0,
      fine: a.fine || 0,
    };
  });

  const appliedInv = payment.unallocatedAppliedInvoiceId
    ? invMap.get(String(payment.unallocatedAppliedInvoiceId))
    : null;

  const institute = await getInstituteSettings();
  const pdfBuffer = await buildReceiptPdfBuffer({
    payment,
    student,
    allocations,
    appliedInvoiceLabel: appliedInv
      ? `#${appliedInv.instalmentNo} ${appliedInv.label || ''}`.trim()
      : '',
    reversed: Boolean(reversal),
    reversalReason: reversal?.note || '',
    reversalDate: reversal?.paidDate || '',
    refunds,
    institute,
  });

  return {
    buffer: pdfBuffer,
    filename: `${payment.receiptNo || 'receipt'}.pdf`,
  };
}

function serializeSimplePayment(p) {
  if (!p) return null;
  return {
    id: String(p._id),
    studentId: String(p.studentId),
    orderId: p.orderId || null,
    paymentId: p.paymentId || null,
    receiptNo: p.receiptNo || null,
    amount: p.amount,
    method: p.method,
    status: p.status,
    paidDate: p.paidDate,
    unallocatedAmount: p.unallocatedAmount || 0,
    unallocatedStatus: p.unallocatedStatus || 'none',
    unallocatedRefundRef: p.unallocatedRefundRef || '',
    unallocatedResolutionNote: p.unallocatedResolutionNote || '',
    unallocatedAppliedInvoiceId: p.unallocatedAppliedInvoiceId
      ? String(p.unallocatedAppliedInvoiceId)
      : null,
    failureReason: p.failureReason || '',
    allocations: (p.allocations || []).map((a) => ({
      invoiceId: String(a.invoiceId),
      amount: a.amount || 0,
      fine: a.fine || 0,
    })),
  };
}
