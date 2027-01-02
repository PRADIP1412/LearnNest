import mongoose from 'mongoose';
import { Invoice } from '../../models/Invoice.js';
import { Payment } from '../../models/Payment.js';
import { Refund } from '../../models/Refund.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getNow, getTodayIST, istMinutesToUTC } from '../../utils/clock.js';
import { toISTDateString } from '../../utils/date.js';
import { formatINR } from '../../utils/money.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  buildFeeAllocationToken,
  buildPaymentRequestHash,
  computeInvoiceState,
  generateReceiptNo,
  getAllowedFeeStudentIds,
  lockStudentForFee,
  notifyStudentAndParentsForFee,
} from '../../services/fee.service.js';

function resolvePaidAtUTC(paidDate, todayIST) {
  if (paidDate === todayIST) {
    return getNow();
  }
  // Noon IST guarantees toISTDateString(paidAt) strictly equals paidDate.
  return istMinutesToUTC(paidDate, 720);
}

function serializePayment(p, { studentMap, actorMap, reversedSet, reversalReasonMap, isAccountant = false }) {
  const s = studentMap?.get(String(p.studentId));
  const actor = p.recordedBy ? actorMap?.get(String(p.recordedBy)) : null;
  const isReversed = p.kind === 'payment' && Boolean(reversedSet?.has(String(p._id)));

  return {
    id: String(p._id),
    studentId: String(p.studentId),
    studentName: s?.name || '',
    ...(!isAccountant ? { studentUsername: s?.username || '' } : {}),
    admissionNo: s?.studentProfile?.admissionNo || '',
    kind: p.kind,
    reversesPaymentId: p.reversesPaymentId ? String(p.reversesPaymentId) : null,
    reversed: isReversed,
    reversalReason: isReversed ? reversalReasonMap?.get(String(p._id)) || '' : '',
    amount: p.amount,
    method: p.method,
    status: p.status,
    orderId: p.orderId || null,
    paymentId: p.paymentId || null,
    receiptNo: p.receiptNo || null,
    unallocatedAmount: p.unallocatedAmount || 0,
    unallocatedStatus: p.unallocatedStatus || 'none',
    unallocatedRefundRef: p.unallocatedRefundRef || '',
    unallocatedResolutionNote: p.unallocatedResolutionNote || '',
    unallocatedAppliedInvoiceId: p.unallocatedAppliedInvoiceId
      ? String(p.unallocatedAppliedInvoiceId)
      : null,
    refundedAmount: p.refundedAmount || 0,
    refundPendingAmount: p.refundPendingAmount || 0,
    unallocatedGatewayRefunded: p.unallocatedGatewayRefunded || 0,
    unallocatedGatewayPending: p.unallocatedGatewayPending || 0,
    allocatedGatewayRefunded: p.allocatedGatewayRefunded || 0,
    allocatedGatewayPending: p.allocatedGatewayPending || 0,
    failureReason: p.failureReason || '',
    paidAt: p.paidAt,
    paidDate: p.paidDate || toISTDateString(p.paidAt),
    recordedBy: p.recordedBy ? String(p.recordedBy) : null,
    recordedByName: actor?.name || '',
    note: p.note || '',
    allocations: (p.allocations || []).map((a) => ({
      invoiceId: String(a.invoiceId),
      amount: a.amount || 0,
      fine: a.fine || 0,
    })),
    createdAt: p.createdAt,
  };
}

/**
 * Computes oldest-first, fine-first allocation across open invoices as of `paidDate`.
 * Enforces:
 *  - No future payment dates
 *  - No overpayment
 *  - Addition #2: refuses backdated payment earlier than latest active payment on any touched invoice
 *  - Addition #3: deterministic `allocationToken`
 */
