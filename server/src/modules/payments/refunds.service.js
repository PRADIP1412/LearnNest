import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Invoice } from '../../models/Invoice.js';
import { Payment } from '../../models/Payment.js';
import { Refund } from '../../models/Refund.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getNow, getTodayIST } from '../../utils/clock.js';
import { toISTDateString } from '../../utils/date.js';
import { formatINR } from '../../utils/money.js';
import { recordActivity } from '../../services/activityLog.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';
import {
  computeInvoiceState,
  lockStudentForFee,
  notifyStudentAndParentsForFee,
} from '../../services/fee.service.js';
import {
  assertRazorpayTestMode,
  getRazorpayClient,
} from '../../services/razorpay.service.js';

export const TIMED_OUT_MARK_FAILED_WAIT_MS = 15 * 60 * 1000; // 15 minutes

function buildRefundRequestHash({ paymentId, amount, scope, reason }) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        paymentId: String(paymentId),
        amount: Number(amount),
        scope,
        reason: String(reason || '').trim(),
      })
    )
    .digest('hex');
}

function resolveProcessedDate(rzpRefund) {
  if (rzpRefund?.created_at && Number.isFinite(Number(rzpRefund.created_at))) {
    const dt = new Date(Number(rzpRefund.created_at) * 1000);
    // Razorpay created_at is initiation time; for processedAt use now when settling unless valid date
    if (!Number.isNaN(dt.getTime())) {
      return { processedAt: getNow(), processedDate: toISTDateString(getNow()) };
    }
  }
  const now = getNow();
  return { processedAt: now, processedDate: toISTDateString(now) };
}

/**
 * Single source of truth for refundable balances.
 * Strictly separates manual excess refunds (`unallocatedStatus === 'refunded'`)
 * from gateway excess refunds (`unallocatedGatewayRefunded` / `unallocatedGatewayPending`)
 * so the same excess money is NEVER subtracted twice (Requirement #1 & #2).
 */
export function computePaymentRefundSummary(payment, existingRefunds = []) {
  const unallocatedAmount = Number(payment.unallocatedAmount || 0);
  const unallocatedGatewayRefunded = Number(payment.unallocatedGatewayRefunded || 0);
  const unallocatedGatewayPending = Number(payment.unallocatedGatewayPending || 0);
  const allocatedGatewayRefunded = Number(payment.allocatedGatewayRefunded || 0);
  const allocatedGatewayPending = Number(payment.allocatedGatewayPending || 0);

  // Strictly separate manual vs gateway excess refunds so the same money is NEVER subtracted twice.
  const manualExcessRefunded =
    Number(payment.unallocatedManualRefunded || 0) ||
    (payment.unallocatedStatus === 'refunded'
      ? Math.max(0, unallocatedAmount - unallocatedGatewayRefunded)
      : 0);
  const excessApplied =
    Number(payment.unallocatedAppliedAmount || 0) ||
    (payment.unallocatedStatus === 'applied'
      ? Math.max(0, unallocatedAmount - unallocatedGatewayRefunded)
      : 0);

  const dashboardRefunds = (existingRefunds || []).filter(
    (r) => r.origin === 'dashboard' && r.status !== 'failed'
  );
  const dashboardExternalAmount = dashboardRefunds.reduce(
    (sum, r) => sum + Number(r.amount || 0),
    0
  );

  const remainingExcess = Math.max(
    0,
    unallocatedAmount -
      manualExcessRefunded -
      excessApplied -
      unallocatedGatewayRefunded -
      unallocatedGatewayPending
  );

  const allocatedBase = (payment.allocations || []).reduce(
    (sum, a) => sum + Number(a.amount || 0) + Number(a.fine || 0),
    0
  );
  const remainingAllocated = Math.max(
    0,
    allocatedBase - allocatedGatewayRefunded - allocatedGatewayPending
  );

  const totalGatewayRefunded = unallocatedGatewayRefunded + allocatedGatewayRefunded;
  const totalGatewayPending = unallocatedGatewayPending + allocatedGatewayPending;

  const safeOverallCap = Math.max(
    0,
    Number(payment.amount || 0) -
      manualExcessRefunded -
      totalGatewayRefunded -
      totalGatewayPending -
      dashboardExternalAmount
  );

  return {
    paymentAmount: Number(payment.amount || 0),
    unallocatedAmount,
    unallocatedStatus: payment.unallocatedStatus || 'none',
    manualExcessRefunded,
    excessApplied,
    unallocatedGatewayRefunded,
    unallocatedGatewayPending,
    remainingExcess: Math.min(remainingExcess, safeOverallCap),
    rawRemainingExcess: remainingExcess,
    allocatedBase,
    allocatedGatewayRefunded,
    allocatedGatewayPending,
    remainingAllocated: Math.min(remainingAllocated, safeOverallCap),
    rawRemainingAllocated: remainingAllocated,
    dashboardExternalAmount,
    refundedAmount: totalGatewayRefunded,
    refundPendingAmount: totalGatewayPending,
    safeOverallCap,
  };
}

/**
 * Calculates invoice adjustments strictly from CURRENT live invoice data.
 * Walks `payment.allocations` in reverse order, subtracting prior processed
 * allocated refunds per invoice so the same slice is never undone twice.
 */
