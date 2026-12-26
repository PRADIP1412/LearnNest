import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { Skeleton } from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { useEnrollmentFeeImpactQuery } from '../api/useFees.js';

export function EnrollmentFeeImpactBox({ enrollmentId, date }) {
  const query = useEnrollmentFeeImpactQuery(enrollmentId, date, {
    enabled: Boolean(enrollmentId),
  });

  if (!enrollmentId) return null;
  if (query.isPending) return <Skeleton lines={2} />;
  if (query.isError) return null;

  const impact = query.data;
  const hasAny =
    impact.toCancel.length > 0 ||
    impact.toCloseAtPaid.length > 0 ||
    impact.toKeepOverdue.length > 0 ||
    impact.totalAlreadyPaid > 0;

  if (!hasAny) {
    return (
      <p className="rounded-input border border-border bg-bg/60 px-3 py-2 text-xs text-muted">
        No open fee invoices affected on this enrollment.
      </p>
    );
  }

  return (
    <div className="space-y-2 rounded-input border border-accent/40 bg-accent/10 p-3 text-xs">
      <p className="font-semibold text-text">Fee Impact Preview (as of {impact.effectiveDate})</p>
      <p className="text-muted">
        Already paid on open invoices:{' '}
        <strong className="text-text">{formatPaise(impact.totalAlreadyPaid)}</strong>
      </p>

      {impact.toCancel.length > 0 && (
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1 font-medium text-muted">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Will be cancelled ({impact.toCancel.length}):
          </p>
          <ul className="pl-5 space-y-0.5 text-text">
            {impact.toCancel.map((i) => (
              <li key={i.id}>
                #{i.instalmentNo} {i.label} — due {i.dueDate} ({formatPaise(i.netPrincipal)})
              </li>
            ))}
          </ul>
        </div>
      )}

      {impact.toCloseAtPaid.length > 0 && (
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1 font-medium text-success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Part-paid future invoices — will close at paid amount ({impact.toCloseAtPaid.length}):
          </p>
          <ul className="pl-5 space-y-0.5 text-text">
            {impact.toCloseAtPaid.map((i) => (
              <li key={i.id}>
                #{i.instalmentNo} {i.label} — closed at {formatPaise(i.paidAmount)} (was {formatPaise(i.netPrincipal)})
              </li>
            ))}
          </ul>
        </div>
      )}

      {impact.toKeepOverdue.length > 0 && (
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1 font-medium text-danger">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Overdue dues remaining open ({impact.toKeepOverdue.length}):
          </p>
          <ul className="pl-5 space-y-0.5 text-text">
            {impact.toKeepOverdue.map((i) => (
              <li key={i.id}>
                #{i.instalmentNo} {i.label} — due {i.dueDate} ({formatPaise(i.totalDue)} incl. fine)
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