async function buildAllocationPlan({
  studentId,
  amount,
  paidDate,
  invoiceIds = [],
  session = null,
}) {
  const todayIST = getTodayIST();
  const effectivePaidDate = paidDate || todayIST;

  if (effectivePaidDate > todayIST) {
    throw new AppError('Payment date cannot be in the future.', {
      statusCode: 400,
      code: 'FUTURE_PAYMENT_DATE',
    });
  }

  const filter = {
    studentId: new mongoose.Types.ObjectId(studentId),
    status: { $in: ['pending', 'partial'] },
  };
  if (invoiceIds && invoiceIds.length > 0) {
    filter._id = { $in: [...new Set(invoiceIds)].map((id) => new mongoose.Types.ObjectId(id)) };
  }

  const invQ = Invoice.find(filter)
    .sort({ dueDate: 1, instalmentNo: 1, createdAt: 1 })
    .lean();
  if (session) invQ.session(session);
  const invoices = await invQ;

  if (!invoices.length) {
    throw new AppError('No open invoices found for this student.', {
      statusCode: 400,
      code: 'NO_DUE_AMOUNT',
    });
  }

  // Compute max active payment date per candidate invoice (Addition #2).
  const candidateIds = invoices.map((i) => i._id);
  const revQ = Payment.find({
    studentId: new mongoose.Types.ObjectId(studentId),
    kind: 'reversal',
    status: 'success',
  })
    .select('reversesPaymentId')
    .lean();
  if (session) revQ.session(session);
  const reversals = await revQ;
  const reversedIds = reversals.map((r) => r.reversesPaymentId).filter(Boolean);

  const actQ = Payment.find({
    studentId: new mongoose.Types.ObjectId(studentId),
    kind: 'payment',
    status: 'success',
    ...(reversedIds.length ? { _id: { $nin: reversedIds } } : {}),
    'allocations.invoiceId': { $in: candidateIds },
  })
    .select('paidDate paidAt allocations.invoiceId')
    .lean();
  if (session) actQ.session(session);
  const activePayments = await actQ;

  const maxPaidDateByInv = new Map();
  for (const ap of activePayments) {
    const pDate = ap.paidDate || toISTDateString(ap.paidAt);
    for (const al of ap.allocations || []) {
      const iid = String(al.invoiceId);
      const prev = maxPaidDateByInv.get(iid);
      if (!prev || pDate > prev) maxPaidDateByInv.set(iid, pDate);
    }
  }

  // Compute invoice states as of `effectivePaidDate`.
  const states = invoices.map((inv) => ({
    inv,
    state: computeInvoiceState(inv, effectivePaidDate),
  }));

  const maxPayable = states.reduce((sum, s) => sum + s.state.totalDue, 0);
  if (maxPayable === 0) {
    throw new AppError('All selected invoices are already settled.', {
      statusCode: 400,
      code: 'NO_DUE_AMOUNT',
    });
  }
  if (amount > maxPayable) {
    throw new AppError(
      `Payment amount (${formatINR(amount)}) exceeds the total due (${formatINR(maxPayable)}) as of ${effectivePaidDate}.`,
      {
        statusCode: 400,
        code: 'OVERPAYMENT',
        fields: { maxPayable },
      }
    );
  }

  let remaining = amount;
  const allocations = [];
  for (const { inv, state } of states) {
    if (remaining <= 0) break;
    if (state.totalDue <= 0) continue;

    // Payments clear FINE first, then PRINCIPAL.
    const payFine = Math.min(remaining, state.fineDue);
    remaining -= payFine;
    const payPrincipal = Math.min(remaining, state.principalDue);
    remaining -= payPrincipal;

    if (payFine + payPrincipal === 0) continue;

    const latestActiveDate = maxPaidDateByInv.get(String(inv._id));
    if (latestActiveDate && effectivePaidDate < latestActiveDate) {
      throw new AppError(
        `Cannot backdate payment to ${effectivePaidDate}: instalment #${inv.instalmentNo} already has an active payment dated ${latestActiveDate}.`,
        {
          statusCode: 409,
          code: 'PAYMENT_BACKDATED_BEFORE_LATEST',
          fields: { invoiceId: String(inv._id), latestActiveDate },
        }
      );
    }

    const newPrincipalDue = state.principalDue - payPrincipal;
    const newFineDue = state.fineDue - payFine;

    allocations.push({
      invoiceId: String(inv._id),
      instalmentNo: inv.instalmentNo,
      label: inv.label || `Instalment ${inv.instalmentNo}`,
      dueDate: inv.dueDate,
      principalDue: state.principalDue,
      fineDue: state.fineDue,
      accruedFine: state.accruedFine,
      fine: payFine,
      amount: payPrincipal,
      totalAllocated: payFine + payPrincipal,
      remainingPrincipalAfter: newPrincipalDue,
      remainingFineAfter: newFineDue,
      clearsPrincipal: newPrincipalDue === 0,
      statusAfter: newPrincipalDue === 0 && newFineDue === 0 ? 'paid' : 'partial',
      _inv: inv,
      _state: state,
    });
  }

  const allocationToken = buildFeeAllocationToken({
    studentId,
    paidDate: effectivePaidDate,
    amount,
    allocations,
  });

  return {
    studentId: String(studentId),
    paidDate: effectivePaidDate,
    amount,
    maxPayable,
    totalFineAllocated: allocations.reduce((s, a) => s + a.fine, 0),
    totalPrincipalAllocated: allocations.reduce((s, a) => s + a.amount, 0),
    allocationToken,
    allocations,
  };
}

