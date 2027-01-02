import mongoose from 'mongoose';
import { Enrollment } from '../../models/Enrollment.js';
import { FeePlan } from '../../models/FeePlan.js';
import { Invoice } from '../../models/Invoice.js';
import { Batch } from '../../models/Batch.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getTodayIST } from '../../utils/clock.js';
import { formatINR } from '../../utils/money.js';
import { escapeRegex } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  computeConcessionDistribution,
  computeInvoiceState,
  computeJoinedDueDate,
  getAllowedFeeStudentIds,
  lockStudentForFee,
  notifyStudentAndParentsForFee,
} from '../../services/fee.service.js';

function serializeInvoice(inv, { asOfDate, studentMap, batchMap, planMap, enrollmentMap, isAccountant = false }) {
  const state = computeInvoiceState(inv, asOfDate);
  const enrollment = enrollmentMap?.get(String(inv.enrollmentId));
  const batch = enrollment ? batchMap?.get(String(enrollment.batchId)) : null;
  const plan = planMap?.get(String(inv.planId));
  const student = studentMap?.get(String(inv.studentId));

  return {
    id: String(inv._id),
    studentId: String(inv.studentId),
    studentName: student?.name || '',
    ...(!isAccountant
      ? {
          studentUsername: student?.username || '',
          studentStatus: student?.status || '',
        }
      : {}),
    admissionNo: student?.studentProfile?.admissionNo || '',
    enrollmentId: String(inv.enrollmentId),
    enrollmentStatus: enrollment?.status || '',
    academicYear: enrollment?.academicYear || '',
    batchId: batch ? String(batch._id) : '',
    batchName: batch?.name || '',
    planId: String(inv.planId),
    planName: plan?.name || '',
    instalmentNo: inv.instalmentNo,
    label: inv.label || `Instalment ${inv.instalmentNo}`,
    dueDate: inv.dueDate,
    status: inv.status,
    displayStatus: state.displayStatus,
    amount: state.amount,
    discount: state.discount,
    discountReason: inv.discountReason || '',
    netPrincipal: state.netPrincipal,
    paidAmount: state.paidAmount,
    principalDue: state.principalDue,
    lateFinePerDay: inv.lateFinePerDay ?? 0,
    maxFine: inv.maxFine && inv.maxFine > 0 ? inv.maxFine : null,
    daysLate: state.daysLate,
    accruedFine: state.accruedFine,
    fineWaived: state.fineWaived,
    fineWaiveReason: inv.fineWaiveReason || '',
    finePaid: state.finePaid,
    fineDue: state.fineDue,
    totalDue: state.totalDue,
    isOverdue: state.isOverdue,
    fineInvariantViolation: state.fineInvariantViolation,
    principalClearedDate: inv.principalClearedDate || null,
    closedAtPaidAmount: Boolean(inv.closedAtPaidAmount),
    cancelReason: inv.cancelReason || '',
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  };
}

