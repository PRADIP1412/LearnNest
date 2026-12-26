import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import {
  useInvoicesQuery,
  usePaymentsQuery,
  useResolveUnallocatedMutation,
} from '../api/useFees.js';

export function AdminUnallocatedPanel() {
  const { toast } = useToast();
  const query = usePaymentsQuery({ unallocatedOnly: true, limit: 50 });
  const resolveMutation = useResolveUnallocatedMutation();

  const [target, setTarget] = useState(null); // payment
  const [action, setAction] = useState('apply'); // 'apply' | 'refund'
  const [invoiceId, setInvoiceId] = useState('');
  const [refundRef, setRefundRef] = useState('');
  const [note, setNote] = useState('');

  const studentInvoicesQuery = useInvoicesQuery(
    { studentId: target?.studentId, limit: 50 },
    { enabled: Boolean(target && action === 'apply') }
  );

  const openInvoices = (studentInvoicesQuery.data?.invoices || []).filter(
    (inv) => inv.status !== 'cancelled' && inv.totalDue >= (target?.unallocatedAmount || 0)
  );

  const handleResolve = async (e) => {
    e.preventDefault();
    if (!target) return;
    try {
      await resolveMutation.mutateAsync({
        id: target.id,
        action,
        ...(action === 'apply' ? { invoiceId } : { refundRef: refundRef.trim() }),
        note: note.trim(),
      });
      setTarget(null);
      setInvoiceId('');
      setRefundRef('');
      setNote('');
      toast({
        tone: 'success',
        title: action === 'apply' ? 'Excess applied to invoice' : 'Marked as refunded',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not resolve', message: err?.message });
    }
  };

  if (query.isPending) return <Skeleton lines={4} />;
  if (query.isError) return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;

  const items = query.data?.payments || [];
  if (!items.length) {
    return (
      <EmptyState
        icon={CheckCircle2}
        title="No unallocated excess payments"
        description="Any captured online payment exceeding open invoices appears here for review."
      />
    );
  }

  return (
    <div className="space-y-3">
      <ul className="space-y-3 text-sm">
        {items.map((p) => (
          <li key={p.id} className="rounded-input border border-border bg-bg/50 p-3.5 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-text">
                  {p.studentName} · {p.receiptNo}
                </p>
                <p className="text-xs text-muted">
                  Captured {p.paidDate}: {formatPaise(p.amount)} · Unallocated excess:{' '}
                  <strong className="text-accent">{formatPaise(p.unallocatedAmount)}</strong>
                </p>
              </div>
              <Badge variant={p.unallocatedStatus === 'pending_review' ? 'accent' : p.unallocatedStatus === 'applied' ? 'success' : 'neutral'}>
                {p.unallocatedStatus === 'pending_review'
                  ? 'Pending Review'
                  : p.unallocatedStatus === 'applied'
                    ? 'Applied'
                    : 'Refunded'}
              </Badge>
            </div>

            {p.unallocatedResolutionNote && (
              <p className="text-xs text-muted">
                Note: {p.unallocatedResolutionNote}
                {p.unallocatedRefundRef ? ` · Ref: ${p.unallocatedRefundRef}` : ''}
              </p>
            )}

            {p.unallocatedStatus === 'pending_review' && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    setTarget(p);
                    setAction('apply');
                    setInvoiceId('');
                    setRefundRef('');
                    setNote('');
                  }}
                >
                  Apply to Invoice
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setTarget(p);
                    setAction('refund');
                    setInvoiceId('');
                    setRefundRef('');
                    setNote('');
                  }}
                >
                  Mark Refunded
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={action === 'apply' ? 'Apply excess to open invoice' : 'Mark excess refunded'}
        description="Never creates a second receipt. Once resolved, this cannot be undone or done again."
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>Cancel</Button>
            <Button
              type="submit"
              form="resolve-unalloc-form"
              loading={resolveMutation.isPending}
              disabled={action === 'apply' && !invoiceId}
            >
              Confirm
            </Button>
          </>
        }
      >
        <form id="resolve-unalloc-form" onSubmit={handleResolve} className="space-y-3">
          <p className="text-xs text-muted">
            Excess amount: <strong className="text-text">{formatPaise(target?.unallocatedAmount || 0)}</strong>
          </p>
          {action === 'apply' ? (
            <Select
              label="Target open invoice (must have enough due)"
              required
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              options={[
                {
                  value: '',
                  label: openInvoices.length ? 'Select invoice...' : 'No invoice with enough due — mark refunded instead',
                },
                ...openInvoices.map((i) => ({
                  value: i.id,
                  label: `#${i.instalmentNo} ${i.label} (${i.batchName}) — due ${formatPaise(i.totalDue)}`,
                })),
              ]}
            />
          ) : (
            <Input
              label="Refund reference ID"
              required
              placeholder="e.g. rfnd_..."
              value={refundRef}
              onChange={(e) => setRefundRef(e.target.value)}
            />
          )}
          <Textarea
            label="Resolution note (required)"
            required
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </form>
      </Modal>
    </div>
  );
}
