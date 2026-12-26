import mongoose from 'mongoose';
import { FeePlan } from '../../models/FeePlan.js';
import { Batch } from '../../models/Batch.js';
import { Invoice } from '../../models/Invoice.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { escapeRegex } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';

function serializeFeePlan(plan, { invoiceCount = 0 } = {}) {
  const batch =
    plan.batchId && typeof plan.batchId === 'object' && plan.batchId.name
      ? {
          id: String(plan.batchId._id),
          name: plan.batchId.name,
          academicYear: plan.batchId.academicYear,
          status: plan.batchId.status,
        }
      : null;

  return {
    id: String(plan._id),
    batchId: batch ? batch.id : String(plan.batchId),
    batch,
    name: plan.name,
    total: plan.total,
    instalments: [...(plan.instalments || [])]
      .sort((a, b) => a.no - b.no)
      .map((i) => ({
        no: i.no,
        label: i.label,
        amount: i.amount,
        dueDate: i.dueDate,
      })),
    lateFinePerDay: plan.lateFinePerDay ?? 0,
    maxFine: plan.maxFine && plan.maxFine > 0 ? plan.maxFine : null,
    status: plan.status,
    isLocked: invoiceCount > 0,
    invoiceCount,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

export async function listFeePlans(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);
  if (query.status) filter.status = query.status;
  if (query.search) {
    filter.name = { $regex: escapeRegex(query.search), $options: 'i' };
  }

  const [rows, total] = await Promise.all([
    FeePlan.find(filter)
      .populate('batchId', 'name academicYear status')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    FeePlan.countDocuments(filter),
  ]);

  const planIds = rows.map((p) => p._id);
  const counts = planIds.length
    ? await Invoice.aggregate([
        { $match: { planId: { $in: planIds } } },
        { $group: { _id: '$planId', count: { $sum: 1 } } },
      ])
    : [];
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

  return {
    feePlans: rows.map((p) =>
      serializeFeePlan(p, { invoiceCount: countMap.get(String(p._id)) || 0 })
    ),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function createFeePlan({ actorId, data }) {
  const batch = await Batch.findById(data.batchId).select('_id name academicYear status').lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (batch.status !== 'active') {
    throw new AppError('Cannot create a fee plan for an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const sortedInstalments = [...data.instalments].sort((a, b) => a.no - b.no);

  let created;
  try {
    created = await FeePlan.create({
      batchId: batch._id,
      name: data.name.trim(),
      total: data.total,
      instalments: sortedInstalments,
      lateFinePerDay: data.lateFinePerDay ?? 0,
      maxFine: data.maxFine && data.maxFine > 0 ? data.maxFine : null,
      status: 'active',
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('A fee plan with this name already exists for this batch.', {
        statusCode: 409,
        code: 'DUPLICATE_FEE_PLAN',
      });
    }
    throw err;
  }

  await recordActivity({
    actorId,
    action: 'feePlan.create',
    entity: 'feePlans',
    entityId: created._id,
    after: {
      batchId: String(batch._id),
      name: created.name,
      total: created.total,
      instalmentCount: created.instalments.length,
      lateFinePerDay: created.lateFinePerDay,
      maxFine: created.maxFine,
    },
  });

  const populated = await FeePlan.findById(created._id)
    .populate('batchId', 'name academicYear status')
    .lean();
  return serializeFeePlan(populated, { invoiceCount: 0 });
}

export async function updateFeePlan({ actorId, feePlanId, data }) {
  const existing = await FeePlan.findById(feePlanId).lean();
  if (!existing) {
    throw new AppError('Fee plan not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const invoiceCount = await Invoice.countDocuments({ planId: existing._id });
  const touchesFinancials =
    data.name !== undefined ||
    data.total !== undefined ||
    data.instalments !== undefined ||
    data.lateFinePerDay !== undefined ||
    data.maxFine !== undefined;

  if (invoiceCount > 0 && touchesFinancials) {
    throw new AppError(
      'This fee plan already has generated invoices and is locked. Create a new plan or archive this one.',
      { statusCode: 409, code: 'FEE_PLAN_LOCKED' }
    );
  }

  const nextTotal = data.total ?? existing.total;
  const nextInstalments = data.instalments
    ? [...data.instalments].sort((a, b) => a.no - b.no)
    : existing.instalments;

  const instSum = nextInstalments.reduce((s, i) => s + i.amount, 0);
  if (instSum !== nextTotal) {
    throw new AppError(
      `Instalments total (${instSum} paise) must equal plan total (${nextTotal} paise).`,
      { statusCode: 400, code: 'INSTALMENT_SUM_MISMATCH' }
    );
  }

  const updates = {};
  if (data.name !== undefined) updates.name = data.name.trim();
  if (data.total !== undefined) updates.total = data.total;
  if (data.instalments !== undefined) updates.instalments = nextInstalments;
  if (data.lateFinePerDay !== undefined) updates.lateFinePerDay = data.lateFinePerDay;
  if (data.maxFine !== undefined) {
    updates.maxFine = data.maxFine && data.maxFine > 0 ? data.maxFine : null;
  }
  if (data.status !== undefined) updates.status = data.status;

  let updated;
  try {
    updated = await FeePlan.findByIdAndUpdate(
      existing._id,
      { $set: updates },
      { returnDocument: 'after' }
    )
      .populate('batchId', 'name academicYear status')
      .lean();
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('A fee plan with this name already exists for this batch.', {
        statusCode: 409,
        code: 'DUPLICATE_FEE_PLAN',
      });
    }
    throw err;
  }

  await recordActivity({
    actorId,
    action: data.status === 'archived' ? 'feePlan.archive' : 'feePlan.update',
    entity: 'feePlans',
    entityId: existing._id,
    before: {
      name: existing.name,
      total: existing.total,
      lateFinePerDay: existing.lateFinePerDay,
      maxFine: existing.maxFine,
      status: existing.status,
    },
    after: {
      name: updated.name,
      total: updated.total,
      lateFinePerDay: updated.lateFinePerDay,
      maxFine: updated.maxFine,
      status: updated.status,
    },
  });

  return serializeFeePlan(updated, { invoiceCount });
}