function stripInternalPlan(plan) {
  return {
    studentId: plan.studentId,
    paidDate: plan.paidDate,
    amount: plan.amount,
    maxPayable: plan.maxPayable,
    totalFineAllocated: plan.totalFineAllocated,
    totalPrincipalAllocated: plan.totalPrincipalAllocated,
    allocationToken: plan.allocationToken,
    allocations: plan.allocations.map(({ _inv, _state, ...rest }) => rest),
  };
}

export async function previewOfflinePayment({ data }) {
  const student = await User.findById(data.studentId).select('_id role name').lean();
  if (!student || student.role !== 'student') {
    throw new AppError('Student account not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const plan = await buildAllocationPlan({
    studentId: data.studentId,
    amount: data.amount,
    paidDate: data.paidDate,
    invoiceIds: data.invoiceIds,
  });
  return stripInternalPlan(plan);
}

export async function recordOfflinePayment({ actorId, data, headerIdempotencyKey }) {
  const idempotencyKey = (headerIdempotencyKey || data.idempotencyKey || '').trim();
  if (!idempotencyKey || idempotencyKey.length < 8) {
    throw new AppError('An Idempotency-Key (at least 8 characters) is required for payments.', {
      statusCode: 400,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }

  const todayIST = getTodayIST();
  const effectivePaidDate = data.paidDate || todayIST;
  const requestHash = buildPaymentRequestHash({
    studentId: data.studentId,
    amount: data.amount,
    method: data.method,
    paidDate: effectivePaidDate,
    note: data.note,
    invoiceIds: data.invoiceIds,
  });

  // Fast pre-check for duplicate / reused idempotency key (Addition #4).
  const existingPre = await Payment.findOne({ idempotencyKey })
    .select('+requestHash')
    .lean();
  if (existingPre) {
    if (existingPre.requestHash !== requestHash) {
      throw new AppError(
        'This idempotency key was already used for a different payment request.',
        { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
      );
    }
    const hydrated = await hydratePayments([existingPre]);
    return { payment: hydrated[0], duplicate: true };
  }

  const student = await User.findById(data.studentId).select('_id role name').lean();
  if (!student || student.role !== 'student') {
    throw new AppError('Student account not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const session = await mongoose.startSession();
  let createdDoc = null;
  let duplicateDoc = null;

  try {
    await session.withTransaction(async () => {
      await lockStudentForFee(student._id, session);

      // Re-check idempotency after acquiring per-student lock.
      const existingLocked = await Payment.findOne({ idempotencyKey })
        .select('+requestHash')
        .session(session)
        .lean();
      if (existingLocked) {
        if (existingLocked.requestHash !== requestHash) {
          throw new AppError(
            'This idempotency key was already used for a different payment request.',
            { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
          );
        }
        duplicateDoc = existingLocked;
        return;
      }

      const plan = await buildAllocationPlan({
        studentId: student._id,
        amount: data.amount,
        paidDate: effectivePaidDate,
        invoiceIds: data.invoiceIds,
        session,
      });

      // Addition #3: never silently allocate differently if balances changed since preview!
      if (
        data.expectedAllocationToken &&
        data.expectedAllocationToken !== plan.allocationToken
      ) {
        throw new AppError(
          'Invoice balances changed since preview. Please review the updated allocation and confirm again.',
          {
            statusCode: 409,
            code: 'ALLOCATION_CHANGED',
            fields: { preview: stripInternalPlan(plan) },
          }
        );
      }

      // Generate permanent FY receipt number (never reused even if later step aborts).
      const receiptNo = await generateReceiptNo(effectivePaidDate);
      const paidAt = resolvePaidAtUTC(effectivePaidDate, todayIST);

      const [created] = await Payment.create(
        [
          {
            studentId: student._id,
            allocations: plan.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount,
              fine: a.fine,
            })),
            kind: 'payment',
            amount: data.amount,
            method: data.method,
            status: 'success',
            receiptNo,
            idempotencyKey,
            requestHash,
            paidAt,
            paidDate: effectivePaidDate,
            recordedBy: actorId,
            note: data.note || '',
          },
        ],
        { session }
      );
      createdDoc = created.toObject();

      // Update each allocated invoice atomically inside the same transaction.
      for (const a of plan.allocations) {
        const inv = a._inv;
        const newPaidAmount = (inv.paidAmount || 0) + a.amount;
        const newFinePaid = (inv.finePaid || 0) + a.fine;
        const setFields = {
          paidAmount: newPaidAmount,
          finePaid: newFinePaid,
          fine: a.accruedFine,
          status: a.statusAfter,
        };
        if (a.clearsPrincipal && !inv.principalClearedDate) {
          setFields.principalClearedDate = effectivePaidDate;
        }
        await Invoice.updateOne({ _id: inv._id }, { $set: setFields }, { session });
      }

      await recordActivity({
        actorId,
        action: 'payment.offline_create',
        entity: 'payments',
        entityId: created._id,
        after: {
          studentId: String(student._id),
          amount: data.amount,
          method: data.method,
          receiptNo,
          paidDate: effectivePaidDate,
          allocationCount: plan.allocations.length,
        },
        session,
      });
    });
  } catch (err) {
    // Handle rare concurrent identical idempotencyKey insert hitting unique index.
    if (err?.code === 11000 && err?.keyPattern?.idempotencyKey) {
      const winner = await Payment.findOne({ idempotencyKey }).select('+requestHash').lean();
      if (winner) {
        if (winner.requestHash !== requestHash) {
          throw new AppError(
            'This idempotency key was already used for a different payment request.',
            { statusCode: 409, code: 'IDEMPOTENCY_KEY_REUSED' }
          );
        }
        const hydrated = await hydratePayments([winner]);
        return { payment: hydrated[0], duplicate: true };
      }
    }
    throw err;
  } finally {
    await session.endSession();
  }

  if (duplicateDoc) {
    const hydrated = await hydratePayments([duplicateDoc]);
    return { payment: hydrated[0], duplicate: true };
  }

  // Addition #11: In-app notice to student & active linked parents!
  await notifyStudentAndParentsForFee({
    studentId: student._id,
    type: 'fee_paid',
    title: `Payment received (${createdDoc.receiptNo})`,
    body: `${formatINR(createdDoc.amount)} paid via ${createdDoc.method.toUpperCase()} on ${createdDoc.paidDate}.`,
    dedupeKey: `fee_paid:${createdDoc._id}`,
  });

  const hydrated = await hydratePayments([createdDoc]);
  return { payment: hydrated[0], duplicate: false };
}

export async function reversePayment({ actorId, paymentId, reason }) {
  const todayIST = getTodayIST();
  const session = await mongoose.startSession();
  let reversalDoc = null;
  let origDoc = null;

  try {
    await session.withTransaction(async () => {
      const pre = await Payment.findById(paymentId).session(session).lean();
      if (!pre) {
        throw new AppError('Payment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (pre.kind !== 'payment') {
        throw new AppError('Only a payment can be reversed.', {
          statusCode: 400,
          code: 'NOT_A_PAYMENT',
        });
      }
      if (pre.status !== 'success') {
        throw new AppError('Only a successful payment can be reversed.', {
          statusCode: 400,
          code: 'PAYMENT_NOT_SUCCESS',
        });
      }

      await lockStudentForFee(pre.studentId, session);
      origDoc = pre;

      // Addition #3: block reversal while unallocated excess is pending, applied, or refunded!
      if (pre.unallocatedStatus === 'pending_review') {
        throw new AppError(
          `Cannot reverse this payment while unallocated excess (${formatINR(pre.unallocatedAmount || 0)}) is pending review. Apply it to an invoice or mark it refunded first.`,
          { statusCode: 409, code: 'REVERSAL_BLOCKED_UNALLOCATED_PENDING' }
        );
      }
      if (pre.unallocatedStatus === 'applied') {
        throw new AppError(
          'Cannot reverse this payment automatically because its unallocated excess was already applied to another invoice. Reconcile manually to avoid corrupting totals.',
          { statusCode: 409, code: 'REVERSAL_BLOCKED_UNALLOCATED_APPLIED' }
        );
      }
      if (pre.unallocatedStatus === 'refunded') {
        throw new AppError(
          `Cannot reverse this payment automatically because its excess was already marked refunded (ref: ${pre.unallocatedRefundRef || '—'}). Reconcile manually to avoid double-counting the refund.`,
          { statusCode: 409, code: 'REVERSAL_BLOCKED_UNALLOCATED_REFUNDED' }
        );
      }

      const existingRev = await Payment.findOne({ reversesPaymentId: pre._id })
        .select('_id')
        .session(session)
        .lean();
      if (existingRev) {
        throw new AppError('This payment has already been reversed.', {
          statusCode: 409,
          code: 'PAYMENT_ALREADY_REVERSED',
        });
      }

      // Prompt 9.7: Block bookkeeping reversal when ANY pending/processed gateway refund exists.
      const existingRefund = await Refund.exists({
        paymentId: pre._id,
        status: { $in: ['pending', 'processed'] },
      }).session(session);
      if (existingRefund) {
        throw new AppError(
          'Cannot reverse this payment because it has a pending or processed Razorpay refund. Reconcile through refunds so money and invoices are never adjusted twice.',
          { statusCode: 409, code: 'REVERSAL_BLOCKED_REFUND_EXISTS' }
        );
      }

      const [rev] = await Payment.create(
        [
          {
            studentId: pre.studentId,
            allocations: pre.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount,
              fine: a.fine,
            })),
            kind: 'reversal',
            reversesPaymentId: pre._id,
            amount: pre.amount,
            method: pre.method,
            status: 'success',
            paidAt: getNow(),
            paidDate: todayIST,
            recordedBy: actorId,
            note: reason,
          },
        ],
        { session }
      );
      reversalDoc = rev.toObject();

      for (const alloc of pre.allocations || []) {
        const inv = await Invoice.findById(alloc.invoiceId).session(session).lean();
        if (!inv) continue;

        const newPaidAmount = Math.max(0, (inv.paidAmount || 0) - (alloc.amount || 0));
        const newFinePaid = Math.max(0, (inv.finePaid || 0) - (alloc.fine || 0));

        // Addition #1: reversing a payment on a future invoice closed at paid amount
        // MUST NOT reopen the future fee: reduce closed amount to remaining paid, or cancel if zero!
        if (inv.closedAtPaidAmount) {
          if (newPaidAmount === 0) {
            await Invoice.updateOne(
              { _id: inv._id },
              {
                $set: {
                  paidAmount: 0,
                  finePaid: 0,
                  fine: 0,
                  status: 'cancelled',
                  principalClearedDate: null,
                  cancelReason: `Closed future invoice cancelled after payment reversal: ${reason}`,
                },
              },
              { session }
            );
          } else {
            await Invoice.updateOne(
              { _id: inv._id },
              {
                $set: {
                  paidAmount: newPaidAmount,
                  finePaid: newFinePaid,
                  discount: inv.amount - newPaidAmount,
                  discountReason: `Closed at reduced paid amount after reversal: ${reason}`,
                  status: 'paid',
                  fine: 0,
                },
              },
              { session }
            );
          }
          continue;
        }

        const netPrincipal = Math.max(0, inv.amount - (inv.discount || 0));
        const nextClearedDate = newPaidAmount < netPrincipal ? null : inv.principalClearedDate;

        const candidate = {
          ...inv,
          paidAmount: newPaidAmount,
          finePaid: newFinePaid,
          principalClearedDate: nextClearedDate,
        };
        const afterState = computeInvoiceState(candidate, todayIST);

        // Addition #10: waived + paid fine must never exceed accrued fine after recalculation!
        if (afterState.fineInvariantViolation) {
          throw new AppError(
            `Reversal aborted: waived (${formatINR(afterState.fineWaived)}) + paid fine (${formatINR(afterState.finePaid)}) would exceed accrued fine (${formatINR(afterState.accruedFine)}) on instalment #${inv.instalmentNo}.`,
            {
              statusCode: 409,
              code: 'FINE_INVARIANT_VIOLATION',
              fields: {
                invoiceId: String(inv._id),
                accruedFine: afterState.accruedFine,
                finePaid: afterState.finePaid,
                fineWaived: afterState.fineWaived,
              },
            }
          );
        }

        const nextStatus =
          afterState.totalDue === 0
            ? 'paid'
            : newPaidAmount > 0 || newFinePaid > 0
              ? 'partial'
              : 'pending';

        await Invoice.updateOne(
          { _id: inv._id },
          {
            $set: {
              paidAmount: newPaidAmount,
              finePaid: newFinePaid,
              fine: afterState.accruedFine,
              principalClearedDate: nextClearedDate,
              status: nextStatus,
            },
          },
          { session }
        );
      }

      await recordActivity({
        actorId,
        action: 'payment.reverse',
        entity: 'payments',
        entityId: pre._id,
        before: { reversed: false },
        after: { reversed: true, reversalId: String(rev._id), reason, amount: pre.amount },
        session,
      });
    });
  } catch (err) {
    if (err?.code === 11000 && err?.keyPattern?.reversesPaymentId) {
      throw new AppError('This payment has already been reversed.', {
        statusCode: 409,
        code: 'PAYMENT_ALREADY_REVERSED',
      });
    }
    throw err;
  } finally {
    await session.endSession();
  }

  // Addition #11: In-app notice to student & active linked parents!
  await notifyStudentAndParentsForFee({
    studentId: origDoc.studentId,
    type: 'fee_reversed',
    title: `Payment reversed (${origDoc.receiptNo || 'Receipt'})`,
    body: `Payment of ${formatINR(origDoc.amount)} was reversed. Reason: ${reason}`,
    dedupeKey: `fee_reversed:${reversalDoc._id}`,
  });

  const hydrated = await hydratePayments([reversalDoc]);
  const refundNotice =
    origDoc.method === 'razorpay'
      ? 'Bookkeeping reversal only. No money was refunded via Razorpay — issue any refund manually in the Razorpay Dashboard.'
      : null;
  return { ...hydrated[0], refundNotice };
}

async function hydratePayments(rows = [], { isAccountant = false } = {}) {
  if (!rows.length) return [];
  const studentIds = [...new Set(rows.map((r) => String(r.studentId)))];
  const actorIds = [...new Set(rows.map((r) => r.recordedBy).filter(Boolean).map(String))];
  const paymentIds = rows.filter((r) => r.kind === 'payment').map((r) => r._id);

  const [students, actors, reversals] = await Promise.all([
    studentIds.length
      ? User.find({ _id: { $in: studentIds } })
          .select('name username studentProfile.admissionNo')
          .lean()
      : [],
    actorIds.length
      ? User.find({ _id: { $in: actorIds } }).select('name username').lean()
      : [],
    paymentIds.length
      ? Payment.find({ kind: 'reversal', reversesPaymentId: { $in: paymentIds } })
          .select('reversesPaymentId note')
          .lean()
      : [],
  ]);

  const studentMap = new Map(students.map((s) => [String(s._id), s]));
  const actorMap = new Map(actors.map((a) => [String(a._id), a]));
  const reversedSet = new Set(reversals.map((r) => String(r.reversesPaymentId)));
  const reversalReasonMap = new Map(
    reversals.map((r) => [String(r.reversesPaymentId), r.note || ''])
  );

  return rows.map((p) =>
    serializePayment(p, { studentMap, actorMap, reversedSet, reversalReasonMap, isAccountant })
  );
}

export async function listPayments({ actor, query = {} }) {
  const allowedStudentIds = await getAllowedFeeStudentIds(actor);
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (allowedStudentIds !== null) {
    if (query.studentId) {
      const allowedSet = new Set(allowedStudentIds.map(String));
      if (!allowedSet.has(String(query.studentId))) {
        throw new AppError('You do not have access to this student\'s payments.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      filter.studentId = new mongoose.Types.ObjectId(query.studentId);
    } else {
      filter.studentId = { $in: allowedStudentIds };
    }
  } else if (query.studentId) {
    filter.studentId = new mongoose.Types.ObjectId(query.studentId);
  }

  if (query.method) filter.method = query.method;
  if (query.kind) filter.kind = query.kind;
  if (query.status) filter.status = query.status;
  if (query.unallocatedOnly) {
    filter.unallocatedAmount = { $gt: 0 };
  }

  const [rows, total] = await Promise.all([
    Payment.find(filter)
      .sort({ paidAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Payment.countDocuments(filter),
  ]);

  return {
    payments: await hydratePayments(rows, { isAccountant: actor?.role === 'accountant' }),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}
