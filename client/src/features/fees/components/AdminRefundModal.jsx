import { useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Modal,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import {
  useInitiateRefundMutation,
  usePaymentRefundsQuery,
  usePreviewRefundMutation,
} from '../api/useFees.js';
import { generateIdempotencyKey, paiseToInputString, parseRupeesToPaise } from '../utils/moneyInput.js';

export function AdminRefundModal({ payment, onClose }) {
  const { toast } = useToast();
  const refundsQ = usePaymentRefundsQuery(payment?.id, { enabled: Boolean(payment?.id) });
  const previewMut = usePreviewRefundMutation();
  const initiateMut = useInitiateRefundMutation();

  const [scope, setScope] = useState('allocated');
  const [amountRupees, setAmountRupees] = useState('');
  const [reason, setReason] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [preview, setPreview] = useState(null);

  const summary = refundsQ.data?.summary;

  useEffect(() => {
    if (!payment) return;
    setIdempotencyKey(generateIdempotencyKey());
    setReason('');
    setPreview(null);
    if ((payment.unallocatedAmount || 0) > 0 && payment.unallocatedStatus === 'pending_review') {
      setScope('unallocated_only');
    } else {
      setScope('allocated');
    }
    setAmountRupees('');
  }, [payment]);

  useEffect(() => {
    if (!summary) return;
    const defaultPaise =
      scope === 'unallocated_only' ? summary.remainingExcess : summary.remainingAllocated;
    setAmountRupees(defaultPaise > 0 ? paiseToInputString(defaultPaise) : '');
    setPreview(null);
  }, [scope, summary?.remainingExcess, summary?.remainingAllocated]);

  if (!payment) return null;

  const maxPaise = summary
    ? scope === 'unallocated_only'
      ? summary.remainingExcess
      : summary.remainingAllocated
    : 0;

  const handlePreview = async () => {
    const amount = parseRupeesToPaise(amountRupees);
    if (!amount || amount < 100) {
      toast({ tone: 'error', title: 'Enter at least ₹1.00 (max 2 decimals).' });
      return;
    }
    try {
      const res = await previewMut.mutateAsync({ id: payment.id, amount, scope });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      toast({ tone: 'error', title: 'Cannot preview refund', message: err?.message });
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    if (reason.trim().length < 3) {
      toast({ tone: 'error', title: 'Enter a refund reason (at least 3 characters).' });
      return;
    }
    try {
      const res = await initiateMut.mutateAsync({
        id: payment.id,
        amount: preview.amount,
        scope: preview.scope,
        reason: reason.trim(),
        idempotencyKey,
      });
      if (res.uncertain) {
        toast({
          tone: 'warning',
          title: 'Awaiting Razorpay confirmation',
          message: res.message || 'Request timed out. Do NOT retry — use Check Status in Refunds tab.',
        });
      } else {
        toast({
          tone: 'success',
          title: res.duplicate ? 'Refund already initiated' : `Refund ${res.refund.status}`,
          message: `${formatPaise(res.refund.amount)} (${res.refund.scope === 'unallocated_only' ? 'excess' : 'allocated'}).`,
        });
      }
      onClose();
    } catch (err) {
      toast({ tone: 'error', title: 'Refund failed', message: err?.message });
    }
  };

  return (
    <Modal
      open={Boolean(payment)}
      onClose={onClose}
      title={`Razorpay Refund — ${payment.receiptNo || payment.orderId || 'Payment'}`}
      description="Test-mode gateway refund (admin only). Invoice balances update only after Razorpay confirms Processed."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {!preview ? (
            <Button
              leftIcon={RotateCcw}
              loading={previewMut.isPending}
              disabled={!summary || maxPaise < 100}
              onClick={handlePreview}
            >
              Preview Impact
            </Button>
          ) : (
            <Button
              variant="danger"
              loading={initiateMut.isPending}
              onClick={handleConfirm}
            >
              Confirm Refund ({formatPaise(preview.amount)})
            </Button>
          )}
        </>
      }
    >
      {refundsQ.isPending ? (
        <Skeleton lines={4} />
      ) : (
        <div className="space-y-4 text-sm">
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-input border border-border bg-bg/50 p-3 text-xs">
              <div>
                <span className="text-muted block">Captured</span>
                <strong className="text-text">{formatPaise(summary.paymentAmount)}</strong>
              </div>
              <div>
                <span className="text-muted block">Gateway Refunded</span>
                <strong className="text-danger">{formatPaise(summary.refundedAmount)}</strong>
              </div>
              <div>
                <span className="text-muted block">Gateway Pending</span>
                <strong className="text-accent">{formatPaise(summary.refundPendingAmount)}</strong>
              </div>
              <div>
                <span className="text-muted block">Manual Excess Ref.</span>
                <strong className="text-text">{formatPaise(summary.manualExcessRefunded)}</strong>
              </div>
            </div>
          )}

          {summary?.dashboardExternalAmount > 0 && (
            <div className="rounded-input border border-danger/40 bg-danger/10 p-2.5 text-xs text-text flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger mt-0.5" aria-hidden="true" />
              <span>
                Razorpay Dashboard refund detected ({formatPaise(summary.dashboardExternalAmount)}). Cap reduced to avoid double refunding.
              </span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Refund scope"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setPreview(null);
              }}
              options={[
                {
                  value: 'unallocated_only',
                  label: `Unallocated excess (max ${formatPaise(summary?.remainingExcess || 0)})`,
                },
                {
                  value: 'allocated',
                  label: `Allocated invoice money (max ${formatPaise(summary?.remainingAllocated || 0)})`,
                },
              ]}
            />
            <Input
              label={`Amount (₹, max ${formatPaise(maxPaise)})`}
              required
              value={amountRupees}
              onChange={(e) => {
                setAmountRupees(e.target.value);
                setPreview(null);
              }}
            />
          </div>

          <Textarea
            label="Reason (required)"
            required
            rows={2}
            placeholder="e.g. Duplicate payment / course withdrawal"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />

          {preview && (
            <div className="rounded-input border border-primary/35 bg-primary/5 p-3 space-y-2 text-xs">
              <p className="font-semibold text-text">
                Impact Preview — {preview.scope === 'unallocated_only' ? 'Unallocated excess only (no invoices changed)' : 'Invoices updated when Razorpay confirms Processed'}
              </p>
              {preview.scope === 'allocated' && preview.affectedInvoices?.length > 0 && (
                <ul className="space-y-1.5">
                  {preview.affectedInvoices.map((inv) => (
                    <li
                      key={inv.invoiceId}
                      className="rounded-input border border-border bg-surface p-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-medium text-text">
                          #{inv.instalmentNo} {inv.label}
                        </p>
                        <p className="text-muted">
                          Principal restored: {formatPaise(inv.principalRestored)} · Fine restored: {formatPaise(inv.fineRestored)}
                          {inv.fineDueAfter > 0 ? ` · Late fine after: ${formatPaise(inv.fineDueAfter)}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {inv.closedAtPaidAmount ? (
                          <Badge variant="neutral">Stays closed</Badge>
                        ) : inv.becomesDue ? (
                          <Badge variant="danger">Becomes {inv.statusAfter}</Badge>
                        ) : (
                          <Badge variant="success">{inv.statusAfter}</Badge>
                        )}
                        {inv.fineInvariantViolation && (
                          <Badge variant="danger">Fine conflict</Badge>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {preview.scope === 'unallocated_only' && (
                <p className="text-muted">
                  Manual excess status remains separate from gateway refunds so excess is never subtracted twice.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
