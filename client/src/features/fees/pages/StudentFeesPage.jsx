import { IndianRupee, Receipt } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { useInvoicesQuery, usePaymentsQuery } from '../api/useFees.js';
import { invoiceStatusMeta } from '../utils/moneyInput.js';

export default function StudentFeesPage() {
  const invoicesQuery = useInvoicesQuery({ limit: 100 });
  const paymentsQuery = usePaymentsQuery({ limit: 50 });

  if (invoicesQuery.isPending || paymentsQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (invoicesQuery.isError) {
    return <ErrorState message={invoicesQuery.error?.message} onRetry={() => invoicesQuery.refetch()} />;
  }

  const summary = invoicesQuery.data?.summary;
  const invoices = invoicesQuery.data?.invoices || [];
  const payments = paymentsQuery.data?.payments || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Fees"
        description="Your fee instalments, late fines, and payment receipts across current and earlier batches."
        badge={<Badge variant="success">Student</Badge>}
      />

      {summary && (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total billed" value={formatPaise(summary.totalBilled)} icon={IndianRupee} />
          <StatCard label="Paid" value={formatPaise(summary.totalPaid)} />
          <StatCard label="Late fine due" value={formatPaise(summary.totalFineDue)} />
          <StatCard label="Total due" value={formatPaise(summary.totalDue)} />
        </div>
      )}

      <Card title="Invoices">
        {invoices.length === 0 ? (
          <EmptyState icon={Receipt} title="No fee invoices yet" description="Your fee schedule will appear here once billed." />
        ) : (
          <ul className="space-y-3 text-sm">
            {invoices.map((inv) => {
              const st = invoiceStatusMeta(inv.displayStatus);
              return (
                <li key={inv.id} className="rounded-input border border-border bg-bg/50 p-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-text">
                        #{inv.instalmentNo} {inv.label} — {inv.batchName} ({inv.academicYear})
                      </p>
                      <p className="text-xs text-muted">Due: {inv.dueDate}</p>
                    </div>
                    <Badge variant={st.variant}>{st.label}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    <span>Net: <strong className="text-text">{formatPaise(inv.netPrincipal)}</strong></span>
                    <span>Paid: <strong className="text-success">{formatPaise(inv.paidAmount)}</strong></span>
                    {inv.fineDue > 0 && <span>Fine due: <strong className="text-danger">{formatPaise(inv.fineDue)}</strong></span>}
                    <span>Total due: <strong className={inv.totalDue > 0 ? 'text-danger' : 'text-text'}>{formatPaise(inv.totalDue)}</strong></span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Payment History">
        {payments.length === 0 ? (
          <EmptyState title="No payments recorded yet" />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">
                    {p.kind === 'reversal' ? 'Reversal Entry' : p.receiptNo}
                  </p>
                  <p className="text-xs text-muted">{p.paidDate} · {p.method.toUpperCase()}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={p.kind === 'reversal' ? 'font-medium text-danger' : 'font-medium text-success'}>
                    {p.kind === 'reversal' ? `−${formatPaise(p.amount)}` : formatPaise(p.amount)}
                  </span>
                  <Badge variant={p.kind === 'reversal' ? 'danger' : p.reversed ? 'neutral' : 'success'}>
                    {p.kind === 'reversal' ? 'Reversal' : p.reversed ? 'Reversed' : 'Paid'}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