function buildLiveAllocatedAdjustments({
  payment,
  amount,
  priorProcessedAllocatedRefunds = [],
  invoicesById,
  todayIST,
}) {
  const alreadyRefundedByInv = new Map();
  for (const r of priorProcessedAllocatedRefunds) {
    for (const adj of r.invoiceAdjustments || []) {
      const key = String(adj.invoiceId);
      const prev = alreadyRefundedByInv.get(key) || { principal: 0, fine: 0 };
      prev.principal += Number(adj.principalAmount || 0);
      prev.fine += Number(adj.fineAmount || 0);
      alreadyRefundedByInv.set(key, prev);
    }
  }

  let remaining = Number(amount);
  const adjustments = [];
  const reversedAllocs = [...(payment.allocations || [])].reverse();

  for (const alloc of reversedAllocs) {
    if (remaining <= 0) break;
    const invId = String(alloc.invoiceId);
    const inv = invoicesById.get(invId);
    if (!inv) continue;

    const prior = alreadyRefundedByInv.get(invId) || { principal: 0, fine: 0 };
    const availPrincipal = Math.max(0, Number(alloc.amount || 0) - prior.principal);
    const availFine = Math.max(0, Number(alloc.fine || 0) - prior.fine);
    if (availPrincipal + availFine <= 0) continue;

    // Reduce principal first (reopening due clearly), then fine paid.
    const principalTake = Math.min(remaining, availPrincipal, Number(inv.paidAmount || 0));
    remaining -= principalTake;
    const fineTake = Math.min(remaining, availFine, Number(inv.finePaid || 0));
    remaining -= fineTake;

    if (principalTake + fineTake <= 0) continue;

    const newPaidAmount = Math.max(0, Number(inv.paidAmount || 0) - principalTake);
    const newFinePaid = Math.max(0, Number(inv.finePaid || 0) - fineTake);

    let setFields;
    let statusAfter;
    let accruedFineAfter = 0;
    let fineDueAfter = 0;
    let principalDueAfter = 0;
    let fineInvariantViolation = false;

    if (inv.closedAtPaidAmount) {
      // Closed future invoice MUST NOT reopen the future fee (same rule as Prompt 3.1 #1).
      if (newPaidAmount === 0) {
        statusAfter = 'cancelled';
        setFields = {
          paidAmount: 0,
          finePaid: 0,
          fine: 0,
          status: 'cancelled',
          principalClearedDate: null,
        };
      } else {
        statusAfter = 'paid';
        setFields = {
          paidAmount: newPaidAmount,
          finePaid: newFinePaid,
          discount: inv.amount - newPaidAmount,
          status: 'paid',
          fine: 0,
        };
      }
    } else {
      const netPrincipal = Math.max(0, inv.amount - (inv.discount || 0));
      const nextClearedDate = newPaidAmount < netPrincipal ? null : inv.principalClearedDate;
      const candidate = {
        ...inv,
        paidAmount: newPaidAmount,
        finePaid: newFinePaid,
        principalClearedDate: nextClearedDate,
      };
      const afterState = computeInvoiceState(candidate, todayIST);
      accruedFineAfter = afterState.accruedFine;
      fineDueAfter = afterState.fineDue;
      principalDueAfter = afterState.principalDue;
      fineInvariantViolation = Boolean(afterState.fineInvariantViolation);

      statusAfter =
        afterState.totalDue === 0
          ? 'paid'
          : newPaidAmount > 0 || newFinePaid > 0
            ? 'partial'
            : 'pending';

      setFields = {
        paidAmount: newPaidAmount,
        finePaid: newFinePaid,
        fine: afterState.accruedFine,
        principalClearedDate: nextClearedDate,
        status: statusAfter,
      };
    }

    // Track consumed slice inside loop in case the same invoice appears twice in payment.allocations
    prior.principal += principalTake;
    prior.fine += fineTake;
    alreadyRefundedByInv.set(invId, prior);

    adjustments.push({
      invoiceId: inv._id,
      instalmentNo: inv.instalmentNo ?? null,
      label: inv.label || `Instalment #${inv.instalmentNo || ''}`,
      principalAmount: principalTake,
      fineAmount: fineTake,
      closedAtPaidAmount: Boolean(inv.closedAtPaidAmount),
      statusBefore: inv.status,
      statusAfter,
      becomesDue: !inv.closedAtPaidAmount && statusAfter !== 'paid',
      principalDueAfter,
      fineDueAfter,
      accruedFineAfter,
      fineInvariantViolation,
      setFields,
    });
  }

  return { adjustments, unappliedRemainder: remaining };
}

async function notifyAdminsRefundAlert({ type, title, body, paymentId }) {
  const admins = await User.find({ role: 'admin', status: 'active' })
    .select('_id email name notificationPrefs')
    .lean();
  for (const admin of admins) {
    try {
      await notifyUserWithPrefs({
        user: admin,
        type,
        title,
        body,
        link: '/admin/fees',
        dedupeKey: `${type}:${paymentId}:${Date.now()}:${admin._id}`,
        emailCategory: 'fees',
      });
    } catch {
      // Never break refund recording on notification error
    }
  }
}

export async function previewRazorpayRefund({ paymentId, data }) {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment) {
    throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  assertEligibleOnlinePayment(payment);

  const [existingReversal, existingRefunds] = await Promise.all([
    Payment.exists({ kind: 'reversal', reversesPaymentId: payment._id }),
    Refund.find({ paymentId: payment._id }).lean(),
  ]);
  if (existingReversal) {
    throw new AppError(
      'Cannot refund a payment that already has a bookkeeping reversal.',
      { statusCode: 409, code: 'REVERSAL_EXISTS' }
    );
  }

  const summary = computePaymentRefundSummary(payment, existingRefunds);
  const maxForScope =
    data.scope === 'unallocated_only'
      ? summary.remainingExcess
      : summary.remainingAllocated;

  if (data.amount > maxForScope) {
    throw new AppError(
      data.scope === 'unallocated_only'
        ? `Refund exceeds remaining excess (${formatINR(maxForScope)}).`
        : `Refund exceeds remaining allocated amount (${formatINR(maxForScope)}).`,
      { statusCode: 400, code: 'REFUND_EXCEEDS_CAP', fields: { maxForScope, summary } }
    );
  }

  let affectedInvoices = [];
  if (data.scope === 'allocated') {
    const todayIST = getTodayIST();
    const invIds = [...new Set((payment.allocations || []).map((a) => String(a.invoiceId)))];
    const invoices = invIds.length
      ? await Invoice.find({ _id: { $in: invIds } }).lean()
      : [];
    const invoicesById = new Map(invoices.map((i) => [String(i._id), i]));
    const priorProcessed = existingRefunds.filter(
      (r) => r.origin === 'app' && r.scope === 'allocated' && r.status === 'processed'
    );
    const { adjustments } = buildLiveAllocatedAdjustments({
      payment,
      amount: data.amount,
      priorProcessedAllocatedRefunds: priorProcessed,
      invoicesById,
      todayIST,
    });
    affectedInvoices = adjustments.map((a) => ({
      invoiceId: String(a.invoiceId),
      instalmentNo: a.instalmentNo,
      label: a.label,
      principalRestored: a.principalAmount,
      fineRestored: a.fineAmount,
      closedAtPaidAmount: a.closedAtPaidAmount,
      statusBefore: a.statusBefore,
      statusAfter: a.statusAfter,
      becomesDue: a.becomesDue,
      principalDueAfter: a.principalDueAfter,
      fineDueAfter: a.fineDueAfter,
      accruedFineAfter: a.accruedFineAfter,
      fineInvariantViolation: a.fineInvariantViolation,
    }));
  }

  return {
    paymentId: String(payment._id),
    receiptNo: payment.receiptNo || null,
    scope: data.scope,
    amount: data.amount,
    summary,
    affectedInvoices,
  };
}