async function generateForEnrollment({ actorId, enrollmentId, feePlanId = null }) {
  const session = await mongoose.startSession();
  let result = { created: 0, skipped: 0, cancelledOld: 0, studentId: null, totalBilled: 0, planName: '' };

  try {
    await session.withTransaction(async () => {
      const enrollment = await Enrollment.findById(enrollmentId).session(session).lean();
      if (!enrollment) {
        throw new AppError('Enrollment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (enrollment.status !== 'active') {
        throw new AppError('Can only assign a fee plan or generate invoices for an active enrollment.', {
          statusCode: 409,
          code: 'ENROLLMENT_NOT_ACTIVE',
        });
      }

      await lockStudentForFee(enrollment.studentId, session);
      result.studentId = String(enrollment.studentId);

      const targetPlanId = feePlanId || (enrollment.feePlanId ? String(enrollment.feePlanId) : null);
      if (!targetPlanId) {
        throw new AppError('Select a fee plan for this enrollment.', {
          statusCode: 400,
          code: 'FEE_PLAN_REQUIRED',
        });
      }

      const plan = await FeePlan.findById(targetPlanId).session(session).lean();
      if (!plan) {
        throw new AppError('Fee plan not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (String(plan.batchId) !== String(enrollment.batchId)) {
        throw new AppError('Fee plan does not belong to this enrollment\'s batch.', {
          statusCode: 400,
          code: 'FEE_PLAN_BATCH_MISMATCH',
        });
      }
      if (plan.status !== 'active') {
        throw new AppError('Cannot assign an archived fee plan.', {
          statusCode: 400,
          code: 'FEE_PLAN_ARCHIVED',
        });
      }
      result.planName = plan.name;

      const isChangingPlan =
        enrollment.feePlanId && String(enrollment.feePlanId) !== String(plan._id);

      if (isChangingPlan) {
        // Refuse plan change once ANY money has been paid on this enrollment's invoices.
        const paidExists = await Invoice.exists({
          enrollmentId: enrollment._id,
          $or: [{ paidAmount: { $gt: 0 } }, { finePaid: { $gt: 0 } }],
        }).session(session);
        if (paidExists) {
          throw new AppError(
            'Cannot change fee plan after money has already been paid on this enrollment.',
            { statusCode: 409, code: 'FEE_PLAN_CHANGE_BLOCKED' }
          );
        }

        const cancelRes = await Invoice.updateMany(
          {
            enrollmentId: enrollment._id,
            planId: { $ne: plan._id },
            status: { $in: ['pending', 'partial'] },
          },
          {
            $set: {
              status: 'cancelled',
              cancelReason: 'Fee plan changed',
              fine: 0,
            },
          },
          { session }
        );
        result.cancelledOld = cancelRes.modifiedCount || 0;
      }

      if (!enrollment.feePlanId || isChangingPlan) {
        await Enrollment.updateOne(
          { _id: enrollment._id },
          { $set: { feePlanId: plan._id } },
          { session }
        );
      }

      // Idempotent generation: inspect existing NON-cancelled invoices only
      // (cancelled invoices never block regeneration!).
      const existingActive = await Invoice.find({
        enrollmentId: enrollment._id,
        planId: plan._id,
        status: { $ne: 'cancelled' },
      })
        .select('instalmentNo')
        .session(session)
        .lean();
      const existingNos = new Set(existingActive.map((i) => i.instalmentNo));

      const orderedInsts = [...(plan.instalments || [])].sort((a, b) => a.no - b.no);
      const discounts = computeConcessionDistribution(
        orderedInsts,
        enrollment.concessionPercent ?? 0
      );

      const toInsert = [];
      for (let i = 0; i < orderedInsts.length; i += 1) {
        const inst = orderedInsts[i];
        if (existingNos.has(inst.no)) {
          result.skipped += 1;
          continue;
        }
        const discount = discounts[i];
        const netPrincipal = inst.amount - discount;
        const dueDate = computeJoinedDueDate(inst.dueDate, enrollment.from);
        const isFullyWaived = netPrincipal === 0;
        result.totalBilled += netPrincipal;

        toInsert.push({
          studentId: enrollment.studentId,
          enrollmentId: enrollment._id,
          planId: plan._id,
          instalmentNo: inst.no,
          label: inst.label,
          amount: inst.amount,
          discount,
          discountReason:
            discount > 0 && (enrollment.concessionPercent ?? 0) > 0
              ? `Batch concession (${enrollment.concessionPercent}%)`
              : '',
          lateFinePerDay: plan.lateFinePerDay ?? 0,
          maxFine: plan.maxFine && plan.maxFine > 0 ? plan.maxFine : null,
          fine: 0,
          finePaid: 0,
          fineWaived: 0,
          paidAmount: 0,
          principalClearedDate: isFullyWaived ? enrollment.from : null,
          dueDate,
          status: isFullyWaived ? 'paid' : 'pending',
        });
      }

      if (toInsert.length > 0) {
        await Invoice.insertMany(toInsert, { session });
        result.created = toInsert.length;

        await recordActivity({
          actorId,
          action: isChangingPlan ? 'invoice.plan_change_generate' : 'invoice.generate',
          entity: 'enrollments',
          entityId: enrollment._id,
          after: {
            planId: String(plan._id),
            planName: plan.name,
            created: result.created,
            cancelledOld: result.cancelledOld,
            concessionPercent: enrollment.concessionPercent ?? 0,
            totalBilled: result.totalBilled,
          },
          session,
        });
      }
    });
  } finally {
    await session.endSession();
  }

  // Addition #11: In-app notice to student & active linked parents when fees are billed!
  if (result.created > 0 && result.studentId) {
    await notifyStudentAndParentsForFee({
      studentId: result.studentId,
      type: 'fee_billed',
      title: `Fees billed: ${result.planName}`,
      body: `${result.created} instalment(s) totalling ${formatINR(result.totalBilled)} have been generated.`,
      dedupeKey: `fee_billed:${enrollmentId}:${feePlanId || 'default'}:${result.created}:${getTodayIST()}`,
    });
  }

  return result;
}

export async function generateInvoices({ actorId, data }) {
  if (data.enrollmentId) {
    const res = await generateForEnrollment({
      actorId,
      enrollmentId: data.enrollmentId,
      feePlanId: data.feePlanId || null,
    });
    return {
      created: res.created,
      skipped: res.skipped,
      cancelledOld: res.cancelledOld,
      enrollmentsProcessed: 1,
      results: [{ enrollmentId: data.enrollmentId, ok: true, ...res }],
    };
  }

  // Bulk generate for active enrollments in a batch
  const filter = {
    batchId: new mongoose.Types.ObjectId(data.batchId),
    status: 'active',
  };
  if (!data.feePlanId) {
    filter.feePlanId = { $ne: null };
  }
  const enrollments = await Enrollment.find(filter).select('_id').lean();
  let created = 0;
  let skipped = 0;
  let cancelledOld = 0;
  const results = [];

  for (const enr of enrollments) {
    try {
      const r = await generateForEnrollment({
        actorId,
        enrollmentId: String(enr._id),
        feePlanId: data.feePlanId || null,
      });
      created += r.created;
      skipped += r.skipped;
      cancelledOld += r.cancelledOld;
      results.push({ enrollmentId: String(enr._id), ok: true, ...r });
    } catch (err) {
      results.push({
        enrollmentId: String(enr._id),
        ok: false,
        error: { code: err?.code || 'ERROR', message: err?.message || 'Failed' },
      });
    }
  }

  return {
    created,
    skipped,
    cancelledOld,
    enrollmentsProcessed: enrollments.length,
    results,
  };
}

export async function listInvoices({ actor, query = {} }) {
  const allowedStudentIds = await getAllowedFeeStudentIds(actor);
  const { page, limit, skip } = parsePagination(query);
  const todayIST = getTodayIST();
  const filter = {};

  if (allowedStudentIds !== null) {
    if (query.studentId) {
      const allowedSet = new Set(allowedStudentIds.map(String));
      if (!allowedSet.has(String(query.studentId))) {
        throw new AppError('You do not have access to this student\'s fees.', {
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

  if (query.enrollmentId) {
    filter.enrollmentId = new mongoose.Types.ObjectId(query.enrollmentId);
  }
  if (query.batchId) {
    const enrIds = await Enrollment.find({
      batchId: new mongoose.Types.ObjectId(query.batchId),
    })
      .distinct('_id');
    filter.enrollmentId = { $in: enrIds };
  }
  if (query.status) {
    filter.status = query.status;
  }
  if (query.overdueOnly) {
    filter.status = { $in: ['pending', 'partial'] };
    filter.dueDate = { $lt: todayIST };
  }

  const [rows, total, summaryDocs] = await Promise.all([
    Invoice.find(filter)
      .sort({ dueDate: 1, instalmentNo: 1, createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Invoice.countDocuments(filter),
    Invoice.find(filter).lean(),
  ]);

  const studentIds = [...new Set(rows.map((r) => String(r.studentId)))];
  const enrollmentIds = [...new Set(rows.map((r) => String(r.enrollmentId)))];
  const planIds = [...new Set(rows.map((r) => String(r.planId)))];

  const [students, enrollments, plans] = await Promise.all([
    studentIds.length
      ? User.find({ _id: { $in: studentIds } })
          .select('name username status studentProfile.admissionNo')
          .lean()
      : [],
    enrollmentIds.length
      ? Enrollment.find({ _id: { $in: enrollmentIds } })
          .select('batchId academicYear status')
          .lean()
      : [],
    planIds.length
      ? FeePlan.find({ _id: { $in: planIds } }).select('name').lean()
      : [],
  ]);

  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
  const batches = batchIds.length
    ? await Batch.find({ _id: { $in: batchIds } }).select('name academicYear').lean()
    : [];

  const isAccountant = actor?.role === 'accountant';
  const maps = {
    asOfDate: todayIST,
    studentMap: new Map(students.map((s) => [String(s._id), s])),
    enrollmentMap: new Map(enrollments.map((e) => [String(e._id), e])),
    planMap: new Map(plans.map((p) => [String(p._id), p])),
    batchMap: new Map(batches.map((b) => [String(b._id), b])),
    isAccountant,
  };

  let totalBilled = 0;
  let totalPaid = 0;
  let totalFinePaid = 0;
  let totalFineDue = 0;
  let totalPrincipalDue = 0;
  let totalOverdue = 0;

  for (const inv of summaryDocs) {
    if (inv.status === 'cancelled') continue;
    const st = computeInvoiceState(inv, todayIST);
    totalBilled += st.netPrincipal;
    totalPaid += st.paidAmount;
    totalFinePaid += st.finePaid;
    totalFineDue += st.fineDue;
    totalPrincipalDue += st.principalDue;
    if (st.isOverdue) totalOverdue += st.totalDue;
  }

  return {
    invoices: rows.map((inv) => serializeInvoice(inv, maps)),
    summary: {
      totalBilled,
      totalPaid,
      totalFinePaid,
      totalPrincipalDue,
      totalFineDue,
      totalDue: totalPrincipalDue + totalFineDue,
      totalOverdue,
    },
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

/**
 * Addition #8: Dynamically calculated defaulters (overdue principal OR unpaid fine),
 * INCLUDING inactive students, clearly marked with `studentStatus`.
 */
export async function listDefaulters(query = {}, { actor = null } = {}) {
  const isAccountant = actor?.role === 'accountant';
  const { page, limit, skip } = parsePagination(query);
  const todayIST = getTodayIST();

  const filter = {
    status: { $ne: 'cancelled' },
    dueDate: { $lt: todayIST },
  };
  if (query.batchId) {
    const enrIds = await Enrollment.find({
      batchId: new mongoose.Types.ObjectId(query.batchId),
    }).distinct('_id');
    filter.enrollmentId = { $in: enrIds };
  }

  const candidateInvoices = await Invoice.find(filter)
    .sort({ dueDate: 1, instalmentNo: 1 })
    .lean();

  const byStudent = new Map();
  for (const inv of candidateInvoices) {
    const st = computeInvoiceState(inv, todayIST);
    // Include overdue principal OR unpaid fine!
    if (st.principalDue === 0 && st.fineDue === 0) continue;

    const sid = String(inv.studentId);
    if (!byStudent.has(sid)) {
      byStudent.set(sid, {
        studentId: sid,
        enrollmentIds: new Set(),
        totalPrincipalDue: 0,
        totalFineDue: 0,
        totalDue: 0,
        overdueCount: 0,
        oldestDueDate: inv.dueDate,
        maxDaysOverdue: 0,
      });
    }
    const row = byStudent.get(sid);
    row.enrollmentIds.add(String(inv.enrollmentId));
    row.totalPrincipalDue += st.principalDue;
    row.totalFineDue += st.fineDue;
    row.totalDue += st.totalDue;
    row.overdueCount += 1;
    if (inv.dueDate < row.oldestDueDate) row.oldestDueDate = inv.dueDate;
    if (st.daysLate > row.maxDaysOverdue) row.maxDaysOverdue = st.daysLate;
  }

  let rows = [...byStudent.values()];
  if (query.minDaysOverdue !== undefined) {
    rows = rows.filter((r) => r.maxDaysOverdue >= query.minDaysOverdue);
  }

  const allStudentIds = rows.map((r) => r.studentId);
  const allEnrollmentIds = [...new Set(rows.flatMap((r) => [...r.enrollmentIds]))];

  const [students, enrollments] = await Promise.all([
    allStudentIds.length
      ? User.find({ _id: { $in: allStudentIds } })
          .select('name username status phone studentProfile.admissionNo')
          .lean()
      : [],
    allEnrollmentIds.length
      ? Enrollment.find({ _id: { $in: allEnrollmentIds } })
          .select('batchId academicYear status')
          .lean()
      : [],
  ]);

  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
  const batches = batchIds.length
    ? await Batch.find({ _id: { $in: batchIds } }).select('name academicYear').lean()
    : [];

  const studentMap = new Map(students.map((s) => [String(s._id), s]));
  const enrollmentMap = new Map(enrollments.map((e) => [String(e._id), e]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));

  let hydrated = rows.map((r) => {
    const s = studentMap.get(r.studentId);
    const batchNames = [
      ...new Set(
        [...r.enrollmentIds]
          .map((eid) => enrollmentMap.get(eid))
          .filter(Boolean)
          .map((e) => batchMap.get(String(e.batchId))?.name)
          .filter(Boolean)
      ),
    ];
    return {
      studentId: r.studentId,
      studentName: s?.name || '',
      admissionNo: s?.studentProfile?.admissionNo || '',
      ...(!isAccountant
        ? {
            studentUsername: s?.username || '',
            phone: s?.phone || '',
            studentStatus: s?.status || 'inactive',
          }
        : {}),
      batches: batchNames,
      overdueCount: r.overdueCount,
      oldestDueDate: r.oldestDueDate,
      maxDaysOverdue: r.maxDaysOverdue,
      totalPrincipalDue: r.totalPrincipalDue,
      totalFineDue: r.totalFineDue,
      totalDue: r.totalDue,
    };
  });

  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    hydrated = hydrated.filter(
      (r) =>
        rx.test(r.studentName) ||
        (!isAccountant && rx.test(r.studentUsername || '')) ||
        rx.test(r.admissionNo)
    );
  }

  hydrated.sort((a, b) => b.totalDue - a.totalDue || b.maxDaysOverdue - a.maxDaysOverdue);

  const total = hydrated.length;
  const paged = hydrated.slice(skip, skip + limit);

  return {
    defaulters: paged,
    summary: {
      defaulterCount: total,
      totalPrincipalDue: hydrated.reduce((s, r) => s + r.totalPrincipalDue, 0),
      totalFineDue: hydrated.reduce((s, r) => s + r.totalFineDue, 0),
      totalDue: hydrated.reduce((s, r) => s + r.totalDue, 0),
    },
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

/**
 * Addition #7: Admin "not billed" list — active enrollments without a fee plan.
 */
export async function listNotBilledEnrollments(query = {}, { actor = null } = {}) {
  const isAccountant = actor?.role === 'accountant';
  const { page, limit, skip } = parsePagination(query);
  const filter = {
    status: 'active',
    $or: [{ feePlanId: null }, { feePlanId: { $exists: false } }],
  };
  if (query.batchId) {
    filter.batchId = new mongoose.Types.ObjectId(query.batchId);
  }

  let rows = await Enrollment.find(filter)
    .populate('studentId', 'name username status studentProfile.admissionNo')
    .populate('batchId', 'name academicYear status')
    .sort({ from: -1, createdAt: -1 })
    .lean();

  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    rows = rows.filter((e) => {
      const s = e.studentId;
      return (
        rx.test(s?.name || '') ||
        rx.test(s?.username || '') ||
        rx.test(s?.studentProfile?.admissionNo || '')
      );
    });
  }

  const total = rows.length;
  const paged = rows.slice(skip, skip + limit).map((e) => ({
    enrollmentId: String(e._id),
    studentId: e.studentId ? String(e.studentId._id) : '',
    studentName: e.studentId?.name || '',
    admissionNo: e.studentId?.studentProfile?.admissionNo || '',
    ...(!isAccountant
      ? {
          studentUsername: e.studentId?.username || '',
          studentStatus: e.studentId?.status || '',
          concessionPercent: e.concessionPercent ?? 0,
        }
      : {}),
    batchId: e.batchId ? String(e.batchId._id) : '',
    batchName: e.batchId?.name || '',
    academicYear: e.academicYear,
    from: e.from,
  }));

  return {
    notBilled: paged,
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

/**
 * Extra discount or late fine waiver on an invoice (admin only, required reason).
 * Enforces Addition #10: fineWaived + finePaid never exceeds accruedFine.
 */
export async function updateInvoice({ actorId, invoiceId, data }) {
  const todayIST = getTodayIST();
  const session = await mongoose.startSession();
  let updated = null;

  try {
    await session.withTransaction(async () => {
      const pre = await Invoice.findById(invoiceId).session(session).lean();
      if (!pre) {
        throw new AppError('Invoice not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      await lockStudentForFee(pre.studentId, session);

      const inv = await Invoice.findById(invoiceId).session(session).lean();
      if (inv.status === 'cancelled') {
        throw new AppError('Cannot modify a cancelled invoice.', {
          statusCode: 400,
          code: 'INVOICE_CANCELLED',
        });
      }

      const currentState = computeInvoiceState(inv, todayIST);
      const updates = {};

      if (data.discount !== undefined) {
        if (inv.closedAtPaidAmount) {
          throw new AppError('Cannot change discount on an invoice closed at paid amount.', {
            statusCode: 400,
            code: 'INVOICE_CLOSED_AT_PAID',
          });
        }
        if (data.discount > inv.amount) {
          throw new AppError('Discount cannot exceed the instalment amount.', {
            statusCode: 400,
            code: 'DISCOUNT_EXCEEDS_AMOUNT',
          });
        }
        if (inv.amount - data.discount < inv.paidAmount) {
          throw new AppError(
            'Discount cannot reduce the net payable below the amount already paid.',
            { statusCode: 400, code: 'DISCOUNT_BELOW_PAID' }
          );
        }
        updates.discount = data.discount;
        updates.discountReason = data.discountReason;

        const newNetPrincipal = inv.amount - data.discount;
        if (newNetPrincipal === inv.paidAmount && inv.paidAmount >= 0 && !inv.principalClearedDate) {
          // Verify fine invariant before freezing fine stop date!
          if ((inv.fineWaived || 0) + (inv.finePaid || 0) > currentState.accruedFine) {
            throw new AppError(
              'Waived plus paid fine exceeds accrued fine. Stop and review fine records.',
              { statusCode: 409, code: 'FINE_INVARIANT_VIOLATION' }
            );
          }
          updates.principalClearedDate = todayIST;
        }
      }

      if (data.waiveFine !== undefined) {
        const nextWaived = (inv.fineWaived || 0) + data.waiveFine;
        // Addition #10: waived + paid fine must never exceed accrued fine!
        if (nextWaived + (inv.finePaid || 0) > currentState.accruedFine) {
          throw new AppError(
            `Cannot waive ${formatINR(data.waiveFine)}: waived (${formatINR(nextWaived)}) + paid fine (${formatINR(inv.finePaid || 0)}) would exceed accrued fine (${formatINR(currentState.accruedFine)}).`,
            {
              statusCode: 409,
              code: 'FINE_INVARIANT_VIOLATION',
              fields: {
                accruedFine: currentState.accruedFine,
                finePaid: inv.finePaid || 0,
                fineWaived: inv.fineWaived || 0,
                maxWaivable: currentState.fineDue,
              },
            }
          );
        }
        updates.fineWaived = nextWaived;
        updates.fineWaiveReason = data.fineWaiveReason;
      }

      const candidate = { ...inv, ...updates };
      const afterState = computeInvoiceState(candidate, todayIST);
      if (afterState.fineInvariantViolation) {
        throw new AppError(
          'Waived plus paid fine would exceed accrued fine after recalculation.',
          { statusCode: 409, code: 'FINE_INVARIANT_VIOLATION' }
        );
      }

      updates.fine = afterState.accruedFine;
      if (afterState.totalDue === 0) {
        updates.status = 'paid';
      } else if (afterState.paidAmount > 0 || afterState.finePaid > 0) {
        updates.status = 'partial';
      } else {
        updates.status = 'pending';
      }

      updated = await Invoice.findByIdAndUpdate(
        inv._id,
        { $set: updates },
        { returnDocument: 'after', session }
      ).lean();

      await recordActivity({
        actorId,
        action: data.waiveFine !== undefined ? 'invoice.waive_fine' : 'invoice.discount',
        entity: 'invoices',
        entityId: inv._id,
        before: {
          discount: inv.discount,
          fineWaived: inv.fineWaived,
          status: inv.status,
        },
        after: {
          discount: updated.discount,
          discountReason: updated.discountReason,
          fineWaived: updated.fineWaived,
          fineWaiveReason: updated.fineWaiveReason,
          status: updated.status,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  return serializeInvoice(updated, { asOfDate: todayIST });
}
