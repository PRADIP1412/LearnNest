import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
import { Invoice } from '../models/Invoice.js';
import { Enrollment } from '../models/Enrollment.js';
import { Batch } from '../models/Batch.js';
import { getTodayIST } from '../utils/clock.js';
import { computeInvoiceState, getFinancialYearCode } from './fee.service.js';

/**
 * Formula-injection safe CSV cell formatter (RFC-4180).
 * Prefixes cells starting with =, +, -, @, \t, or \r with a single quote.
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers = [], rows = []) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

function getFyRange(fyCode) {
  // 'FY2026-27' -> from '2026-04-01' to '2027-03-31'
  const match = /^FY(\d{4})-(\d{2})$/.exec(String(fyCode || '').trim());
  if (!match) return null;
  const startYear = Number(match[1]);
  return {
    fromDate: `${startYear}-04-01`,
    toDate: `${startYear + 1}-03-31`,
  };
}

function emptyBucket(key) {
  return {
    key,
    grossCollected: 0,
    allocatedCollected: 0,
    unallocatedCollected: 0,
    reversedAmount: 0,
    refundedAmount: 0,
    netCollected: 0,
    paymentCount: 0,
    reversalCount: 0,
    refundCount: 0,
  };
}

/**
 * Fee collection & outstanding reports strictly using IST `paidDate` boundaries.
 * - Reversals appear on their OWN `paidDate` (never altering earlier day/month/FY).
 * - Shows money received INCLUDING unallocated amounts separately so collections match Razorpay (Addition #4).
 */
