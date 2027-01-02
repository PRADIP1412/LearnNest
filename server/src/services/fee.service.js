import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Invoice } from '../models/Invoice.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { addDaysIST, getTodayIST } from '../utils/clock.js';
import { nextSequence } from './counter.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { recordActivity } from './activityLog.service.js';

/**
 * Exact IST calendar days from `fromDate` to `toDate` (YYYY-MM-DD).
 * Positive when `toDate` is after `fromDate`.
 */
export function diffDaysIST(fromDate, toDate) {
  const [y1, m1, d1] = String(fromDate).split('-').map(Number);
  const [y2, m2, d2] = String(toDate).split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1, 12, 0, 0);
  const t2 = Date.UTC(y2, m2 - 1, d2, 12, 0, 0);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

/**
 * Indian Financial Year (April–March) for an IST YYYY-MM-DD date.
 * Example: '2026-03-31' -> 'FY2025-26', '2026-04-01' -> 'FY2026-27'.
 */
export function getFinancialYearCode(istDate = getTodayIST()) {
  const [yearStr, monthStr] = String(istDate).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const startYear = month >= 4 ? year : year - 1;
  const endTwo = String((startYear + 1) % 100).padStart(2, '0');
  return `FY${startYear}-${endTwo}`;
}

/**
 * Permanent atomic receipt number per financial year (never reused even on rollback).
 * Called intentionally without a transaction session right before creating the payment.
 */
export async function generateReceiptNo(paidDate = getTodayIST()) {
  const fy = getFinancialYearCode(paidDate);
  const seq = await nextSequence(`receipt:${fy}`);
  return `LN-${fy}-${String(seq).padStart(4, '0')}`;
}

/**
 * Serializes all fee/payment/reversal/discount/enrollment-move/withdraw transactions
 * for a single student. Never touches `tokenVersion`.
 */
export async function lockStudentForFee(studentId, session) {
  await User.findOneAndUpdate(
    { _id: studentId },
    { $inc: { feeLockSeq: 1 } },
    { returnDocument: 'after', session }
  ).select('_id');
}

/**
 * Distributes concession percentage across instalments so that:
 *  - totalDiscount = Math.round(total * concessionPercent / 100)
 *  - rounding remainder goes to the LAST instalment
 *  - every discount is strictly within [0, inst.amount]
 *  - sum(inst.amount - discount_i) === total - totalDiscount EXACTLY.
 */
export function computeConcessionDistribution(instalments = [], concessionPercent = 0) {
  const pct = Math.max(0, Math.min(100, Number(concessionPercent) || 0));
  const total = instalments.reduce((s, inst) => s + inst.amount, 0);
  if (pct === 0 || instalments.length === 0) {
    return instalments.map(() => 0);
  }
  if (pct === 100) {
    return instalments.map((inst) => inst.amount);
  }

  const totalDiscount = Math.round((total * pct) / 100);
  const discounts = [];
  let assigned = 0;

  for (let i = 0; i < instalments.length - 1; i += 1) {
    const d = Math.round((instalments[i].amount * pct) / 100);
    const clamped = Math.max(0, Math.min(instalments[i].amount, d));
    discounts.push(clamped);
    assigned += clamped;
  }

  // Put rounding remainder on the last instalment.
  const lastAmount = instalments[instalments.length - 1].amount;
  let lastDiscount = totalDiscount - assigned;

  if (lastDiscount >= 0 && lastDiscount <= lastAmount) {
    discounts.push(lastDiscount);
    return discounts;
  }

  // Safety fallback for extreme micro-instalments: floor + distribute remainder to highest capacities.
  const safe = instalments.map((inst) => Math.floor((inst.amount * pct) / 100));
  let rem = totalDiscount - safe.reduce((s, v) => s + v, 0);
  for (let i = instalments.length - 1; i >= 0 && rem > 0; i -= 1) {
    const room = instalments[i].amount - safe[i];
    const add = Math.min(room, rem);
    safe[i] += add;
    rem -= add;
  }
  return safe;
}

/**
 * Pure IST calculation of an invoice's live financial state as of `asOfDate`.
 */
