import { useState } from 'react';
import { AlertTriangle, RefreshCw, XCircle } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Modal,
  Pagination,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import {
  useCheckRefundStatusMutation,
  useMarkRefundFailedMutation,
  useRefundsQuery,
} from '../api/useFees.js';

function statusBadge(status) {
  if (status === 'processed') return <Badge variant="success">Processed</Badge>;
  if (status === 'failed') return <Badge variant="danger">Failed</Badge>;
  return <Badge variant="accent">Pending</Badge>;
}

export function AdminRefundsPanel() {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState('');
  const [originFilter, setOriginFilter] = useState('');
  const [page, setPage] = useState(1);

  const query = useRefundsQuery({
    status: statusFilter,
    origin: originFilter,
    page,
    limit: 20,
  });
  const checkMut = useCheckRefundStatusMutation();
  const failMut = useMarkRefundFailedMutation();

  const [failTarget, setFailTarget] = useState(null);
  const [failReason, setFailReason] = useState('');

  const handleCheck = async (rf) => {
    try {
      const res = await checkMut.mutateAsync(rf.id);
      if (res.found) {
        toast({
          tone: 'success',
          title: `Synced: ${res.refund.status}`,
          message: res.updated ? 'Refund status and balances updated.' : 'No change since last check.',
        });
      } else {
        toast({
          tone: 'warning',
          title: 'Not found on Razorpay yet',
          message: 'Do not retry blindly. Check again later, or mark failed after the 15-minute waiting period.',
        });
      }
    } catch (err) {
      toast({ tone: 'error', title: 'Status check failed', message: err?.message });
    }
  };

  const handleMarkFailed = async (e) => {
    e.preventDefault();
    if (!failTarget) return;
    try {
      const res = await failMut.mutateAsync({
        id: failTarget.id,
        confirm: true,
        reason: failReason.trim(),
      });
      setFailTarget(null);
      setFailReason('');
      if (res.foundAtLastCheck) {
        toast({
          tone: 'warning',
          title: 'Refund found at Razorpay',
          message: res.message || 'Synced from Razorpay instead of marking failed.',
        });
      } else {
        toast({
          tone: 'success',
          title: 'Marked as failed',
          message: 'Pending hold released.',
        });
      }
    } catch (err) {
      toast({ tone: 'error', title: 'Action refused', message: err?.message });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <div className="w-full sm:w-44">
          <Select
            aria-label="Filter refund status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'pending', label: 'Pending' },
              { value: 'processed', label: 'Processed' },
              { value: 'failed', label: 'Failed' },
            ]}
          />
        </div>
        <div className="w-full sm:w-48">
          <Select
            aria-label="Filter refund origin"
            value={originFilter}
            onChange={(e) => {
              setOriginFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All origins' },
              { value: 'app', label: 'LearnNest app' },
              { value: 'dashboard', label: 'Razorpay Dashboard' },
            ]}
          />
        </div>
      </div>

      {query.isPending ? (
        <Skeleton lines={4} />
      ) : query.isError ? (
        <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
      ) : (query.data?.refunds || []).length === 0 ? (
        <EmptyState
          title="No Razorpay refunds yet"
          description="Online test-mode refunds initiated from Payments or detected from Razorpay Dashboard appear here."
        />
      ) : (
        <>
          <ul className="space-y-3 text-sm">
            {query.data.refunds.map((rf) => (
              <li key={rf.id} className="rounded-input border border-border bg-bg/50 p-3.5 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-text">
                      {rf.studentName || 'Student'} · {rf.receiptNo || rf.razorpayPaymentId} ·{' '}
                      <span className="text-danger">{formatPaise(rf.amount)}</span>
                    </p>
                    <p className="text-xs text-muted break-words">
                      Scope: {rf.scope === 'unallocated_only' ? 'Excess only' : rf.scope}
                      {rf.razorpayRefundId ? ` · ${rf.razorpayRefundId}` : ` · Tag: ${rf.receiptTag}`}
                      {rf.processedDate ? ` · Processed ${rf.processedDate}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {statusBadge(rf.status)}
                    {rf.origin === 'dashboard' && <Badge variant="danger">Dashboard</Badge>}
                    {rf.uncertainTimeout && rf.status === 'pending' && <Badge variant="accent">Timed out</Badge>}
                    {rf.recoveredFromFailed && <Badge variant="accent">Recovered</Badge>}
                    {rf.needsManualReconcile && <Badge variant="danger">Needs reconcile</Badge>}
                  </div>
                </div>

                <p className="text-xs text-muted">{rf.reason}</p>

                {(rf.reconcileNote || rf.failureReason) && (
                  <p className="text-xs text-danger flex items-start gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{rf.reconcileNote || rf.failureReason}</span>
                  </p>
                )}

                {rf.origin === 'app' && rf.status === 'pending' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={RefreshCw}
                      loading={checkMut.isPending}
                      onClick={() => handleCheck(rf)}
                    >
                      Check status
                    </Button>
                    {rf.canMarkFailed && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger hover:bg-danger/10"
                        leftIcon={XCircle}
                        onClick={() => {
                          setFailReason('Timed out and confirmed absent on Razorpay');
                          setFailTarget(rf);
                        }}
                      >
                        Mark failed
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pagination meta={query.data.meta} onPageChange={setPage} />
        </>
      )}

      <Modal
        open={Boolean(failTarget)}
        onClose={() => setFailTarget(null)}
        title="Mark timed-out refund as failed?"
        description="We will perform one final check on Razorpay first. If Razorpay still shows no record, this releases the pending hold. If Razorpay later confirms Processed, LearnNest will still apply it automatically once."
        footer={
          <>
            <Button variant="secondary" onClick={() => setFailTarget(null)}>Cancel</Button>
            <Button type="submit" form="mark-fail-form" variant="danger" loading={failMut.isPending}>
              Confirm Mark Failed
            </Button>
          </>
        }
      >
        <form id="mark-fail-form" onSubmit={handleMarkFailed} className="space-y-3">
          <p className="text-xs text-muted">
            Amount: <strong className="text-text">{formatPaise(failTarget?.amount || 0)}</strong> · Tag:{' '}
            <strong className="text-text">{failTarget?.receiptTag}</strong>
          </p>
          <Textarea
            label="Reason (required)"
            required
            rows={2}
            value={failReason}
            onChange={(e) => setFailReason(e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
}