export async function buildFeeReport({
  view = 'daily',
  fromDate,
  toDate,
  fy,
} = {}) {
  const todayIST = getTodayIST();

  if (view === 'outstanding_by_batch') {
    const [invoices, enrollments, batches] = await Promise.all([
      Invoice.find({ status: { $ne: 'cancelled' } }).lean(),
      Enrollment.find({}).select('_id batchId studentId').lean(),
      Batch.find({}).select('_id name academicYear status').lean(),
    ]);
    const enrMap = new Map(enrollments.map((e) => [String(e._id), e]));
    const batchMap = new Map(batches.map((b) => [String(b._id), b]));

    const grouped = new Map();
    for (const inv of invoices) {
      const st = computeInvoiceState(inv, todayIST);
      if (st.totalDue === 0) continue;
      const enr = enrMap.get(String(inv.enrollmentId));
      const bid = enr ? String(enr.batchId) : 'unknown';
      const batch = batchMap.get(bid);

      if (!grouped.has(bid)) {
        grouped.set(bid, {
          batchId: bid,
          batchName: batch?.name || 'Unknown batch',
          academicYear: batch?.academicYear || '',
          batchStatus: batch?.status || '',
          principalDue: 0,
          fineDue: 0,
          totalDue: 0,
          overdueCount: 0,
          students: new Set(),
        });
      }
      const g = grouped.get(bid);
      g.principalDue += st.principalDue;
      g.fineDue += st.fineDue;
      g.totalDue += st.totalDue;
      if (st.isOverdue) g.overdueCount += 1;
      g.students.add(String(inv.studentId));
    }

    const rows = [...grouped.values()]
      .map(({ students, ...rest }) => ({
        ...rest,
        studentCount: students.size,
      }))
      .sort((a, b) => b.totalDue - a.totalDue);

    return {
      view,
      asOfDate: todayIST,
      rows,
      totals: {
        principalDue: rows.reduce((s, r) => s + r.principalDue, 0),
        fineDue: rows.reduce((s, r) => s + r.fineDue, 0),
        totalDue: rows.reduce((s, r) => s + r.totalDue, 0),
        overdueCount: rows.reduce((s, r) => s + r.overdueCount, 0),
      },
    };
  }

  // Date window (IST YYYY-MM-DD)
  let start = fromDate;
  let end = toDate;
  if (fy) {
    const range = getFyRange(fy);
    if (range) {
      start = start || range.fromDate;
      end = end || range.toDate;
    }
  }

  const filter = {
    status: 'success',
    kind: { $in: ['payment', 'reversal'] },
  };
  if (start || end) {
    filter.paidDate = {};
    if (start) filter.paidDate.$gte = start;
    if (end) filter.paidDate.$lte = end;
  }

  const refundFilter = {
    status: 'processed',
    processedDate: { $ne: null },
  };
  if (start || end) {
    refundFilter.processedDate = {};
    if (start) refundFilter.processedDate.$gte = start;
    if (end) refundFilter.processedDate.$lte = end;
  }

  const [entries, refunds] = await Promise.all([
    Payment.find(filter)
      .select('kind amount unallocatedAmount allocations method paidDate')
      .sort({ paidDate: 1 })
      .lean(),
    Refund.find(refundFilter)
      .select('amount processedDate origin scope')
      .sort({ processedDate: 1 })
      .lean(),
  ]);

  const totals = emptyBucket('TOTAL');
  const buckets = new Map();

  for (const p of entries) {
    let key = p.paidDate;
    if (view === 'monthly') key = String(p.paidDate).slice(0, 7); // YYYY-MM
    else if (view === 'fy') key = getFinancialYearCode(p.paidDate);
    else if (view === 'by_method') key = p.method;

    if (!buckets.has(key)) buckets.set(key, emptyBucket(key));
    const b = buckets.get(key);

    if (p.kind === 'payment') {
      const amt = Number(p.amount) || 0;
      const unalloc = Number(p.unallocatedAmount) || 0;
      const alloc = Math.max(0, amt - unalloc);

      b.grossCollected += amt;
      b.allocatedCollected += alloc;
      b.unallocatedCollected += unalloc;
      b.netCollected += amt;
      b.paymentCount += 1;

      totals.grossCollected += amt;
      totals.allocatedCollected += alloc;
      totals.unallocatedCollected += unalloc;
      totals.netCollected += amt;
      totals.paymentCount += 1;
    } else {
      // Reversal recorded strictly on its own paidDate!
      const amt = Number(p.amount) || 0;
      b.reversedAmount += amt;
      b.netCollected -= amt;
      b.reversalCount += 1;

      totals.reversedAmount += amt;
      totals.netCollected -= amt;
      totals.reversalCount += 1;
    }
  }

  // Prompt 9.7 FE10: Processed Razorpay refunds appear strictly on their own `processedDate`
  // separate from bookkeeping reversals so collections always match Razorpay.
  for (const rf of refunds) {
    let key = rf.processedDate;
    if (view === 'monthly') key = String(rf.processedDate).slice(0, 7);
    else if (view === 'fy') key = getFinancialYearCode(rf.processedDate);
    else if (view === 'by_method') key = 'razorpay';

    if (!buckets.has(key)) buckets.set(key, emptyBucket(key));
    const b = buckets.get(key);
    const amt = Number(rf.amount) || 0;

    b.refundedAmount += amt;
    b.netCollected -= amt;
    b.refundCount += 1;

    totals.refundedAmount += amt;
    totals.netCollected -= amt;
    totals.refundCount += 1;
  }

  const rows = [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
  return {
    view,
    fromDate: start || null,
    toDate: end || null,
    fy: fy || null,
    rows,
    totals,
  };
}

export function feeReportToCsv(report) {
  if (report.view === 'outstanding_by_batch') {
    const headers = [
      'Batch',
      'Academic Year',
      'Status',
      'Students With Dues',
      'Overdue Invoices',
      'Principal Due (INR)',
      'Fine Due (INR)',
      'Total Due (INR)',
    ];
    const rows = report.rows.map((r) => [
      r.batchName,
      r.academicYear,
      r.batchStatus,
      r.studentCount,
      r.overdueCount,
      (r.principalDue / 100).toFixed(2),
      (r.fineDue / 100).toFixed(2),
      (r.totalDue / 100).toFixed(2),
    ]);
    return buildCsvDocument(headers, rows);
  }

  const headers = [
    'Period / Method',
    'Payments',
    'Reversals',
    'Refunds',
    'Allocated (INR)',
    'Unallocated (INR)',
    'Gross Collected (INR)',
    'Reversed (INR)',
    'Refunded (INR)',
    'Net Collected (INR)',
  ];
  const rows = report.rows.map((r) => [
    r.key,
    r.paymentCount,
    r.reversalCount,
    r.refundCount || 0,
    (r.allocatedCollected / 100).toFixed(2),
    (r.unallocatedCollected / 100).toFixed(2),
    (r.grossCollected / 100).toFixed(2),
    (r.reversedAmount / 100).toFixed(2),
    ((r.refundedAmount || 0) / 100).toFixed(2),
    (r.netCollected / 100).toFixed(2),
  ]);
  return buildCsvDocument(headers, rows);
}
