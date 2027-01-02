import mongoose from 'mongoose';
import { Salary } from '../models/Salary.js';
import { User } from '../models/User.js';
import { Counter } from '../models/Counter.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { escapeCsvCell } from './feeReports.service.js';
import { recordActivity } from './activityLog.service.js';
import { getFinancialYearCode } from './fee.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { getInstituteSettings } from './settings.service.js';
import { buildSalarySlipPdfBuffer } from './salarySlipPdf.service.js';

const UTF8_BOM = '\uFEFF';
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function getCurrentMonthIST() {
  return getTodayIST().slice(0, 7);
}

function assertNotFutureMonth(month) {
  if (!MONTH_RE.test(String(month || ''))) {
    throw new AppError('Month must be a valid YYYY-MM value.', {
      statusCode: 400,
      code: 'INVALID_MONTH',
    });
  }
  if (month > getCurrentMonthIST()) {
    throw new AppError('Salary records cannot be created for future months.', {
      statusCode: 400,
      code: 'FUTURE_SALARY_MONTH',
    });
  }
}

function computeSalaryTotals({ base, additions = [], deductions = [] }) {
  const basePaise = Number(base);
  if (!Number.isInteger(basePaise) || basePaise < 0) {
    throw new AppError('Base salary must be a non-negative integer in paise.', {
      statusCode: 400,
      code: 'INVALID_SALARY_AMOUNT',
    });
  }

  const cleanAdds = (additions || []).map((item) => {
    const amt = Number(item.amount);
    const label = String(item.label || '').trim();
    if (!label || !Number.isInteger(amt) || amt <= 0) {
      throw new AppError('Each addition needs a label and positive integer amount in paise.', {
        statusCode: 400,
        code: 'INVALID_SALARY_ITEM',
      });
    }
    return { label, amount: amt };
  });

  const cleanDeds = (deductions || []).map((item) => {
    const amt = Number(item.amount);
    const label = String(item.label || '').trim();
    if (!label || !Number.isInteger(amt) || amt <= 0) {
      throw new AppError('Each deduction needs a label and positive integer amount in paise.', {
        statusCode: 400,
        code: 'INVALID_SALARY_ITEM',
      });
    }
    return { label, amount: amt };
  });

  const addTotal = cleanAdds.reduce((s, a) => s + a.amount, 0);
  const dedTotal = cleanDeds.reduce((s, d) => s + d.amount, 0);
  const net = basePaise + addTotal - dedTotal;

  if (!Number.isInteger(net) || net < 0) {
    throw new AppError('Net salary cannot be negative (deductions exceed base + additions).', {
      statusCode: 400,
      code: 'INVALID_SALARY_NET',
    });
  }

  return { base: basePaise, additions: cleanAdds, deductions: cleanDeds, net };
}

async function nextSalarySlipNo(paidDate) {
  const fy = getFinancialYearCode(paidDate);
  const key = `salary_slip:${fy}`;
  const doc = await Counter.findOneAndUpdate(
    { key },
    { $inc: { value: 1 } },
    { upsert: true, returnDocument: 'after' }
  ).lean();
  const padded = String(doc.value).padStart(4, '0');
  return `LN-SAL-${fy}-${padded}`;
}

