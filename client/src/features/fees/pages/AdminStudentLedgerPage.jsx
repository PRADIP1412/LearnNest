import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  IndianRupee,
  Percent,
  Receipt,
  RotateCcw,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useEnrollmentsQuery } from '../../academics/api/useAcademics.js';
import { getTodayISTClient } from '../../schedule/utils/time.js';
import { useUserQuery } from '../../users/api/useUsers.js';
import {
  downloadReceiptPdf,
  useFeePlansQuery,
  useGenerateInvoicesMutation,
  useInvoicesQuery,
  usePaymentsQuery,
  usePreviewOfflinePaymentMutation,
  useRecordOfflinePaymentMutation,
  useReversePaymentMutation,
  useUpdateInvoiceMutation,
} from '../api/useFees.js';
import { AdminRefundModal } from '../components/AdminRefundModal.jsx';
import {
  generateIdempotencyKey,
  invoiceStatusMeta,
  paiseToInputString,
  parseRupeesToPaise,
} from '../utils/moneyInput.js';

export default function AdminStudentLedgerPage() {
  const { id: studentId } = useParams();
  const location = useLocation();
  const passedEnrollment = location.state?.notBilled || null;
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const feesBackPath = isAdmin ? '/admin/fees' : '/accountant/fees';
  const { toast } = useToast();
  const todayIST = getTodayISTClient();

  const studentQuery = useUserQuery(studentId, { enabled: isAdmin });
  const enrollmentsQuery = useEnrollmentsQuery({ studentId, limit: 20 }, { enabled: isAdmin });
  const invoicesQuery = useInvoicesQuery({ studentId, limit: 100 });
  const paymentsQuery = usePaymentsQuery({ studentId, limit: 50 });

  const activeEnrollment = isAdmin
    ? (enrollmentsQuery.data?.enrollments || []).find((e) => e.status === 'active')
    : passedEnrollment
      ? {
          id: passedEnrollment.enrollmentId,
          batchId: passedEnrollment.batchId,
          batch: { name: passedEnrollment.batchName },
          academicYear: passedEnrollment.academicYear,
          feePlanId: '',
        }
      : null;
  const plansQuery = useFeePlansQuery(
    { batchId: activeEnrollment?.batchId, status: 'active', limit: 50 },
    { enabled: Boolean(activeEnrollment?.batchId) }
  );

  const generateInv = useGenerateInvoicesMutation();
  const updateInv = useUpdateInvoiceMutation();
  const previewPay = usePreviewOfflinePaymentMutation();
  const recordPay = useRecordOfflinePaymentMutation();
  const reversePay = useReversePaymentMutation();

  const [selectedPlanId, setSelectedPlanId] = useState('');

  // Discount / waive modal
  const [editInv, setEditInv] = useState(null); // { inv, mode: 'discount'|'waive' }
  const [adjRupees, setAdjRupees] = useState('');
  const [adjReason, setAdjReason] = useState('');

  // Offline payment modal with live allocation preview
  const [payOpen, setPayOpen] = useState(false);
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [payDate, setPayDate] = useState(todayIST);
  const [payNote, setPayNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [preview, setPreview] = useState(null);

  // Reverse modal
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');

  // Razorpay refund modal (admin only)
  const [refundTarget, setRefundTarget] = useState(null);

  const student = isAdmin
    ? studentQuery.data
    : invoicesQuery.data?.invoices?.[0]
      ? {
          name: invoicesQuery.data.invoices[0].studentName,
          studentProfile: { admissionNo: invoicesQuery.data.invoices[0].admissionNo },
        }
      : paymentsQuery.data?.payments?.[0]
        ? {
            name: paymentsQuery.data.payments[0].studentName,
            studentProfile: { admissionNo: paymentsQuery.data.payments[0].admissionNo },
          }
        : { name: 'Student', studentProfile: { admissionNo: '' } };
  const summary = invoicesQuery.data?.summary;
  const invoices = invoicesQuery.data?.invoices || [];
  const payments = paymentsQuery.data?.payments || [];
  const availablePlans = plansQuery.data?.feePlans || [];

  const handleAssignGenerate = async () => {
    const planId = selectedPlanId || activeEnrollment?.feePlanId;
    if (!activeEnrollment || !planId) return;
    try {
      const res = await generateInv.mutateAsync({
        enrollmentId: activeEnrollment.id,
        feePlanId: planId,
      });
      toast({
        tone: 'success',
        title: 'Invoices generated',
        message: `${res.created} created, ${res.skipped} already existed${res.cancelledOld ? `, ${res.cancelledOld} old cancelled` : ''}.`,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Cannot generate invoices', message: err?.message });
    }
  };

  const handleAdjustSubmit = async (e) => {
    e.preventDefault();
    if (!editInv) return;
    const { inv, mode } = editInv;
    const paise = parseRupeesToPaise(adjRupees, { allowZero: mode === 'discount' });
    if (paise === null) {
      toast({ tone: 'error', title: 'Invalid rupee amount' });
      return;
    }
    try {
      if (mode === 'discount') {
        await updateInv.mutateAsync({
          id: inv.id,
          discount: paise,
          discountReason: adjReason.trim(),
        });
        toast({ tone: 'success', title: 'Discount updated' });
      } else {
        await updateInv.mutateAsync({
          id: inv.id,
          waiveFine: paise,
          fineWaiveReason: adjReason.trim(),
        });
        toast({ tone: 'success', title: 'Late fine waived' });
      }
      setEditInv(null);
    } catch (err) {
      toast({ tone: 'error', title: 'Adjustment failed', message: err?.message });
    }
  };

  const openPayModal = () => {
    setPayAmountRupees(summary?.totalDue ? paiseToInputString(summary.totalDue) : '');
    setPayMethod('cash');
    setPayDate(todayIST);
    setPayNote('');
    setIdempotencyKey(generateIdempotencyKey());
    setPreview(null);
    setPayOpen(true);
  };

  const handlePreview = async () => {
    const amount = parseRupeesToPaise(payAmountRupees);
    if (!amount) {
      toast({ tone: 'error', title: 'Enter a valid payment amount (max 2 decimals).' });
      return;
    }
    try {
      const res = await previewPay.mutateAsync({
        studentId,
        amount,
        paidDate: payDate,
      });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      toast({ tone: 'error', title: 'Preview failed', message: err?.message });
    }
  };

  const handleConfirmPayment = async () => {
    if (!preview) return;
    const amount = parseRupeesToPaise(payAmountRupees);
    if (!amount) return;
    try {
      const res = await recordPay.mutateAsync({
        studentId,
        amount,
        method: payMethod,
        paidDate: payDate,
        note: payNote.trim(),
        idempotencyKey,
        expectedAllocationToken: preview.allocationToken,
      });
      setPayOpen(false);
      setPreview(null);
      toast({
        tone: 'success',
        title: res.duplicate ? 'Already recorded' : `Payment saved (${res.payment.receiptNo})`,
        message: `${formatPaise(res.payment.amount)} via ${res.payment.method.toUpperCase()}.`,
      });
    } catch (err) {
      // Addition #3: show fresh allocation preview immediately on 409 ALLOCATION_CHANGED!
      if (err?.code === 'ALLOCATION_CHANGED' && err?.fields?.preview) {
        setPreview(err.fields.preview);
        toast({
          tone: 'warning',
          title: 'Balances changed',
          message: 'Review the updated allocation preview and confirm again.',
        });
        return;
      }
      toast({ tone: 'error', title: 'Payment failed', message: err?.message });
    }
  };

  const handleReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      await reversePay.mutateAsync({ id: reverseTarget.id, reason: reverseReason.trim() });
      setReverseTarget(null);
      setReverseReason('');
      toast({ tone: 'success', title: 'Payment reversed' });
    } catch (err) {
      toast({ tone: 'error', title: 'Reversal failed', message: err?.message });
    }
  };

  if (studentQuery.isPending || invoicesQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="h-32 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }

  if (isAdmin && (studentQuery.isError || !student)) {
    return <ErrorState message={studentQuery.error?.message || 'Student not found'} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Link to={feesBackPath} className="inline-flex items-center gap-1 hover:text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Fees
        </Link>
      </div>

      <PageHeader
        title={`${student.name} — Fee Ledger`}
        description={`${student.studentProfile?.admissionNo || (isAdmin ? student.username : '—')} · All invoices and payments across current and earlier batches.`}
        badge={
          isAdmin ? (
            student.status === 'inactive' ? (
              <Badge variant="danger">Inactive</Badge>
            ) : (
              <Badge variant="success">Active</Badge>
            )
          ) : null
        }
        actions={
          <Button leftIcon={IndianRupee} disabled={!summary?.totalDue} onClick={openPayModal}>
            Record Payment
          </Button>
        }
      />

      {summary && (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Net billed" value={formatPaise(summary.totalBilled)} />
          <StatCard label="Principal paid" value={formatPaise(summary.totalPaid)} />
          <StatCard label="Late fine due" value={formatPaise(summary.totalFineDue)} />
          <StatCard label="Total due" value={formatPaise(summary.totalDue)} />
        </div>
      )}

      {/* Assign / Change Fee Plan on active enrollment */}
      {activeEnrollment && (
        <Card
          title="Active Batch Fee Plan"
          description={
            isAdmin
              ? `Batch: ${activeEnrollment.batch?.name} (${activeEnrollment.academicYear}) · Concession: ${activeEnrollment.concessionPercent}%`
              : `Batch: ${activeEnrollment.batch?.name} (${activeEnrollment.academicYear})`
          }
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-72">
              <Select
                label="Fee plan"
                value={selectedPlanId || activeEnrollment.feePlanId || ''}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                options={[
                  { value: '', label: availablePlans.length ? 'Select fee plan...' : 'No active plans for this batch' },
                  ...availablePlans.map((p) => ({ value: p.id, label: `${p.name} (${formatPaise(p.total)})` })),
                ]}
              />
            </div>
            <Button
              loading={generateInv.isPending}
              disabled={!(selectedPlanId || activeEnrollment.feePlanId)}
              onClick={handleAssignGenerate}
            >
              {activeEnrollment.feePlanId ? 'Generate / Change Plan' : 'Assign & Generate Invoices'}
            </Button>
          </div>
        </Card>
      )}

      {/* Invoices */}
      <Card title="Invoices (All Batches)">
        {invoices.length === 0 ? (
          <EmptyState icon={Receipt} title="No invoices yet" description="Assign a fee plan above to generate instalments." />
        ) : (
          <ul className="space-y-3">
            {invoices.map((inv) => {
              const st = invoiceStatusMeta(inv.displayStatus);
              return (
                <li key={inv.id} className="rounded-input border border-border bg-bg/50 p-3.5 text-sm space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-text">
                        #{inv.instalmentNo} {inv.label} — {inv.batchName} ({inv.academicYear})
                      </p>
                      <p className="text-xs text-muted">
                        Due: {inv.dueDate} · Plan: {inv.planName}
                        {inv.daysLate > 0 && inv.principalDue > 0 ? ` · ${inv.daysLate}d overdue` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant={st.variant}>{st.label}</Badge>
                      {inv.closedAtPaidAmount && <Badge variant="neutral">Closed at paid</Badge>}
                      {inv.fineInvariantViolation && <Badge variant="danger">Fine mismatch</Badge>}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div><span className="text-muted">Gross:</span> <strong className="text-text">{formatPaise(inv.amount)}</strong></div>
                    <div><span className="text-muted">Discount:</span> <strong className="text-text">{formatPaise(inv.discount)}</strong></div>
                    <div><span className="text-muted">Paid:</span> <strong className="text-success">{formatPaise(inv.paidAmount)}</strong></div>
                    <div><span className="text-muted">Due (incl. fine):</span> <strong className={inv.totalDue > 0 ? 'text-danger' : 'text-text'}>{formatPaise(inv.totalDue)}</strong></div>
                  </div>
                  {(inv.fineDue > 0 || inv.fineWaived > 0 || inv.finePaid > 0) && (
                    <p className="text-xs text-muted">
                      Fine accrued: {formatPaise(inv.accruedFine)} · Paid: {formatPaise(inv.finePaid)} · Waived: {formatPaise(inv.fineWaived)} · Due: {formatPaise(inv.fineDue)}
                    </p>
                  )}
                  {(inv.discountReason || inv.cancelReason || inv.fineWaiveReason) && (
                    <p className="text-xs text-muted">
                      {[inv.discountReason, inv.fineWaiveReason, inv.cancelReason].filter(Boolean).join(' · ')}
                    </p>
                  )}

                  {isAdmin && inv.status !== 'cancelled' && !inv.closedAtPaidAmount && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        leftIcon={Percent}
                        onClick={() => {
                          setAdjRupees(paiseToInputString(inv.discount));
                          setAdjReason('');
                          setEditInv({ inv, mode: 'discount' });
                        }}
                      >
                        Discount
                      </Button>
                      {inv.fineDue > 0 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setAdjRupees(paiseToInputString(inv.fineDue));
                            setAdjReason('');
                            setEditInv({ inv, mode: 'waive' });
                          }}
                        >
                          Waive Fine
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Payments & Reversals */}
      <Card title="Payment & Reversal History">
        {payments.length === 0 ? (
          <EmptyState title="No payments recorded yet" />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">
                    {p.kind === 'reversal' ? 'Reversal Entry' : p.receiptNo}{' '}
                    <span className={p.kind === 'reversal' ? 'text-danger' : 'text-success'}>
                      {p.kind === 'reversal' ? `−${formatPaise(p.amount)}` : formatPaise(p.amount)}
                    </span>
                  </p>
                  <p className="text-xs text-muted">
                    {p.paidDate} · {p.method.toUpperCase()}
                    {p.note ? ` · ${p.note}` : ''}
                    {p.reversed && p.reversalReason ? ` · Reversed: ${p.reversalReason}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {p.kind === 'payment' && p.status === 'success' && (
                    <Button size="sm" variant="secondary" leftIcon={Download} onClick={() => downloadReceiptPdf(p.id, p.receiptNo || 'receipt')}>
                      PDF
                    </Button>
                  )}
                  {p.kind === 'reversal' ? (
                    <Badge variant="danger">Reversal</Badge>
                  ) : p.status === 'created' ? (
                    <Badge variant="accent">Pending</Badge>
                  ) : p.status === 'failed' ? (
                    <Badge variant="danger">Failed</Badge>
                  ) : p.reversed ? (
                    <Badge variant="neutral">Reversed</Badge>
                  ) : (
                    <>
                      <Badge variant="success">Paid</Badge>
                      {isAdmin && p.method === 'razorpay' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={RotateCcw}
                          onClick={() => setRefundTarget(p)}
                        >
                          Refund
                        </Button>
                      )}
                      {isAdmin && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger hover:bg-danger/10"
                          leftIcon={RotateCcw}
                          onClick={() => {
                            setReverseReason('');
                            setReverseTarget(p);
                          }}
                        >
                          Reverse
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Offline Payment Modal with Allocation Preview */}
      <Modal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title="Record Offline Payment"
        description="Allocates oldest-first, clearing late fine before principal. Backdated payments calculate fine as of that date."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
            {!preview ? (
              <Button loading={previewPay.isPending} onClick={handlePreview}>Preview Allocation</Button>
            ) : (
              <Button loading={recordPay.isPending} onClick={handleConfirmPayment}>Confirm &amp; Record</Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              label="Amount (₹)"
              required
              value={payAmountRupees}
              onChange={(e) => {
                setPayAmountRupees(e.target.value);
                setPreview(null);
              }}
            />
            <Select
              label="Method"
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'upi', label: 'UPI' },
                { value: 'bank', label: 'Bank Transfer' },
              ]}
            />
            <Input
              label="Payment date (IST)"
              type="date"
              max={todayIST}
              value={payDate}
              onChange={(e) => {
                setPayDate(e.target.value);
                setPreview(null);
              }}
            />
          </div>
          <Input
            label="Note (optional)"
            placeholder="e.g. Paid at front desk / UPI ref"
            value={payNote}
            onChange={(e) => setPayNote(e.target.value)}
          />

          {preview && (
            <div className="rounded-input border border-primary/35 bg-primary/5 p-3 space-y-2 text-xs">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-semibold text-text">Allocation Preview (as of {preview.paidDate})</span>
                <span className="text-muted">
                  Fine: <strong className="text-text">{formatPaise(preview.totalFineAllocated)}</strong> · Principal:{' '}
                  <strong className="text-text">{formatPaise(preview.totalPrincipalAllocated)}</strong>
                </span>
              </div>
              <ul className="space-y-1.5">
                {preview.allocations.map((a) => (
                  <li key={a.invoiceId} className="rounded-input border border-border bg-surface px-3 py-2 flex flex-wrap justify-between gap-2">
                    <span className="font-medium text-text">#{a.instalmentNo} {a.label} (due {a.dueDate})</span>
                    <span className="text-muted">
                      Fine {formatPaise(a.fine)} + Principal {formatPaise(a.amount)} → <strong className="text-text">{a.statusAfter}</strong>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>

      {/* Discount / Fine Waive Modal */}
      <Modal
        open={Boolean(editInv)}
        onClose={() => setEditInv(null)}
        title={editInv?.mode === 'discount' ? 'Set Total Discount' : 'Waive Late Fine'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditInv(null)}>Cancel</Button>
            <Button type="submit" form="adj-form" loading={updateInv.isPending}>Save</Button>
          </>
        }
      >
        <form id="adj-form" onSubmit={handleAdjustSubmit} className="space-y-3">
          <p className="text-xs text-muted">
            {editInv?.mode === 'discount'
              ? `Gross: ${formatPaise(editInv.inv.amount)} · Paid: ${formatPaise(editInv.inv.paidAmount)} (discount cannot reduce net below paid)`
              : `Current unpaid fine: ${formatPaise(editInv?.inv.fineDue || 0)}`}
          </p>
          <Input
            label={editInv?.mode === 'discount' ? 'Total discount (₹)' : 'Fine to waive (₹)'}
            required
            value={adjRupees}
            onChange={(e) => setAdjRupees(e.target.value)}
          />
          <Textarea
            label="Reason (required)"
            required
            rows={2}
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
          />
        </form>
      </Modal>

      {/* Reverse Payment Modal */}
      <Modal
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title="Reverse payment?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReverseTarget(null)}>Cancel</Button>
            <Button type="submit" form="ledger-rev-form" variant="danger" loading={reversePay.isPending}>
              Confirm Reversal
            </Button>
          </>
        }
      >
        <form id="ledger-rev-form" onSubmit={handleReverse} className="space-y-3">
          {reverseTarget?.method === 'razorpay' && (
            <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-xs text-text">
              <strong>Bookkeeping reversal only.</strong> No money will be refunded via Razorpay. Process any actual refund manually in the Razorpay Dashboard.
            </div>
          )}
          <p className="text-sm text-muted">
            Receipt <strong className="text-text">{reverseTarget?.receiptNo}</strong> ·{' '}
            <strong className="text-text">{formatPaise(reverseTarget?.amount || 0)}</strong>
          </p>
          <Textarea label="Reason (required)" required rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
        </form>
      </Modal>

      <AdminRefundModal payment={refundTarget} onClose={() => setRefundTarget(null)} />
    </div>
  );
}