export function computeInvoiceState(invoice, asOfDate = getTodayIST()) {
  const amount = Number(invoice.amount) || 0;
  const discount = Number(invoice.discount) || 0;
  const paidAmount = Number(invoice.paidAmount) || 0;
  const finePaid = Number(invoice.finePaid) || 0;
  const fineWaived = Number(invoice.fineWaived) || 0;
  const lateFinePerDay = Number(invoice.lateFinePerDay) || 0;
  const maxFine =
    invoice.maxFine && Number(invoice.maxFine) > 0 ? Number(invoice.maxFine) : null;

  const netPrincipal = Math.max(0, amount - discount);
  const principalDue = invoice.status === 'cancelled' ? 0 : Math.max(0, netPrincipal - paidAmount);

  if (invoice.status === 'cancelled') {
    return {
      amount,
      discount,
      netPrincipal,
      paidAmount,
      principalDue: 0,
      daysLate: 0,
      accruedFine: 0,
      fineWaived,
      finePaid,
      fineDue: 0,
      totalDue: 0,
      isOverdue: false,
      fineInvariantViolation: false,
      displayStatus: 'cancelled',
    };
  }

  // Closed at paid amount on transfer/promote/withdraw: no future fine accrues.
  if (invoice.closedAtPaidAmount) {
    return {
      amount,
      discount,
      netPrincipal,
      paidAmount,
      principalDue,
      daysLate: 0,
      accruedFine: finePaid + fineWaived,
      fineWaived,
      finePaid,
      fineDue: 0,
      totalDue: principalDue,
      isOverdue: false,
      fineInvariantViolation: false,
      displayStatus: principalDue === 0 ? 'paid' : 'partial',
    };
  }

  // Late fine stops accruing once principal is cleared.
  const effectiveEnd =
    principalDue === 0 ? invoice.principalClearedDate || invoice.dueDate : asOfDate;
  const daysLate = Math.max(0, diffDaysIST(invoice.dueDate, effectiveEnd));
  const uncappedFine = daysLate * lateFinePerDay;
  const accruedFine = maxFine ? Math.min(uncappedFine, maxFine) : uncappedFine;

  // Addition #10: waived + paid fine must never exceed accrued fine.
  const fineInvariantViolation = fineWaived + finePaid > accruedFine;
  const effectiveFine = Math.max(0, accruedFine - fineWaived);
  const fineDue = Math.max(0, effectiveFine - finePaid);
  const totalDue = principalDue + fineDue;

  const isOverdue =
    (invoice.dueDate < asOfDate && principalDue > 0) || fineDue > 0;

  let displayStatus = 'pending';
  if (totalDue === 0) {
    displayStatus = 'paid';
  } else if (isOverdue) {
    displayStatus = 'overdue';
  } else if (paidAmount > 0 || finePaid > 0) {
    displayStatus = 'partial';
  }

  return {
    amount,
    discount,
    netPrincipal,
    paidAmount,
    principalDue,
    daysLate,
    accruedFine,
    fineWaived,
    finePaid,
    fineDue,
    totalDue,
    isOverdue,
    fineInvariantViolation,
    displayStatus,
  };
}

/**
 * Computes invoice dueDate for late joiners:
 * an instalment already past due relative to `enrollment.from` becomes due 7 days after joining.
 */
export function computeJoinedDueDate(planDueDate, enrollmentFromDate) {
  if (planDueDate < enrollmentFromDate) {
    return addDaysIST(enrollmentFromDate, 7);
  }
  return planDueDate;
}