function serializeSalary(doc, teacherMap = new Map(), actorMap = new Map()) {
  const t = teacherMap.get(String(doc.teacherId));
  const paidBy = doc.paidBy ? actorMap.get(String(doc.paidBy)) : null;
  const revBy = doc.reversedBy ? actorMap.get(String(doc.reversedBy)) : null;
  return {
    id: String(doc._id),
    teacherId: String(doc.teacherId),
    teacherName: t?.name || 'Teacher',
    teacherStatus: t?.status || 'inactive',
    month: doc.month,
    base: doc.base,
    additions: (doc.additions || []).map((a) => ({
      id: a._id ? String(a._id) : undefined,
      label: a.label,
      amount: a.amount,
    })),
    deductions: (doc.deductions || []).map((d) => ({
      id: d._id ? String(d._id) : undefined,
      label: d.label,
      amount: d.amount,
    })),
    net: doc.net,
    note: doc.note || '',
    status: doc.status,
    paidDate: doc.paidDate || null,
    paidAt: doc.paidAt || null,
    paidMethod: doc.paidMethod || null,
    paymentReference: doc.paymentReference || '',
    paidByName: paidBy?.name || '',
    slipNo: doc.slipNo || null,
    reversesSalaryId: doc.reversesSalaryId ? String(doc.reversesSalaryId) : null,
    reversedAt: doc.reversedAt || null,
    reversedByName: revBy?.name || '',
    reversalReason: doc.reversalReason || '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Minimal teacher picker for salary records (admin & accountant only).
 * Returns BOTH active & inactive teachers (Addition #6: allow last-month salary for inactive teacher).
 * Zero private contact details, DOB, address, qualification, or docs.
 */
export async function listSalaryTeachers({ actor }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const teachers = await User.find({ role: 'teacher' })
    .select('name status')
    .sort({ status: 1, name: 1 })
    .lean();
  return teachers.map((t) => ({
    id: String(t._id),
    name: t.name,
    status: t.status,
  }));
}

export async function listSalaries({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};

  if (actor.role === 'teacher') {
    // Strict: teachers see ONLY their own PAID salary records (never draft or reversed).
    filter.teacherId = actor._id;
    filter.status = 'paid';
  } else if (actor.role === 'admin' || actor.role === 'accountant') {
    if (query.teacherId) filter.teacherId = new mongoose.Types.ObjectId(query.teacherId);
    if (query.status) filter.status = query.status;
  } else {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  if (query.month) {
    filter.month = query.month;
  } else if (query.fromMonth || query.toMonth) {
    filter.month = {};
    if (query.fromMonth) filter.month.$gte = query.fromMonth;
    if (query.toMonth) filter.month.$lte = query.toMonth;
  }

  const [rows, total] = await Promise.all([
    Salary.find(filter).sort({ month: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    Salary.countDocuments(filter),
  ]);

  const teacherIds = [...new Set(rows.map((r) => String(r.teacherId)))];
  const actorIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.paidBy, r.reversedBy])
        .filter(Boolean)
        .map(String)
    ),
  ];

  const [teachers, actors] = await Promise.all([
    teacherIds.length
      ? User.find({ _id: { $in: teacherIds } }).select('name status').lean()
      : [],
    actorIds.length
      ? User.find({ _id: { $in: actorIds } }).select('name').lean()
      : [],
  ]);

  const tMap = new Map(teachers.map((t) => [String(t._id), t]));
  const aMap = new Map(actors.map((a) => [String(a._id), a]));

  return {
    salaries: rows.map((r) => serializeSalary(r, tMap, aMap)),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getSalaryById({ actor, salaryId }) {
  const doc = await Salary.findById(salaryId).lean();
  if (!doc) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (actor.role === 'teacher') {
    if (String(doc.teacherId) !== String(actor._id) || doc.status !== 'paid') {
      throw new AppError('You do not have access to this salary record.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const [teacher, actors] = await Promise.all([
    User.findById(doc.teacherId).select('name status').lean(),
    User.find({ _id: { $in: [doc.paidBy, doc.reversedBy].filter(Boolean) } })
      .select('name')
      .lean(),
  ]);
  const tMap = teacher ? new Map([[String(teacher._id), teacher]]) : new Map();
  const aMap = new Map(actors.map((a) => [String(a._id), a]));
  return serializeSalary(doc, tMap, aMap);
}

export async function createSalary({ actor, data }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  assertNotFutureMonth(data.month);

  // Addition #6: allow inactive teachers (for last-month salary); verify role === 'teacher'.
  const teacher = await User.findOne({ _id: data.teacherId, role: 'teacher' })
    .select('_id name status')
    .lean();
  if (!teacher) {
    throw new AppError('Teacher account not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const totals = computeSalaryTotals({
    base: data.base,
    additions: data.additions,
    deductions: data.deductions,
  });

  if (data.reversesSalaryId) {
    const prev = await Salary.findById(data.reversesSalaryId)
      .select('_id teacherId month status')
      .lean();
    if (!prev || prev.status !== 'reversed' || String(prev.teacherId) !== String(teacher._id)) {
      throw new AppError('Replacement must reference a reversed salary record of the same teacher.', {
        statusCode: 400,
        code: 'INVALID_REVERSAL_REF',
      });
    }
  }

  let created;
  try {
    created = await Salary.create({
      teacherId: teacher._id,
      month: data.month,
      ...totals,
      note: String(data.note || '').trim(),
      status: 'draft',
      ...(data.reversesSalaryId ? { reversesSalaryId: data.reversesSalaryId } : {}),
      createdBy: actor._id,
      updatedBy: actor._id,
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(
        `An active salary record already exists for ${teacher.name} for ${data.month}. Reverse a paid record before creating a replacement.`,
        { statusCode: 409, code: 'DUPLICATE_SALARY_RECORD' }
      );
    }
    throw err;
  }

  // Privacy: ZERO salary amounts in activityLogs!
  await recordActivity({
    actorId: actor._id,
    action: 'salary.create',
    entity: 'salaries',
    entityId: created._id,
    after: { teacherId: String(teacher._id), month: created.month, status: 'draft' },
  });

  return serializeSalary(created.toObject(), new Map([[String(teacher._id), teacher]]));
}

export async function updateSalaryDraft({ actor, salaryId, data }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const existing = await Salary.findById(salaryId).lean();
  if (!existing) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (existing.status !== 'draft') {
    throw new AppError('Only draft salary records can be edited. Reverse a paid record to correct it.', {
      statusCode: 409,
      code: 'SALARY_IMMUTABLE',
    });
  }

  const totals = computeSalaryTotals({
    base: data.base !== undefined ? data.base : existing.base,
    additions: data.additions !== undefined ? data.additions : existing.additions,
    deductions: data.deductions !== undefined ? data.deductions : existing.deductions,
  });

  const updated = await Salary.findOneAndUpdate(
    { _id: existing._id, status: 'draft' },
    {
      $set: {
        ...totals,
        note: data.note !== undefined ? String(data.note).trim() : existing.note,
        updatedBy: actor._id,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('This salary record is no longer a draft and cannot be edited.', {
      statusCode: 409,
      code: 'SALARY_IMMUTABLE',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'salary.update',
    entity: 'salaries',
    entityId: updated._id,
    after: { teacherId: String(updated.teacherId), month: updated.month, status: 'draft' },
  });

  const teacher = await User.findById(updated.teacherId).select('name status').lean();
  return serializeSalary(updated, teacher ? new Map([[String(teacher._id), teacher]]) : new Map());
}

export async function deleteSalaryDraft({ actor, salaryId }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const existing = await Salary.findById(salaryId).select('_id teacherId month status').lean();
  if (!existing) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (existing.status !== 'draft') {
    throw new AppError('Paid or reversed salary records cannot be deleted.', {
      statusCode: 409,
      code: 'SALARY_IMMUTABLE',
    });
  }
  const deleted = await Salary.findOneAndDelete({ _id: existing._id, status: 'draft' }).lean();
  if (!deleted) {
    throw new AppError('Salary record is no longer a draft and cannot be deleted.', {
      statusCode: 409,
      code: 'SALARY_IMMUTABLE',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'salary.delete_draft',
    entity: 'salaries',
    entityId: deleted._id,
    after: { teacherId: String(deleted.teacherId), month: deleted.month, status: 'deleted' },
  });
  return { id: String(deleted._id), deleted: true };
}

export async function markSalaryPaid({ actor, salaryId, data, headerIdempotencyKey }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const todayIST = getTodayIST();
  const paidDate = data.paidDate || todayIST;
  if (paidDate > todayIST) {
    throw new AppError('Paid date cannot be in the future.', {
      statusCode: 400,
      code: 'FUTURE_PAID_DATE',
    });
  }

  const idempotencyKey = String(headerIdempotencyKey || data.idempotencyKey || '').trim() || undefined;
  if (idempotencyKey) {
    const existingDup = await Salary.findOne({ payIdempotencyKey: idempotencyKey }).lean();
    if (existingDup) {
      const teacher = await User.findById(existingDup.teacherId).select('name status').lean();
      return {
        salary: serializeSalary(existingDup, teacher ? new Map([[String(teacher._id), teacher]]) : new Map()),
        duplicate: true,
      };
    }
  }

  const current = await Salary.findById(salaryId).select('_id status month teacherId').lean();
  if (!current) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (current.status === 'paid') {
    throw new AppError('This salary record has already been marked paid.', {
      statusCode: 409,
      code: 'SALARY_ALREADY_PAID',
    });
  }
  if (current.status === 'reversed') {
    throw new AppError('Reversed salary records cannot be paid. Create a new record instead.', {
      statusCode: 409,
      code: 'SALARY_IMMUTABLE',
    });
  }

  const now = getNow();
  const slipNo = await nextSalarySlipNo(paidDate);

  // Atomic conditional transition: draft -> paid (two concurrent clicks cannot both win!)
  const updated = await Salary.findOneAndUpdate(
    { _id: current._id, status: 'draft' },
    {
      $set: {
        status: 'paid',
        paidDate,
        paidAt: now,
        paidMethod: data.paidMethod,
        paymentReference: String(data.paymentReference || '').trim(),
        paidBy: actor._id,
        slipNo,
        updatedBy: actor._id,
        ...(idempotencyKey ? { payIdempotencyKey: idempotencyKey } : {}),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('This salary record was already paid or updated.', {
      statusCode: 409,
      code: 'SALARY_ALREADY_PAID',
    });
  }

  // Notification contains NO salary amount!
  await notifyUserWithPrefs({
    userId: updated.teacherId,
    type: 'salary_paid',
    title: `Salary slip ready: ${updated.month}`,
    body: `Your salary slip for ${updated.month} is now available to download.`,
    link: '/teacher/salary',
    dedupeKey: `salary_paid:${updated._id}`,
  }).catch(() => {});

  // Privacy: ZERO salary amounts in activityLogs!
  await recordActivity({
    actorId: actor._id,
    action: 'salary.pay',
    entity: 'salaries',
    entityId: updated._id,
    after: {
      teacherId: String(updated.teacherId),
      month: updated.month,
      status: 'paid',
      paidMethod: updated.paidMethod,
      paidDate: updated.paidDate,
      slipNo: updated.slipNo,
    },
  });

  const teacher = await User.findById(updated.teacherId).select('name status').lean();
  return {
    salary: serializeSalary(
      updated,
      teacher ? new Map([[String(teacher._id), teacher]]) : new Map(),
      new Map([[String(actor._id), actor]])
    ),
    duplicate: false,
  };
}

export async function reverseSalary({ actor, salaryId, reason }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) {
    throw new AppError('Please provide a reason for reversing this salary record.', {
      statusCode: 400,
      code: 'REASON_REQUIRED',
    });
  }

  const current = await Salary.findById(salaryId).select('_id status month teacherId').lean();
  if (!current) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (current.status === 'reversed') {
    throw new AppError('This salary record is already reversed.', {
      statusCode: 409,
      code: 'SALARY_ALREADY_REVERSED',
    });
  }
  if (current.status !== 'paid') {
    throw new AppError('Only paid salary records can be reversed. Edit or delete a draft instead.', {
      statusCode: 400,
      code: 'SALARY_NOT_PAID',
    });
  }

  const now = getNow();
  const updated = await Salary.findOneAndUpdate(
    { _id: current._id, status: 'paid' },
    {
      $set: {
        status: 'reversed',
        reversedAt: now,
        reversedBy: actor._id,
        reversalReason: cleanReason,
        updatedBy: actor._id,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('This salary record was already reversed.', {
      statusCode: 409,
      code: 'SALARY_ALREADY_REVERSED',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'salary.reverse',
    entity: 'salaries',
    entityId: updated._id,
    after: {
      teacherId: String(updated.teacherId),
      month: updated.month,
      status: 'reversed',
    },
  });

  const teacher = await User.findById(updated.teacherId).select('name status').lean();
  return serializeSalary(
    updated,
    teacher ? new Map([[String(teacher._id), teacher]]) : new Map(),
    new Map([[String(actor._id), actor]])
  );
}

export async function generateSalarySlipPdf({ actor, salaryId }) {
  const doc = await Salary.findById(salaryId).lean();
  if (!doc) {
    throw new AppError('Salary record not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (actor.role === 'teacher') {
    if (String(doc.teacherId) !== String(actor._id) || doc.status !== 'paid') {
      throw new AppError('You do not have access to this salary slip.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  if (doc.status === 'draft') {
    throw new AppError('Salary slip PDF is available only after a record is marked paid.', {
      statusCode: 400,
      code: 'SALARY_DRAFT_NO_SLIP',
    });
  }

  const [teacher, institute] = await Promise.all([
    User.findById(doc.teacherId).select('name').lean(),
    getInstituteSettings(),
  ]);

  const buffer = await buildSalarySlipPdfBuffer({ salary: doc, teacher, institute });
  const safeSlip = String(doc.slipNo || doc.month).replace(/[^a-zA-Z0-9_-]/g, '_');
  return { buffer, filename: `salary-slip-${safeSlip}.pdf` };
}

export async function exportSalariesCsv({ actor, query = {} }) {
  if (actor.role !== 'admin' && actor.role !== 'accountant') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const filter = {};
  if (query.teacherId) filter.teacherId = new mongoose.Types.ObjectId(query.teacherId);
  if (query.status) filter.status = query.status;
  if (query.month) {
    filter.month = query.month;
  } else if (query.fromMonth || query.toMonth) {
    filter.month = {};
    if (query.fromMonth) filter.month.$gte = query.fromMonth;
    if (query.toMonth) filter.month.$lte = query.toMonth;
  }

  const rows = await Salary.find(filter).sort({ month: -1, createdAt: -1 }).limit(5000).lean();
  const teacherIds = [...new Set(rows.map((r) => String(r.teacherId)))];
  const teachers = teacherIds.length
    ? await User.find({ _id: { $in: teacherIds } }).select('name status').lean()
    : [];
  const tMap = new Map(teachers.map((t) => [String(t._id), t]));

  const header = [
    'Slip No',
    'Month',
    'Teacher Name',
    'Teacher Status',
    'Status',
    'Base (INR)',
    'Additions (INR)',
    'Deductions (INR)',
    'Net (INR)',
    'Paid Date',
    'Method',
    'Reference',
    'Reversal Reason',
  ]
    .map(escapeCsvCell)
    .join(',');

  const fmt = (paise) => (Number(paise || 0) / 100).toFixed(2);
  const lines = rows.map((r) => {
    const t = tMap.get(String(r.teacherId));
    const addSum = (r.additions || []).reduce((s, a) => s + a.amount, 0);
    const dedSum = (r.deductions || []).reduce((s, d) => s + d.amount, 0);
    return [
      r.slipNo || '',
      r.month,
      t?.name || '',
      t?.status || '',
      r.status,
      fmt(r.base),
      fmt(addSum),
      fmt(dedSum),
      fmt(r.net),
      r.paidDate || '',
      r.paidMethod || '',
      r.paymentReference || '',
      r.reversalReason || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // Privacy: audit export metadata ONLY — zero salary totals/amounts logged!
  await recordActivity({
    actorId: actor._id,
    action: 'salary.export',
    entity: 'salaries',
    entityId: actor._id,
    after: { rowCount: rows.length, month: query.month || null, status: query.status || null },
  });

  return UTF8_BOM + [header, ...lines].join('\r\n');
}
