import { useState } from 'react';
import { Download } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { downloadSalarySlipPdf, useSalariesQuery } from '../api/useSalaries.js';

export default function TeacherSalaryPage() {
  const { toast } = useToast();
  const [page, setPage] = useState(1);
  const query = useSalariesQuery({ page, limit: 20 });
  const items = query.data?.salaries || [];
  const meta = query.data?.meta;

  const handleDownload = async (s) => {
    try {
      await downloadSalarySlipPdf(s.id, s.slipNo || s.month);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not download slip.' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Salary Slips"
        description="Your paid monthly salary records and downloadable slips."
      />

      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
      ) : query.isError ? (
        <ErrorState message="Could not load salary slips." onRetry={query.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No paid salary slips yet"
          description="Paid salary slips will appear here once finalized."
        />
      ) : (
        <div className="space-y-3">
          {items.map((s) => {
            const addSum = (s.additions || []).reduce((sum, a) => sum + a.amount, 0);
            const dedSum = (s.deductions || []).reduce((sum, d) => sum + d.amount, 0);
            return (
              <Card key={s.id} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-heading text-base font-semibold text-text">{s.month}</span>
                    <Badge variant="success">Paid</Badge>
                    {s.slipNo && <span className="text-xs text-muted">{s.slipNo}</span>}
                  </div>
                  <p className="text-sm text-text tabular-nums">
                    Net: <strong>{formatPaise(s.net)}</strong>
                    <span className="text-xs text-muted">
                      {' '}· Base {formatPaise(s.base)}
                      {addSum > 0 ? ` + ${formatPaise(addSum)}` : ''}
                      {dedSum > 0 ? ` − ${formatPaise(dedSum)}` : ''}
                    </span>
                  </p>
                  <p className="text-xs text-muted">
                    Paid on {s.paidDate || '—'} · {String(s.paidMethod || '').toUpperCase()}
                  </p>
                </div>
                <Button size="sm" variant="secondary" leftIcon={Download} onClick={() => handleDownload(s)}>
                  PDF Slip
                </Button>
              </Card>
            );
          })}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}
    </div>
  );
}