export function buildFeeAllocationToken({ studentId, paidDate, amount, allocations }) {
  const payload = JSON.stringify({
    studentId: String(studentId),
    paidDate,
    amount,
    allocations: [...allocations]
      .sort((a, b) => String(a.invoiceId).localeCompare(String(b.invoiceId)))
      .map((a) => ({
        invoiceId: String(a.invoiceId),
        principalDue: a.principalDue,
        fineDue: a.fineDue,
        amount: a.amount,
        fine: a.fine,
      })),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function buildPaymentRequestHash({
  studentId,
  amount,
  method,
  paidDate,
  note = '',
  invoiceIds = [],
}) {
  const payload = JSON.stringify({
    studentId: String(studentId),
    amount,
    method,
    paidDate,
    note: String(note || '').trim(),
    invoiceIds: [...new Set((invoiceIds || []).map(String))].sort(),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Previews which invoices on an enrollment will be cancelled, closed at paid amount,
 * or kept overdue on transfer / promotion / withdrawal at `effectiveDate`.
 */
export async function previewEnrollmentFeeImpact({ enrollmentId, effectiveDate, session } = {}) {
  const q = Invoice.find({
    enrollmentId: new mongoose.Types.ObjectId(enrollmentId),
    status: { $in: ['pending', 'partial'] },
  })
    .sort({ dueDate: 1, instalmentNo: 1 })
    .lean();
  if (session) q.session(session);
  const openInvoices = await q;

  const toCancel = [];
  const toCloseAtPaid = [];
  const toKeepOverdue = [];
  let totalAlreadyPaid = 0;
  let totalFutureCancelled = 0;
  let totalFutureClosedPaid = 0;

  for (const inv of openInvoices) {
    const state = computeInvoiceState(inv, effectiveDate);
    totalAlreadyPaid += state.paidAmount;

    const item = {
      id: String(inv._id),
      instalmentNo: inv.instalmentNo,
      label: inv.label || `Instalment ${inv.instalmentNo}`,
      dueDate: inv.dueDate,
      amount: state.amount,
      discount: state.discount,
      netPrincipal: state.netPrincipal,
      paidAmount: state.paidAmount,
      principalDue: state.principalDue,
      fineDue: state.fineDue,
      totalDue: state.totalDue,
    };

    if (inv.dueDate < effectiveDate) {
      // Strictly overdue: remains due.
      toKeepOverdue.push(item);
    } else if (state.paidAmount === 0) {
      // Future / due-today unpaid invoice: cancel.
      toCancel.push(item);
      totalFutureCancelled += state.netPrincipal;
    } else {
      // Future / due-today part-paid invoice: close at paid amount.
      toCloseAtPaid.push(item);
      totalFutureClosedPaid += state.paidAmount;
    }
  }

  return {
    effectiveDate,
    toCancel,
    toCloseAtPaid,
    toKeepOverdue,
    totalAlreadyPaid,
    totalFutureCancelled,
    totalFutureClosedPaid,
  };
}

/**
 * Applies invoice transitions inside the transfer/promotion/withdrawal transaction.
 * Caller MUST hold `lockStudentForFee(studentId, session)` before calling!
 */
export async function applyEnrollmentFeeTransition({
  actorId,
  enrollmentId,
  effectiveDate,
  reason,
  session,
}) {
  const impact = await previewEnrollmentFeeImpact({ enrollmentId, effectiveDate, session });

  for (const item of impact.toCancel) {
    await Invoice.updateOne(
      { _id: item.id, status: { $in: ['pending', 'partial'] } },
      {
        $set: {
          status: 'cancelled',
          cancelReason: reason,
          fine: 0,
        },
      },
      { session }
    );
    await recordActivity({
      actorId,
      action: 'invoice.cancel',
      entity: 'invoices',
      entityId: item.id,
      before: { status: 'pending', paidAmount: 0 },
      after: { status: 'cancelled', cancelReason: reason },
      session,
    });
  }

  for (const item of impact.toCloseAtPaid) {
    const newDiscount = item.amount - item.paidAmount;
    await Invoice.updateOne(
      { _id: item.id, status: { $in: ['pending', 'partial'] } },
      {
        $set: {
          discount: newDiscount,
          discountReason: `Closed at paid amount: ${reason}`,
          status: 'paid',
          fine: 0,
          principalClearedDate: effectiveDate,
          closedAtPaidAmount: true,
        },
      },
      { session }
    );
    await recordActivity({
      actorId,
      action: 'invoice.close_at_paid',
      entity: 'invoices',
      entityId: item.id,
      before: { discount: item.discount, status: 'partial', paidAmount: item.paidAmount },
      after: {
        discount: newDiscount,
        status: 'paid',
        closedAtPaidAmount: true,
        paidAmount: item.paidAmount,
      },
      session,
    });
  }

  return impact;
}

/**
 * In-app notice to student and active linked parents for fee billing, payment, or reversal.
 * Never fails the main financial action.
 */
export async function notifyStudentAndParentsForFee({
  studentId,
  type,
  title,
  body,
  dedupeKey,
}) {
  const student = await User.findById(studentId)
    .select('_id name status studentProfile.parentIds')
    .lean();
  if (!student) return;

  const recipients = [{ id: student._id, link: '/student/fees' }];
  const parentIds = (student.studentProfile?.parentIds || []).map(String);
  if (parentIds.length > 0) {
    const parents = await User.find({
      _id: { $in: parentIds },
      role: 'parent',
      status: 'active',
    })
      .select('_id')
      .lean();
    for (const p of parents) {
      recipients.push({ id: p._id, link: '/parent/fees' });
    }
  }

  for (const r of recipients) {
    try {
      await notifyUserWithPrefs({
        userId: r.id,
        type,
        title,
        body,
        link: r.link,
        dedupeKey: dedupeKey ? `${dedupeKey}:u:${r.id}` : undefined,
        emailCategory: 'fees',
      });
    } catch {
      // Never break a committed fee transaction due to notification failure.
    }
  }
}

/**
 * Enforces strict fee read ownership:
 *  - admin: any student
 *  - student: self only
 *  - parent: linked child only
 *  - teacher: always 403 FORBIDDEN
 */
export async function assertStudentFeeAccess(actor, targetStudentId) {
  if (actor.role === 'teacher') {
    throw new AppError('Teachers do not have access to fee data.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (actor.role === 'admin' || actor.role === 'accountant') return;
  if (actor.role === 'student') {
    if (String(actor._id) !== String(targetStudentId)) {
      throw new AppError('You can only view your own fees.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return;
  }
  if (actor.role === 'parent') {
    const linked = await User.exists({
      _id: targetStudentId,
      role: 'student',
      'studentProfile.parentIds': actor._id,
    });
    if (!linked) {
      throw new AppError('You can only view fees for your linked children.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return;
  }
  throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
}

/**
 * Returns the set of student ObjectIds accessible to a student/parent actor.
 */
export async function getAllowedFeeStudentIds(actor) {
  if (actor.role === 'teacher') {
    throw new AppError('Teachers do not have access to fee data.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (actor.role === 'student') return [actor._id];
  if (actor.role === 'parent') {
    const kids = await User.find({
      role: 'student',
      'studentProfile.parentIds': actor._id,
    })
      .select('_id')
      .lean();
    return kids.map((k) => k._id);
  }
  if (actor.role === 'admin' || actor.role === 'accountant') return null;
  throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
}