function assertEligibleOnlinePayment(payment) {
  if (payment.kind !== 'payment') {
    throw new AppError('Only a payment can be refunded.', {
      statusCode: 400,
      code: 'NOT_A_PAYMENT',
    });
  }
  if (payment.method !== 'razorpay') {
    throw new AppError('Gateway refunds are only supported for online Razorpay payments.', {
      statusCode: 400,
      code: 'NOT_ONLINE_PAYMENT',
    });
  }
  if (payment.status !== 'success' || !payment.paymentId) {
    throw new AppError('Only captured successful Razorpay payments can be refunded.', {
      statusCode: 400,
      code: 'PAYMENT_NOT_CAPTURED',
    });
  }
}

export async function initiateRazorpayRefund({
  actorId,
  paymentId,
  data,
  headerIdempotencyKey,
}) {
  assertRazorpayTestMode();
  const idempotencyKey = (headerIdempotencyKey || data.idempotencyKey || '').trim();
  if (!idempotencyKey || idempotencyKey.length < 8) {
    throw new AppError('An Idempotency-Key (at least 8 characters) is required for refunds.', {
      statusCode: 400,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }

  const requestHash = buildRefundRequestHash({
    paymentId,
    amount: data.amount,
    scope: data.scope,
    reason: data.reason,
  });

  // Pre-check idempotency key before starting lock transaction.
  const existingPre = await Refund.findOne({ idempotencyKey })
    .select('+requestHash')
    .lean();
  if (existingPre) {
    if (existingPre.requestHash !== requestHash) {
      throw new AppError(
        'This idempotency key was already used for a different refund request.',
        { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
      );
    }
    return {
      refund: serializeRefund(existingPre),
      duplicate: true,
      uncertain: Boolean(existingPre.uncertainTimeout && existingPre.status === 'pending'),
    };
  }

  // Step 1: Reserve pending refund atomically under student feeLockSeq BEFORE calling Razorpay.
  let reservedRefund = null;
  let paymentSnapshot = null;
  let duplicateDoc = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const pre = await Payment.findById(paymentId).session(session).lean();
      if (!pre) {
        throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      assertEligibleOnlinePayment(pre);

      await lockStudentForFee(pre.studentId, session);

      const lockedIdem = await Refund.findOne({ idempotencyKey })
        .select('+requestHash')
        .session(session)
        .lean();
      if (lockedIdem) {
        if (lockedIdem.requestHash !== requestHash) {
          throw new AppError(
            'This idempotency key was already used for a different refund request.',
            { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
          );
        }
        duplicateDoc = lockedIdem;
        return;
      }

      const payment = await Payment.findById(paymentId).session(session).lean();
      const [existingReversal, existingRefunds] = await Promise.all([
        Payment.exists({ kind: 'reversal', reversesPaymentId: payment._id }).session(session),
        Refund.find({ paymentId: payment._id }).session(session).lean(),
      ]);
      if (existingReversal) {
        throw new AppError(
          'Cannot refund a payment that already has a bookkeeping reversal.',
          { statusCode: 409, code: 'REVERSAL_EXISTS' }
        );
      }

      const summary = computePaymentRefundSummary(payment, existingRefunds);
      const maxForScope =
        data.scope === 'unallocated_only'
          ? summary.remainingExcess
          : summary.remainingAllocated;

      if (data.amount > maxForScope) {
        throw new AppError(
          data.scope === 'unallocated_only'
            ? `Refund amount (${formatINR(data.amount)}) exceeds remaining excess (${formatINR(maxForScope)}).`
            : `Refund amount (${formatINR(data.amount)}) exceeds remaining allocated amount (${formatINR(maxForScope)}).`,
          {
            statusCode: 409,
            code: 'REFUND_EXCEEDS_CAP',
            fields: { maxForScope, summary },
          }
        );
      }

      const newId = new mongoose.Types.ObjectId();
      const receiptTag = `ln_ref_${String(newId)}`.slice(0, 40);
      const now = getNow();

      const incFields =
        data.scope === 'unallocated_only'
          ? { unallocatedGatewayPending: data.amount, refundPendingAmount: data.amount }
          : { allocatedGatewayPending: data.amount, refundPendingAmount: data.amount };

      await Payment.updateOne({ _id: payment._id }, { $inc: incFields }, { session });

      const [created] = await Refund.create(
        [
          {
            _id: newId,
            paymentId: payment._id,
            studentId: payment.studentId,
            origin: 'app',
            razorpayPaymentId: payment.paymentId,
            receiptTag,
            amount: data.amount,
            scope: data.scope,
            status: 'pending',
            reason: data.reason.trim(),
            idempotencyKey,
            requestHash,
            requestedBy: actorId,
            requestedAt: now,
          },
        ],
        { session }
      );

      reservedRefund = created.toObject();
      paymentSnapshot = payment;

      await recordActivity({
        actorId,
        action: 'refund.initiate',
        entity: 'refunds',
        entityId: created._id,
        after: {
          paymentId: String(payment._id),
          receiptNo: payment.receiptNo || null,
          amount: data.amount,
          scope: data.scope,
          status: 'pending',
        },
        session,
      });
    });
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.idempotencyKey) {
      const winner = await Refund.findOne({ idempotencyKey }).select('+requestHash').lean();
      if (winner) {
        if (winner.requestHash !== requestHash) {
          throw new AppError(
            'This idempotency key was already used for a different refund request.',
            { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
          );
        }
        return {
          refund: serializeRefund(winner),
          duplicate: true,
          uncertain: Boolean(winner.uncertainTimeout && winner.status === 'pending'),
        };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }

  if (duplicateDoc) {
    return {
      refund: serializeRefund(duplicateDoc),
      duplicate: true,
      uncertain: Boolean(duplicateDoc.uncertainTimeout && duplicateDoc.status === 'pending'),
    };
  }

  // Step 2: Single Razorpay API call — NEVER blindly retry on timeout/5xx!
  const rzp = getRazorpayClient();
  let rzpRefund;
  try {
    rzpRefund = await rzp.payments.refund(paymentSnapshot.paymentId, {
      amount: reservedRefund.amount,
      speed: 'normal',
      receipt: reservedRefund.receiptTag,
      notes: {
        localRefundId: String(reservedRefund._id),
        paymentId: String(paymentSnapshot._id),
        receiptNo: paymentSnapshot.receiptNo || '',
        scope: reservedRefund.scope,
      },
    });
  } catch (err) {
    const httpStatus = Number(err?.statusCode || err?.error?.status_code || 0);
    const errDesc =
      err?.error?.description || err?.description || err?.message || 'Razorpay refund request failed';

    // Clear 4xx rejection from Razorpay (definitely NOT accepted): release pending reservation.
    if (httpStatus >= 400 && httpStatus < 500) {
      await settleRefundStatus({
        refundId: reservedRefund._id,
        incomingStatus: 'failed',
        failureReason: String(errDesc).slice(0, 300),
        source: 'initiate_rejected',
        actorId,
      });
      throw new AppError(`Refund rejected by Razorpay: ${errDesc}`, {
        statusCode: httpStatus === 404 ? 404 : 400,
        code: 'RAZORPAY_REFUND_REJECTED',
      });
    }

    // Timeout / network error / 5xx: Razorpay may have accepted the refund!
    // Keep status='pending' & keep reservation intact; NEVER retry!
    const updated = await Refund.findByIdAndUpdate(
      reservedRefund._id,
      {
        $set: {
          uncertainTimeout: true,
          failureReason: `Awaiting confirmation: ${String(errDesc).slice(0, 220)}`,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    await recordActivity({
      actorId,
      action: 'refund.timeout_uncertain',
      entity: 'refunds',
      entityId: reservedRefund._id,
      after: { paymentId: String(paymentSnapshot._id), status: 'pending' },
    });

    return {
      refund: serializeRefund(updated || reservedRefund),
      duplicate: false,
      uncertain: true,
      message:
        'Razorpay request timed out or returned a server error. Do NOT retry blindly — use "Check status" to confirm whether Razorpay accepted this refund.',
    };
  }

  // Step 3: Save razorpayRefundId and apply status if already processed/failed.
  if (rzpRefund?.id) {
    await Refund.updateOne(
      { _id: reservedRefund._id, razorpayRefundId: { $exists: false } },
      { $set: { razorpayRefundId: rzpRefund.id } }
    );
  }

  const mappedStatus =
    rzpRefund?.status === 'processed'
      ? 'processed'
      : rzpRefund?.status === 'failed'
        ? 'failed'
        : 'pending';

  if (mappedStatus === 'pending') {
    const fresh = await Refund.findById(reservedRefund._id).lean();
    return {
      refund: serializeRefund(fresh),
      duplicate: false,
      uncertain: false,
    };
  }

  const settled = await settleRefundStatus({
    refundId: reservedRefund._id,
    rzpRefund,
    incomingStatus: mappedStatus,
    failureReason: rzpRefund?.error_description || '',
    source: 'initiate_sync',
    actorId,
  });

  return {
    refund: serializeRefund(settled.refund),
    duplicate: false,
    uncertain: false,
  };
}

/**
 * Canonical idempotent status transition settler used by:
 *  - initiate synchronous response
 *  - Razorpay webhooks (`refund.created`, `refund.processed`, `refund.failed`)
 *  - admin manual `"Check status"`
 *
 * Guarantees (Requirement #3 & #4):
 *  - Confirmed `processed` is applied ONCE even if the refund was previously marked `failed`.
 *  - Invoice changes are computed from CURRENT live invoice data when transitioning to `processed`.
 *  - `failed` never overwrites `processed`.
 *  - Duplicate webhook event IDs are safely ignored.
 */
export async function settleRefundStatus({
  refundId,
  rzpRefund = null,
  incomingStatus,
  failureReason = '',
  source = 'webhook',
  eventId = null,
  actorId = null,
}) {
  const session = await mongoose.startSession();
  let finalRefund = null;
  let becameProcessed = false;
  let recoveredFromFailed = false;
  let needsReconcileAlert = false;
  let receiptNo = '';

  try {
    await session.withTransaction(async () => {
      const pre = await Refund.findById(refundId).session(session).lean();
      if (!pre) {
        throw new AppError('Refund not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }

      await lockStudentForFee(pre.studentId, session);

      const refund = await Refund.findById(refundId).session(session).lean();
      if (eventId && (refund.webhookEventIds || []).includes(eventId)) {
        finalRefund = refund;
        return;
      }

      const eventPush = eventId ? { $addToSet: { webhookEventIds: eventId } } : {};
      const rzpIdSet =
        rzpRefund?.id && !refund.razorpayRefundId ? { razorpayRefundId: rzpRefund.id } : {};

      // Already processed: terminal winner — ignore created/pending/failed duplicates!
      if (refund.status === 'processed') {
        if (eventId || Object.keys(rzpIdSet).length) {
          finalRefund = await Refund.findByIdAndUpdate(
            refund._id,
            { ...(Object.keys(rzpIdSet).length ? { $set: rzpIdSet } : {}), ...eventPush },
            { returnDocument: 'after', session }
          ).lean();
        } else {
          finalRefund = refund;
        }
        return;
      }

      // Incoming pending/created when pending or failed: just attach ID & event.
      if (incomingStatus === 'pending' || incomingStatus === 'created') {
        finalRefund = await Refund.findByIdAndUpdate(
          refund._id,
          { ...(Object.keys(rzpIdSet).length ? { $set: rzpIdSet } : {}), ...eventPush },
          { returnDocument: 'after', session }
        ).lean();
        return;
      }

      const payment = await Payment.findById(refund.paymentId).session(session).lean();
      receiptNo = payment?.receiptNo || '';

      // Incoming FAILED from pending: release pending reservation cleanly (invoices untouched).
      if (incomingStatus === 'failed') {
        if (refund.status === 'failed') {
          finalRefund = await Refund.findByIdAndUpdate(
            refund._id,
            { ...(Object.keys(rzpIdSet).length ? { $set: rzpIdSet } : {}), ...eventPush },
            { returnDocument: 'after', session }
          ).lean();
          return;
        }

        const releaseFields =
          refund.scope === 'unallocated_only'
            ? {
                unallocatedGatewayPending: -refund.amount,
                refundPendingAmount: -refund.amount,
              }
            : {
                allocatedGatewayPending: -refund.amount,
                refundPendingAmount: -refund.amount,
              };

        await Payment.updateOne({ _id: payment._id }, { $inc: releaseFields }, { session });

        finalRefund = await Refund.findByIdAndUpdate(
          refund._id,
          {
            $set: {
              ...rzpIdSet,
              status: 'failed',
              uncertainTimeout: false,
              failureReason: String(failureReason || 'Refund failed at Razorpay').slice(0, 300),
            },
            ...eventPush,
          },
          { returnDocument: 'after', session }
        ).lean();

        await recordActivity({
          actorId: actorId || refund.requestedBy || refund.studentId,
          action: 'refund.failed',
          entity: 'refunds',
          entityId: refund._id,
          after: {
            paymentId: String(refund.paymentId),
            amount: refund.amount,
            source,
            reason: failureReason,
          },
          session,
        });
        return;
      }

      // Incoming PROCESSED — from `pending` OR recovered from `failed` (Requirement #4)!
      if (incomingStatus === 'processed') {
        const wasFailed = refund.status === 'failed';
        recoveredFromFailed = wasFailed;
        const { processedAt, processedDate } = resolveProcessedDate(rzpRefund);
        const todayIST = getTodayIST();

        // Update Payment counters strictly without mutating manual `unallocatedStatus`.
        const paymentInc = {};
        if (refund.scope === 'unallocated_only') {
          paymentInc.unallocatedGatewayRefunded = refund.amount;
          paymentInc.refundedAmount = refund.amount;
          if (!wasFailed) {
            paymentInc.unallocatedGatewayPending = -refund.amount;
            paymentInc.refundPendingAmount = -refund.amount;
          }
        } else {
          paymentInc.allocatedGatewayRefunded = refund.amount;
          paymentInc.refundedAmount = refund.amount;
          if (!wasFailed) {
            paymentInc.allocatedGatewayPending = -refund.amount;
            paymentInc.refundPendingAmount = -refund.amount;
          }
        }

        // Check overflow guard (e.g., if a previously-failed refund recovers after another refund took the gap).
        let needsManualReconcile = false;
        const reconcileNotes = [];
        const newRefundedTotal = Number(payment.refundedAmount || 0) + refund.amount;
        const manualExcessRefunded =
          Number(payment.unallocatedManualRefunded || 0) ||
          (payment.unallocatedStatus === 'refunded'
            ? Math.max(0, Number(payment.unallocatedAmount || 0) - Number(payment.unallocatedGatewayRefunded || 0))
            : 0);
        if (newRefundedTotal + manualExcessRefunded > Number(payment.amount || 0)) {
          needsManualReconcile = true;
          reconcileNotes.push(
            `Recovered processed refund pushed total refunded (${formatINR(newRefundedTotal + manualExcessRefunded)}) above captured amount (${formatINR(payment.amount)}).`
          );
        }

        await Payment.updateOne({ _id: payment._id }, { $inc: paymentInc }, { session });

        // Compute live invoice adjustments right now (Requirement #3).
        let savedAdjustments = [];
        if (refund.scope === 'allocated') {
          const invIds = [...new Set((payment.allocations || []).map((a) => String(a.invoiceId)))];
          const [invoices, priorProcessed] = await Promise.all([
            invIds.length
              ? Invoice.find({ _id: { $in: invIds } }).session(session).lean()
              : [],
            Refund.find({
              _id: { $ne: refund._id },
              paymentId: payment._id,
              origin: 'app',
              scope: 'allocated',
              status: 'processed',
            })
              .session(session)
              .lean(),
          ]);
          const invoicesById = new Map(invoices.map((i) => [String(i._id), i]));
          const { adjustments, unappliedRemainder } = buildLiveAllocatedAdjustments({
            payment,
            amount: refund.amount,
            priorProcessedAllocatedRefunds: priorProcessed,
            invoicesById,
            todayIST,
          });

          if (unappliedRemainder > 0) {
            needsManualReconcile = true;
            reconcileNotes.push(
              `${formatINR(unappliedRemainder)} could not be matched to remaining invoice paid amounts.`
            );
          }

          for (const adj of adjustments) {
            if (adj.fineInvariantViolation) {
              // Real money already left Razorpay — do NOT abort; flag for manual reconciliation!
              needsManualReconcile = true;
              reconcileNotes.push(
                `Fine invariant conflict on instalment #${adj.instalmentNo} (waived + paid fine would exceed accrued fine).`
              );
              continue;
            }
            await Invoice.updateOne({ _id: adj.invoiceId }, { $set: adj.setFields }, { session });
          }

          savedAdjustments = adjustments.map((a) => ({
            invoiceId: a.invoiceId,
            instalmentNo: a.instalmentNo,
            principalAmount: a.principalAmount,
            fineAmount: a.fineAmount,
            closedAtPaidAmount: a.closedAtPaidAmount,
            statusAfter: a.statusAfter,
            accruedFineAfter: a.accruedFineAfter,
          }));
        }

        finalRefund = await Refund.findByIdAndUpdate(
          refund._id,
          {
            $set: {
              ...rzpIdSet,
              status: 'processed',
              uncertainTimeout: false,
              recoveredFromFailed: wasFailed,
              processedAt,
              processedDate,
              failureReason: '',
              invoiceAdjustments: savedAdjustments,
              needsManualReconcile,
              reconcileNote: reconcileNotes.join(' '),
            },
            ...eventPush,
          },
          { returnDocument: 'after', session }
        ).lean();

        becameProcessed = true;
        needsReconcileAlert = needsManualReconcile || wasFailed;

        await recordActivity({
          actorId: actorId || refund.requestedBy || refund.studentId,
          action: wasFailed ? 'refund.processed_after_failed' : 'refund.processed',
          entity: 'refunds',
          entityId: refund._id,
          after: {
            paymentId: String(refund.paymentId),
            razorpayRefundId: finalRefund.razorpayRefundId || null,
            amount: refund.amount,
            scope: refund.scope,
            source,
            needsManualReconcile,
            recoveredFromFailed: wasFailed,
          },
          session,
        });
      }
    });
  } finally {
    await session.endSession();
  }

  if (becameProcessed && finalRefund) {
    await notifyStudentAndParentsForFee({
      studentId: finalRefund.studentId,
      type: 'fee_refund_processed',
      title: `Refund processed${receiptNo ? ` (${receiptNo})` : ''}`,
      body: `A refund of ${formatINR(finalRefund.amount)} has been processed by Razorpay on ${finalRefund.processedDate}.`,
      dedupeKey: `fee_refund:${finalRefund._id}:processed`,
    });

    if (needsReconcileAlert) {
      await notifyAdminsRefundAlert({
        type: 'fee_refund_reconcile',
        title: recoveredFromFailed
          ? 'Previously failed refund confirmed processed'
          : 'Processed refund needs reconciliation',
        body:
          finalRefund.reconcileNote ||
          `Refund of ${formatINR(finalRefund.amount)} for ${receiptNo || 'online payment'} recovered from failed state and was applied.`,
        paymentId: finalRefund.paymentId,
      });
    }
  }

  return {
    refund: finalRefund,
    becameProcessed,
    recoveredFromFailed,
  };
}

function matchRazorpayRefund(items = [], refund) {
  return (items || []).find(
    (item) =>
      (refund.razorpayRefundId && item.id === refund.razorpayRefundId) ||
      item.receipt === refund.receiptTag ||
      item?.notes?.localRefundId === String(refund._id)
  );
}

export async function checkRefundStatus({ actorId, refundId }) {
  assertRazorpayTestMode();
  const refund = await Refund.findById(refundId).lean();
  if (!refund) {
    throw new AppError('Refund not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (refund.origin === 'dashboard') {
    return { refund: serializeRefund(refund), found: true, unchanged: true };
  }

  const rzp = getRazorpayClient();
  let matched = null;
  if (refund.razorpayRefundId) {
    matched = await rzp.refunds.fetch(refund.razorpayRefundId);
  } else {
    const list = await rzp.payments.fetchMultipleRefund(refund.razorpayPaymentId, {
      count: 100,
    });
    matched = matchRazorpayRefund(list?.items || [], refund) || null;
  }

  const now = getNow();
  await Refund.updateOne(
    { _id: refund._id },
    { $set: { lastCheckedAt: now, lastCheckFound: Boolean(matched) } }
  );

  if (!matched) {
    const fresh = await Refund.findById(refund._id).lean();
    return {
      refund: serializeRefund(fresh),
      found: false,
      updated: false,
      canMarkFailedAfter: new Date(
        new Date(fresh.requestedAt).getTime() + TIMED_OUT_MARK_FAILED_WAIT_MS
      ).toISOString(),
    };
  }

  const mappedStatus =
    matched.status === 'processed'
      ? 'processed'
      : matched.status === 'failed'
        ? 'failed'
        : 'pending';

  const res = await settleRefundStatus({
    refundId: refund._id,
    rzpRefund: matched,
    incomingStatus: mappedStatus,
    failureReason: matched.error_description || '',
    source: 'status_check',
    actorId,
  });

  return {
    refund: serializeRefund(res.refund),
    found: true,
    updated: res.becameProcessed || res.refund.status !== refund.status,
  };
}

/**
 * Requirement #5: If status checks find NO refund for a timed-out request,
 * allow admin to manually mark it failed after the waiting period (15 min) with confirmation.
 * Performs one final Razorpay check first so we never mark a real accepted refund failed!
 */
export async function markTimedOutRefundFailed({
  actorId,
  refundId,
  reason,
  waitMs = TIMED_OUT_MARK_FAILED_WAIT_MS,
}) {
  assertRazorpayTestMode();
  const refund = await Refund.findById(refundId).lean();
  if (!refund) {
    throw new AppError('Refund not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (refund.status !== 'pending') {
    throw new AppError(`Refund is already ${refund.status}.`, {
      statusCode: 409,
      code: 'REFUND_NOT_PENDING',
    });
  }
  if (refund.razorpayRefundId) {
    throw new AppError(
      'This refund already has a Razorpay refund ID — use "Check status" instead of manually failing it.',
      { statusCode: 409, code: 'HAS_RAZORPAY_REFUND_ID' }
    );
  }
  if (!refund.lastCheckedAt || refund.lastCheckFound !== false) {
    throw new AppError(
      'Run "Check status" first to confirm Razorpay has no record of this refund.',
      { statusCode: 409, code: 'STATUS_CHECK_REQUIRED' }
    );
  }

  const elapsedMs = getNow().getTime() - new Date(refund.requestedAt).getTime();
  if (elapsedMs < waitMs) {
    const minsLeft = Math.ceil((waitMs - elapsedMs) / 60000);
    throw new AppError(
      `Wait at least ${Math.ceil(waitMs / 60000)} minutes after initiation before marking a timed-out refund failed (${minsLeft} min remaining).`,
      { statusCode: 409, code: 'WAITING_PERIOD_ACTIVE' }
    );
  }

  // Final safety check against Razorpay before releasing pending hold.
  const rzp = getRazorpayClient();
  const list = await rzp.payments.fetchMultipleRefund(refund.razorpayPaymentId, {
    count: 100,
  });
  const matched = matchRazorpayRefund(list?.items || [], refund);
  if (matched) {
    const mappedStatus =
      matched.status === 'processed'
        ? 'processed'
        : matched.status === 'failed'
          ? 'failed'
          : 'pending';
    const res = await settleRefundStatus({
      refundId: refund._id,
      rzpRefund: matched,
      incomingStatus: mappedStatus,
      failureReason: matched.error_description || '',
      source: 'final_check_before_fail',
      actorId,
    });
    return {
      refund: serializeRefund(res.refund),
      foundAtLastCheck: true,
      message: 'Razorpay returned a matching refund — synced instead of marking failed.',
    };
  }

  const res = await settleRefundStatus({
    refundId: refund._id,
    incomingStatus: 'failed',
    failureReason: reason.trim(),
    source: 'manual_timeout_fail',
    actorId,
  });

  const updated = await Refund.findByIdAndUpdate(
    refund._id,
    { $set: { markedFailedManually: true } },
    { returnDocument: 'after' }
  ).lean();

  await recordActivity({
    actorId,
    action: 'refund.mark_failed_manual',
    entity: 'refunds',
    entityId: refund._id,
    after: { reason: reason.trim(), paymentId: String(refund.paymentId) },
  });

  return {
    refund: serializeRefund(updated || res.refund),
    foundAtLastCheck: false,
  };
}

/**
 * Webhook processor for `refund.created`, `refund.processed`, `refund.failed`.
 * Requirement #6: Dashboard refunds on one of our payments are FLAGGED to admins, never silently ignored!
 */
export async function handleRazorpayRefundWebhook({ event, eventId = null, rzpRefund }) {
  if (!rzpRefund?.id && !rzpRefund?.payment_id) {
    return { received: true, ignored: true };
  }

  const incomingStatus =
    event === 'refund.processed' || rzpRefund.status === 'processed'
      ? 'processed'
      : event === 'refund.failed' || rzpRefund.status === 'failed'
        ? 'failed'
        : 'pending';

  // Match existing local refund first.
  const orConds = [];
  if (rzpRefund.id) orConds.push({ razorpayRefundId: rzpRefund.id });
  if (rzpRefund.receipt) orConds.push({ receiptTag: rzpRefund.receipt });
  const noteLocalId = rzpRefund?.notes?.localRefundId;
  if (noteLocalId && /^[0-9a-fA-F]{24}$/.test(noteLocalId)) {
    orConds.push({ _id: new mongoose.Types.ObjectId(noteLocalId) });
  }

  const existing = orConds.length ? await Refund.findOne({ $or: orConds }).lean() : null;
  if (existing) {
    if (existing.origin === 'dashboard') {
      // Update dashboard-origin refund status & keep flagged for admin review.
      const nextStatus =
        existing.status === 'processed' ? 'processed' : incomingStatus;
      const update = {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'processed' && !existing.processedDate
            ? {
                processedAt: getNow(),
                processedDate: toISTDateString(getNow()),
              }
            : {}),
        },
        ...(eventId ? { $addToSet: { webhookEventIds: eventId } } : {}),
      };
      await Refund.updateOne({ _id: existing._id }, update);
      return {
        received: true,
        duplicate: Boolean(eventId && (existing.webhookEventIds || []).includes(eventId)),
        flaggedDashboardRefund: true,
      };
    }

    const res = await settleRefundStatus({
      refundId: existing._id,
      rzpRefund,
      incomingStatus,
      failureReason: rzpRefund.error_description || '',
      source: 'webhook',
      eventId,
    });
    return {
      received: true,
      status: res.refund?.status || null,
      recoveredFromFailed: Boolean(res.recoveredFromFailed),
    };
  }

  // Requirement #6: Not initiated by LearnNest — check if payment belongs to us!
  if (rzpRefund.payment_id) {
    const payment = await Payment.findOne({ paymentId: rzpRefund.payment_id }).lean();
    if (payment) {
      const now = getNow();
      const processedFields =
        incomingStatus === 'processed'
          ? { processedAt: now, processedDate: toISTDateString(now) }
          : {};
      try {
        const created = await Refund.create({
          paymentId: payment._id,
          studentId: payment.studentId,
          origin: 'dashboard',
          razorpayPaymentId: rzpRefund.payment_id,
          razorpayRefundId: rzpRefund.id,
          receiptTag: `ln_dash_${rzpRefund.id || Date.now()}`,
          amount: Math.max(100, Number(rzpRefund.amount || 0)),
          scope: 'external',
          status: incomingStatus,
          reason: 'Refund initiated outside LearnNest (Razorpay Dashboard)',
          needsManualReconcile: true,
          reconcileNote:
            'Flagged automatically from Razorpay webhook. Invoices were NOT modified — reconcile manually.',
          requestedAt: now,
          webhookEventIds: eventId ? [eventId] : [],
          ...processedFields,
        });

        await recordActivity({
          actorId: payment.recordedBy || payment.studentId,
          action: 'refund.dashboard_detected',
          entity: 'refunds',
          entityId: created._id,
          after: {
            paymentId: String(payment._id),
            receiptNo: payment.receiptNo || null,
            razorpayRefundId: rzpRefund.id,
            amount: rzpRefund.amount,
            status: incomingStatus,
          },
        });

        await notifyAdminsRefundAlert({
          type: 'fee_refund_dashboard',
          title: `Dashboard refund detected (${payment.receiptNo || rzpRefund.payment_id})`,
          body: `A refund of ${formatINR(rzpRefund.amount || 0)} (${incomingStatus}) was made directly in Razorpay Dashboard. Review and reconcile invoices manually.`,
          paymentId: payment._id,
        });

        return { received: true, flaggedDashboardRefund: true };
      } catch (err) {
        if (err?.code === 11000) {
          return { received: true, duplicate: true, flaggedDashboardRefund: true };
        }
        throw err;
      }
    }
  }

  return { received: true, ignored: true };
}

export function serializeRefund(r, { studentMap, paymentMap, actorMap } = {}) {
  if (!r) return null;
  const student = studentMap?.get(String(r.studentId));
  const payment = paymentMap?.get(String(r.paymentId));
  const actor = r.requestedBy ? actorMap?.get(String(r.requestedBy)) : null;

  return {
    id: String(r._id),
    paymentId: String(r.paymentId),
    receiptNo: payment?.receiptNo || null,
    studentId: String(r.studentId),
    studentName: student?.name || '',
    admissionNo: student?.studentProfile?.admissionNo || '',
    origin: r.origin || 'app',
    razorpayPaymentId: r.razorpayPaymentId,
    razorpayRefundId: r.razorpayRefundId || null,
    receiptTag: r.receiptTag,
    amount: r.amount,
    scope: r.scope,
    status: r.status,
    reason: r.reason,
    needsManualReconcile: Boolean(r.needsManualReconcile),
    reconcileNote: r.reconcileNote || '',
    recoveredFromFailed: Boolean(r.recoveredFromFailed),
    markedFailedManually: Boolean(r.markedFailedManually),
    uncertainTimeout: Boolean(r.uncertainTimeout),
    failureReason: r.failureReason || '',
    invoiceAdjustments: (r.invoiceAdjustments || []).map((a) => ({
      invoiceId: String(a.invoiceId),
      instalmentNo: a.instalmentNo,
      principalAmount: a.principalAmount || 0,
      fineAmount: a.fineAmount || 0,
      closedAtPaidAmount: Boolean(a.closedAtPaidAmount),
      statusAfter: a.statusAfter || '',
      accruedFineAfter: a.accruedFineAfter || 0,
    })),
    requestedBy: r.requestedBy ? String(r.requestedBy) : null,
    requestedByName: actor?.name || '',
    requestedAt: r.requestedAt,
    processedAt: r.processedAt || null,
    processedDate: r.processedDate || null,
    lastCheckedAt: r.lastCheckedAt || null,
    lastCheckFound: r.lastCheckFound ?? null,
    canMarkFailed:
      r.origin === 'app' &&
      r.status === 'pending' &&
      !r.razorpayRefundId &&
      Boolean(r.lastCheckedAt) &&
      r.lastCheckFound === false &&
      getNow().getTime() - new Date(r.requestedAt).getTime() >= TIMED_OUT_MARK_FAILED_WAIT_MS,
    canMarkFailedAfter: new Date(
      new Date(r.requestedAt).getTime() + TIMED_OUT_MARK_FAILED_WAIT_MS
    ).toISOString(),
    createdAt: r.createdAt,
  };
}

export async function listRefundsForPayment({ paymentId }) {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment) {
    throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const refunds = await Refund.find({ paymentId: payment._id })
    .sort({ createdAt: -1 })
    .lean();
  const summary = computePaymentRefundSummary(payment, refunds);
  const actorIds = [...new Set(refunds.map((r) => r.requestedBy).filter(Boolean).map(String))];
  const actors = actorIds.length
    ? await User.find({ _id: { $in: actorIds } }).select('name').lean()
    : [];
  const actorMap = new Map(actors.map((a) => [String(a._id), a]));
  const paymentMap = new Map([[String(payment._id), payment]]);

  return {
    paymentId: String(payment._id),
    receiptNo: payment.receiptNo || null,
    summary,
    refunds: refunds.map((r) => serializeRefund(r, { paymentMap, actorMap })),
  };
}

export async function listAllRefunds({ query = {} }) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.origin) filter.origin = query.origin;
  if (query.studentId) filter.studentId = new mongoose.Types.ObjectId(query.studentId);
  if (query.needsReconcile) filter.needsManualReconcile = true;
  if (query.fromDate || query.toDate) {
    filter.processedDate = {};
    if (query.fromDate) filter.processedDate.$gte = query.fromDate;
    if (query.toDate) filter.processedDate.$lte = query.toDate;
  }

  const [rows, total] = await Promise.all([
    Refund.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Refund.countDocuments(filter),
  ]);

  const studentIds = [...new Set(rows.map((r) => String(r.studentId)))];
  const paymentIds = [...new Set(rows.map((r) => String(r.paymentId)))];
  const actorIds = [...new Set(rows.map((r) => r.requestedBy).filter(Boolean).map(String))];

  const [students, payments, actors] = await Promise.all([
    studentIds.length
      ? User.find({ _id: { $in: studentIds } })
          .select('name studentProfile.admissionNo')
          .lean()
      : [],
    paymentIds.length
      ? Payment.find({ _id: { $in: paymentIds } }).select('receiptNo').lean()
      : [],
    actorIds.length
      ? User.find({ _id: { $in: actorIds } }).select('name').lean()
      : [],
  ]);

  const studentMap = new Map(students.map((s) => [String(s._id), s]));
  const paymentMap = new Map(payments.map((p) => [String(p._id), p]));
  const actorMap = new Map(actors.map((a) => [String(a._id), a]));

  return {
    refunds: rows.map((r) => serializeRefund(r, { studentMap, paymentMap, actorMap })),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}
