import { useState } from 'react';
import { Download } from 'lucide-react';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  StatCard,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { downloadFeeReportCsv, useFeeReportQuery } from '../api/useFees.js';

export function AdminFeeReportsPanel() {
  const { toast } = useToast();
  const [view, setView] = useState('daily');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [fy, setFy] = useState('');
  const [exporting, setExporting] = useState(false);

  const params = {
    view,
    ...(view !== 'outstanding_by_batch' ? { fromDate, toDate, fy } : {}),
  };
  const query = useFeeReportQuery(params);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await downloadFeeReportCsv(params);
    } catch (err) {
      toast({ tone: 'error', title: 'CSV export failed', message: err?.message });
    } finally {
      setExporting(false);
    }
  };

  const report = query.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-52">
          <Select
            label="Report view"
            value={view}
            onChange={(e) => setView(e.target.value)}
            options={[
              { value: 'daily', label: 'Daily collection' },
              { value: 'monthly', label: 'Monthly collection' },
              { value: 'fy', label: 'Financial year (Apr–Mar)' },
              { value: 'by_method', label: 'By payment method' },
              { value: 'outstanding_by_batch', label: 'Outstanding by batch' },
            ]}
          />
        </div>
        {view !== 'outstanding_by_batch' && (
          <>
            <div className="w-full sm:w-40">
              <Input label="From (IST)" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="w-full sm:w-40">
              <Input label="To (IST)" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
            <div className="w-full sm:w-36">
              <Input label="FY (optional)" placeholder="FY2026-27" value={fy} onChange={(e) => setFy(e.target.value)} />
            </div>
          </>
        )}
        <Button size="sm" variant="secondary" leftIcon={Download} loading={exporting} onClick={handleExportCsv}>
          Export CSV
        </Button>
      </div>

      {query.isPending ? (
        <Skeleton lines={4} />
      ) : query.isError ? (
        <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
      ) : report.rows.length === 0 ? (
        <EmptyState title="No data for selected period" description="Adjust date filters or switch views." />
      ) : view === 'outstanding_by_batch' ? (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Principal due" value={formatPaise(report.totals.principalDue)} />
            <StatCard label="Fine due" value={formatPaise(report.totals.fineDue)} />
            <StatCard label="Total due" value={formatPaise(report.totals.totalDue)} />
            <StatCard label="Overdue invoices" value={report.totals.overdueCount} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-sm">
              <thead className="bg-bg text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2">Batch</th>
                  <th className="px-3 py-2">Students</th>
                  <th className="px-3 py-2">Overdue</th>
                  <th className="px-3 py-2">Principal Due</th>
                  <th className="px-3 py-2">Fine Due</th>
                  <th className="px-3 py-2">Total Due</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.batchId} className="border-t border-border">
                    <td className="px-3 py-2.5 font-medium text-text">{r.batchName} ({r.academicYear})</td>
                    <td className="px-3 py-2.5 text-text">{r.studentCount}</td>
                    <td className="px-3 py-2.5 text-danger">{r.overdueCount}</td>
                    <td className="px-3 py-2.5 text-text">{formatPaise(r.principalDue)}</td>
                    <td className="px-3 py-2.5 text-text">{formatPaise(r.fineDue)}</td>
                    <td className="px-3 py-2.5 font-semibold text-danger">{formatPaise(r.totalDue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label="Gross collected" value={formatPaise(report.totals.grossCollected)} />
            <StatCard label="Unallocated excess" value={formatPaise(report.totals.unallocatedCollected)} />
            <StatCard label="Reversed" value={formatPaise(report.totals.reversedAmount)} />
            <StatCard label="Refunded" value={formatPaise(report.totals.refundedAmount || 0)} />
            <StatCard label="Net collected" value={formatPaise(report.totals.netCollected)} />
          </div>
          <p className="text-xs text-muted">
            Gross collected includes both allocated ({formatPaise(report.totals.allocatedCollected)}) and unallocated ({formatPaise(report.totals.unallocatedCollected)}) receipts so online totals match Razorpay. Reversals appear on their own date, and processed Razorpay refunds appear separately on their processed date.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-bg text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2">Period / Method</th>
                  <th className="px-3 py-2">Count</th>
                  <th className="px-3 py-2">Allocated</th>
                  <th className="px-3 py-2">Unallocated</th>
                  <th className="px-3 py-2">Gross</th>
                  <th className="px-3 py-2">Reversed</th>
                  <th className="px-3 py-2">Refunded</th>
                  <th className="px-3 py-2">Net</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.key} className="border-t border-border">
                    <td className="px-3 py-2.5 font-medium text-text">{r.key}</td>
                    <td className="px-3 py-2.5 text-muted">{r.paymentCount} pay / {r.reversalCount} rev / {r.refundCount || 0} ref</td>
                    <td className="px-3 py-2.5 text-text">{formatPaise(r.allocatedCollected)}</td>
                    <td className="px-3 py-2.5 text-accent">{formatPaise(r.unallocatedCollected)}</td>
                    <td className="px-3 py-2.5 text-text">{formatPaise(r.grossCollected)}</td>
                    <td className="px-3 py-2.5 text-danger">{formatPaise(r.reversedAmount)}</td>
                    <td className="px-3 py-2.5 text-danger">{formatPaise(r.refundedAmount || 0)}</td>
                    <td className="px-3 py-2.5 font-semibold text-success">{formatPaise(r.netCollected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
