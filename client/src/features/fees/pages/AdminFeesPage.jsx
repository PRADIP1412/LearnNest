import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Bell,
  Download,
  IndianRupee,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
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
  Pagination,
  Select,
  Skeleton,
  StatCard,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import {
  downloadReceiptPdf,
  useCheckOrderStatusMutation,
  useCreateFeePlanMutation,
  useDefaultersQuery,
  useFeeBatchesQuery,
  useFeePlansQuery,
  useNotBilledQuery,
  usePaymentsQuery,
  useReversePaymentMutation,
  useRunFeeRemindersMutation,
  useUpdateFeePlanMutation,
} from '../api/useFees.js';
import { AdminFeeReportsPanel } from '../components/AdminFeeReportsPanel.jsx';
import { AdminRefundModal } from '../components/AdminRefundModal.jsx';
import { AdminRefundsPanel } from '../components/AdminRefundsPanel.jsx';
import { AdminUnallocatedPanel } from '../components/AdminUnallocatedPanel.jsx';
import { paiseToInputString, parseRupeesToPaise } from '../utils/moneyInput.js';

function emptyInstalment(no) {
  return { no, label: `Instalment ${no}`, amountRupees: '', dueDate: '' };
}

export default function AdminFeesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const ledgerBase = isAdmin ? '/admin/fees/students' : '/accountant/fees/students';
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('plans');
  const [batchFilter, setBatchFilter] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const adminBatchesQ = useBatchesQuery({ status: 'active', limit: 500 }, { enabled: isAdmin });
  const feeBatchesQ = useFeeBatchesQuery({ status: 'active' }, { enabled: !isAdmin });
  const batches = isAdmin
    ? adminBatchesQ.data?.batches || []
    : feeBatchesQ.data?.batches || [];

  const plansQuery = useFeePlansQuery(
    { batchId: batchFilter, search: debouncedSearch, page, limit: 20 },
    { enabled: activeTab === 'plans' }
  );
  const notBilledQuery = useNotBilledQuery(
    { batchId: batchFilter, search: debouncedSearch, page, limit: 20 },
    { enabled: activeTab === 'not-billed' }
  );
  const defaultersQuery = useDefaultersQuery(
    { batchId: batchFilter, search: debouncedSearch, page, limit: 20 },
    { enabled: activeTab === 'defaulters' }
  );
  const paymentsQuery = usePaymentsQuery(
    { page, limit: 20 },
    { enabled: activeTab === 'payments' }
  );

  const createPlan = useCreateFeePlanMutation();
  const updatePlan = useUpdateFeePlanMutation();
  const reversePayment = useReversePaymentMutation();
  const checkOrderStatus = useCheckOrderStatusMutation();
  const runReminders = useRunFeeRemindersMutation();
  const [reminderReport, setReminderReport] = useState(null);

  // Plan create/edit modal
  const [planModal, setPlanModal] = useState(null); // { mode: 'create'|'edit', plan? }
  const [planForm, setPlanForm] = useState({
    batchId: '',
    name: '',
    totalRupees: '',
    lateFineRupees: '0',
    maxFineRupees: '',
    instalments: [emptyInstalment(1)],
  });

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState(null);

  // Reverse payment modal
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');

  // Razorpay refund modal (admin only)
  const [refundTarget, setRefundTarget] = useState(null);

  const openCreatePlan = () => {
    setPlanForm({
      batchId: batchFilter || batches[0]?.id || '',
      name: '',
      totalRupees: '',
      lateFineRupees: '0',
      maxFineRupees: '',
      instalments: [emptyInstalment(1)],
    });
    setPlanModal({ mode: 'create' });
  };

  const openEditPlan = (plan) => {
    setPlanForm({
      batchId: plan.batchId,
      name: plan.name,
      totalRupees: paiseToInputString(plan.total),
      lateFineRupees: paiseToInputString(plan.lateFinePerDay),
      maxFineRupees: plan.maxFine ? paiseToInputString(plan.maxFine) : '',
      instalments: plan.instalments.map((i) => ({
        no: i.no,
        label: i.label,
        amountRupees: paiseToInputString(i.amount),
        dueDate: i.dueDate,
      })),
    });
    setPlanModal({ mode: 'edit', plan });
  };

  const handleSavePlan = async (e) => {
    e.preventDefault();
    const total = parseRupeesToPaise(planForm.totalRupees);
    if (!total) {
      toast({ tone: 'error', title: 'Invalid total', message: 'Enter a valid rupee amount (max 2 decimals).' });
      return;
    }
    const lateFinePerDay = parseRupeesToPaise(planForm.lateFineRupees || '0', { allowZero: true });
    if (lateFinePerDay === null) {
      toast({ tone: 'error', title: 'Invalid late fine', message: 'Use valid rupees (max 2 decimals).' });
      return;
    }
    const maxFineRaw = planForm.maxFineRupees.trim();
    const maxFine = maxFineRaw ? parseRupeesToPaise(maxFineRaw, { allowZero: true }) : null;
    if (maxFineRaw && maxFine === null) {
      toast({ tone: 'error', title: 'Invalid max fine', message: 'Use valid rupees (max 2 decimals), or leave blank for no cap.' });
      return;
    }

    const instalments = [];
    let sum = 0;
    for (let i = 0; i < planForm.instalments.length; i += 1) {
      const row = planForm.instalments[i];
      const amount = parseRupeesToPaise(row.amountRupees);
      if (!amount) {
        toast({ tone: 'error', title: `Invalid amount in instalment #${i + 1}`, message: 'Must be positive rupees (max 2 decimals).' });
        return;
      }
      if (!row.dueDate) {
        toast({ tone: 'error', title: `Missing due date in instalment #${i + 1}` });
        return;
      }
      sum += amount;
      instalments.push({
        no: i + 1,
        label: row.label.trim() || `Instalment ${i + 1}`,
        amount,
        dueDate: row.dueDate,
      });
    }

    if (sum !== total) {
      toast({
        tone: 'error',
        title: 'Instalments do not match total',
        message: `Sum is ${formatPaise(sum)} but plan total is ${formatPaise(total)}.`,
      });
      return;
    }

    try {
      if (planModal.mode === 'create') {
        await createPlan.mutateAsync({
          batchId: planForm.batchId,
          name: planForm.name.trim(),
          total,
          lateFinePerDay,
          maxFine: maxFine && maxFine > 0 ? maxFine : null,
          instalments,
        });
        toast({ tone: 'success', title: 'Fee plan created' });
      } else {
        await updatePlan.mutateAsync({
          id: planModal.plan.id,
          name: planForm.name.trim(),
          total,
          lateFinePerDay,
          maxFine: maxFine && maxFine > 0 ? maxFine : null,
          instalments,
        });
        toast({ tone: 'success', title: 'Fee plan updated' });
      }
      setPlanModal(null);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not save fee plan', message: err?.message });
    }
  };

  const handleToggleArchive = async () => {
    if (!archiveTarget) return;
    const nextStatus = archiveTarget.status === 'active' ? 'archived' : 'active';
    try {
      await updatePlan.mutateAsync({ id: archiveTarget.id, status: nextStatus });
      setArchiveTarget(null);
      toast({ tone: 'success', title: nextStatus === 'archived' ? 'Plan archived' : 'Plan restored' });
    } catch (err) {
      toast({ tone: 'error', title: 'Action failed', message: err?.message });
    }
  };

  const handleReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      await reversePayment.mutateAsync({ id: reverseTarget.id, reason: reverseReason.trim() });
      setReverseTarget(null);
      setReverseReason('');
      toast({ tone: 'success', title: 'Payment reversed', message: 'Balances and fines recalculated.' });
    } catch (err) {
      toast({ tone: 'error', title: 'Reversal failed', message: err?.message });
    }
  };

  const planColumns = [
    {
      key: 'name',
      label: 'Plan',
      render: (p) => (
        <div>
          <p className="font-semibold text-text">{p.name}</p>
          <p className="text-xs text-muted">{p.batch?.name} ({p.batch?.academicYear})</p>
        </div>
      ),
    },
    { key: 'total', label: 'Total', render: (p) => <span className="font-medium text-text">{formatPaise(p.total)}</span> },
    { key: 'inst', label: 'Instalments', render: (p) => `${p.instalments.length}` },
    {
      key: 'fine',
      label: 'Late Fine',
      render: (p) =>
        p.lateFinePerDay > 0
          ? `${formatPaise(p.lateFinePerDay)}/day${p.maxFine ? ` (cap ${formatPaise(p.maxFine)})` : ' (no cap)'}`
          : 'None',
    },
    {
      key: 'status',
      label: 'Status',
      render: (p) => (
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={p.status === 'active' ? 'success' : 'neutral'}>
            {p.status === 'active' ? 'Active' : 'Archived'}
          </Badge>
          {p.isLocked && <Badge variant="accent">Locked ({p.invoiceCount})</Badge>}
        </div>
      ),
    },
    ...(isAdmin
      ? [
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (p) => (
              <div className="flex justify-end gap-1.5">
                {!p.isLocked && (
                  <Button size="sm" variant="secondary" leftIcon={PenLine} onClick={() => openEditPlan(p)}>
                    Edit
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={Archive}
                  onClick={() => setArchiveTarget(p)}
                >
                  {p.status === 'active' ? 'Archive' : 'Restore'}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const notBilledColumns = [
    {
      key: 'student',
      label: 'Student',
      render: (r) => (
        <div>
          <p className="font-semibold text-text">{r.studentName}</p>
          <p className="text-xs text-muted">{r.admissionNo || (isAdmin ? r.studentUsername : '—')}</p>
        </div>
      ),
    },
    { key: 'batch', label: 'Batch', render: (r) => `${r.batchName} (${r.academicYear})` },
    { key: 'from', label: 'Joined', render: (r) => r.from },
    ...(isAdmin
      ? [{ key: 'conc', label: 'Concession', render: (r) => `${r.concessionPercent}%` }]
      : []),
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (r) => (
        <Link
          to={`${ledgerBase}/${r.studentId}`}
          state={{
            notBilled: {
              enrollmentId: r.enrollmentId,
              batchId: r.batchId,
              batchName: r.batchName,
              academicYear: r.academicYear,
              studentName: r.studentName,
              admissionNo: r.admissionNo,
            },
          }}
          className="inline-flex h-8 items-center rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
        >
          Assign Plan &amp; Bill
        </Link>
      ),
    },
  ];

  const defaulterColumns = [
    {
      key: 'student',
      label: 'Student',
      render: (d) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-text">{d.studentName}</span>
            {isAdmin && d.studentStatus === 'inactive' && <Badge variant="danger">Inactive</Badge>}
          </div>
          <p className="text-xs text-muted">
            {d.admissionNo || (isAdmin ? d.studentUsername : '—')} · {d.batches.join(', ') || 'Earlier batch'}
          </p>
        </div>
      ),
    },
    { key: 'overdue', label: 'Oldest Due', render: (d) => `${d.oldestDueDate} (${d.maxDaysOverdue}d)` },
    { key: 'principal', label: 'Principal Due', render: (d) => formatPaise(d.totalPrincipalDue) },
    { key: 'fine', label: 'Fine Due', render: (d) => formatPaise(d.totalFineDue) },
    { key: 'total', label: 'Total Due', render: (d) => <strong className="text-danger">{formatPaise(d.totalDue)}</strong> },
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (d) => (
        <Link
          to={`${ledgerBase}/${d.studentId}`}
          className="inline-flex h-8 items-center rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
        >
          Open Ledger
        </Link>
      ),
    },
  ];

  const paymentColumns = [
    {
      key: 'receipt',
      label: 'Receipt / Type',
      render: (p) => (
        <div>
          <p className="font-semibold text-text">
            {p.kind === 'reversal' ? 'Reversal Entry' : p.receiptNo || '—'}
          </p>
          <p className="text-xs text-muted">{p.paidDate} · {p.method.toUpperCase()}</p>
        </div>
      ),
    },
    {
      key: 'student',
      label: 'Student',
      render: (p) => (
        <Link to={`/admin/fees/students/${p.studentId}`} className="font-medium text-primary hover:underline">
          {p.studentName}
        </Link>
      ),
    },
    { key: 'amount', label: 'Amount', render: (p) => <span className={p.kind === 'reversal' ? 'text-danger font-medium' : 'text-text font-medium'}>{p.kind === 'reversal' ? `−${formatPaise(p.amount)}` : formatPaise(p.amount)}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (p) =>
        p.kind === 'reversal' ? (
          <Badge variant="danger">Reversal</Badge>
        ) : p.reversed ? (
          <Badge variant="neutral">Reversed</Badge>
        ) : (
          <Badge variant="success">Paid</Badge>
        ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (p) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          {isAdmin && p.method === 'razorpay' && p.status === 'created' && p.orderId && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={RefreshCw}
              onClick={() => checkOrderStatus.mutate(p.orderId)}
            >
              Check Status
            </Button>
          )}
          {p.kind === 'payment' && p.status === 'success' && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={Download}
              onClick={() => downloadReceiptPdf(p.id, p.receiptNo || 'receipt')}
            >
              PDF
            </Button>
          )}
          {isAdmin && p.kind === 'payment' && p.status === 'success' && p.method === 'razorpay' && !p.reversed && (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={RotateCcw}
              onClick={() => setRefundTarget(p)}
            >
              Refund
            </Button>
          )}
          {isAdmin && p.kind === 'payment' && p.status === 'success' && !p.reversed ? (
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
          ) : (
            <span className="text-xs text-muted self-center">{p.note || p.reversalReason || ''}</span>
          )}
        </div>
      ),
    },
  ];

  const defSummary = defaultersQuery.data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Offline Payments"
        description="Manage batch fee plans, unbilled enrollments, defaulters, offline payments, and reversals."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              leftIcon={Bell}
              loading={runReminders.isPending}
              onClick={async () => {
                try {
                  const rep = await runReminders.mutateAsync({ stage: 'all' });
                  setReminderReport(rep);
                } catch (err) {
                  toast({ tone: 'error', title: 'Reminders failed', message: err?.message });
                }
              }}
            >
              Send Reminders
            </Button>
            {isAdmin && (
              <Button leftIcon={Plus} onClick={openCreatePlan} disabled={batches.length === 0}>
                New Fee Plan
              </Button>
            )}
          </div>
        }
      />

      {activeTab === 'defaulters' && defSummary && (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Defaulters" value={defSummary.defaulterCount} icon={IndianRupee} />
          <StatCard label="Principal due" value={formatPaise(defSummary.totalPrincipalDue)} />
          <StatCard label="Fine due" value={formatPaise(defSummary.totalFineDue)} />
          <StatCard label="Total overdue" value={formatPaise(defSummary.totalDue)} />
        </div>
      )}

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            ariaLabel="Fee sections"
            value={activeTab}
            onChange={(val) => {
              setActiveTab(val);
              setPage(1);
            }}
            items={[
              { value: 'plans', label: 'Plans' },
              { value: 'not-billed', label: 'Not Billed' },
              { value: 'defaulters', label: 'Defaulters' },
              { value: 'payments', label: 'Payments' },
              ...(isAdmin ? [{ value: 'refunds', label: 'Refunds' }] : []),
              ...(isAdmin ? [{ value: 'unallocated', label: 'Unallocated' }] : []),
              { value: 'reports', label: 'Reports' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {activeTab !== 'payments' && activeTab !== 'refunds' && activeTab !== 'unallocated' && activeTab !== 'reports' && (
            <div className="flex flex-wrap gap-3">
              <div className="w-full sm:w-64">
                <Input
                  placeholder="Search name, ID, or plan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="w-full sm:w-56">
                <Select
                  aria-label="Filter by batch"
                  value={batchFilter}
                  onChange={(e) => {
                    setBatchFilter(e.target.value);
                    setPage(1);
                  }}
                  options={[
                    { value: '', label: 'All batches' },
                    ...batches.map((b) => ({ value: b.id, label: `${b.name} (${b.academicYear})` })),
                  ]}
                />
              </div>
            </div>
          )}

          {activeTab === 'plans' && (
            plansQuery.isPending ? <Skeleton lines={4} /> :
            plansQuery.isError ? <ErrorState message={plansQuery.error?.message} onRetry={() => plansQuery.refetch()} /> :
            (plansQuery.data?.feePlans || []).length === 0 ? (
              <EmptyState icon={IndianRupee} title="No fee plans yet" description="Create a fee plan for a batch to start billing students." />
            ) : (
              <>
                <Table caption="Fee plans" columns={planColumns} rows={plansQuery.data.feePlans} />
                <Pagination meta={plansQuery.data.meta} onPageChange={setPage} />
              </>
            )
          )}

          {activeTab === 'not-billed' && (
            notBilledQuery.isPending ? <Skeleton lines={4} /> :
            notBilledQuery.isError ? <ErrorState message={notBilledQuery.error?.message} onRetry={() => notBilledQuery.refetch()} /> :
            (notBilledQuery.data?.notBilled || []).length === 0 ? (
              <EmptyState title="All active students are billed" description="Every active enrollment currently has a fee plan assigned." />
            ) : (
              <>
                <Table caption="Not billed enrollments" columns={notBilledColumns} rows={notBilledQuery.data.notBilled} rowKey={(r) => r.enrollmentId} />
                <Pagination meta={notBilledQuery.data.meta} onPageChange={setPage} />
              </>
            )
          )}

          {activeTab === 'defaulters' && (
            defaultersQuery.isPending ? <Skeleton lines={4} /> :
            defaultersQuery.isError ? <ErrorState message={defaultersQuery.error?.message} onRetry={() => defaultersQuery.refetch()} /> :
            (defaultersQuery.data?.defaulters || []).length === 0 ? (
              <EmptyState title="No defaulters" description="No students currently have overdue principal or unpaid late fine." />
            ) : (
              <>
                <Table caption="Fee defaulters" columns={defaulterColumns} rows={defaultersQuery.data.defaulters} rowKey={(d) => d.studentId} />
                <Pagination meta={defaultersQuery.data.meta} onPageChange={setPage} />
              </>
            )
          )}

          {activeTab === 'payments' && (
            paymentsQuery.isPending ? <Skeleton lines={4} /> :
            paymentsQuery.isError ? <ErrorState message={paymentsQuery.error?.message} onRetry={() => paymentsQuery.refetch()} /> :
            (paymentsQuery.data?.payments || []).length === 0 ? (
              <EmptyState title="No payments recorded yet" />
            ) : (
              <>
                <Table caption="Payment history" columns={paymentColumns} rows={paymentsQuery.data.payments} />
                <Pagination meta={paymentsQuery.data.meta} onPageChange={setPage} />
              </>
            )
          )}
          {activeTab === 'refunds' && <AdminRefundsPanel />}

          {activeTab === 'unallocated' && <AdminUnallocatedPanel />}

          {activeTab === 'reports' && <AdminFeeReportsPanel />}
        </div>
      </Card>

      {/* Create / Edit Fee Plan Modal */}
      <Modal
        open={Boolean(planModal)}
        onClose={() => setPlanModal(null)}
        title={planModal?.mode === 'edit' ? 'Edit Fee Plan' : 'New Fee Plan'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPlanModal(null)}>Cancel</Button>
            <Button type="submit" form="fee-plan-form" loading={createPlan.isPending || updatePlan.isPending}>
              Save Plan
            </Button>
          </>
        }
      >
        <form id="fee-plan-form" onSubmit={handleSavePlan} className="space-y-4">
          <Select
            label="Batch"
            required
            disabled={planModal?.mode === 'edit'}
            value={planForm.batchId}
            onChange={(e) => setPlanForm((p) => ({ ...p, batchId: e.target.value }))}
            options={batches.map((b) => ({ value: b.id, label: `${b.name} (${b.academicYear})` }))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Plan name"
              required
              placeholder="e.g. Standard 3-Instalment"
              value={planForm.name}
              onChange={(e) => setPlanForm((p) => ({ ...p, name: e.target.value }))}
            />
            <Input
              label="Total fee (₹, max 2 decimals)"
              required
              placeholder="e.g. 24000"
              value={planForm.totalRupees}
              onChange={(e) => setPlanForm((p) => ({ ...p, totalRupees: e.target.value }))}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Late fine per day (₹)"
              placeholder="0"
              value={planForm.lateFineRupees}
              onChange={(e) => setPlanForm((p) => ({ ...p, lateFineRupees: e.target.value }))}
            />
            <Input
              label="Max fine cap (₹)"
              hint="Leave blank or 0 for no cap."
              placeholder="No cap"
              value={planForm.maxFineRupees}
              onChange={(e) => setPlanForm((p) => ({ ...p, maxFineRupees: e.target.value }))}
            />
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-text">Instalments (must add up to total)</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                leftIcon={Plus}
                onClick={() =>
                  setPlanForm((p) => ({
                    ...p,
                    instalments: [...p.instalments, emptyInstalment(p.instalments.length + 1)],
                  }))
                }
              >
                Add Row
              </Button>
            </div>
            {planForm.instalments.map((inst, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto] items-end rounded-input border border-border bg-bg/50 p-2.5">
                <Input
                  label={`#${idx + 1} Label`}
                  required
                  value={inst.label}
                  onChange={(e) =>
                    setPlanForm((p) => ({
                      ...p,
                      instalments: p.instalments.map((it, i) => (i === idx ? { ...it, label: e.target.value } : it)),
                    }))
                  }
                />
                <Input
                  label="Amount (₹)"
                  required
                  placeholder="8000"
                  value={inst.amountRupees}
                  onChange={(e) =>
                    setPlanForm((p) => ({
                      ...p,
                      instalments: p.instalments.map((it, i) => (i === idx ? { ...it, amountRupees: e.target.value } : it)),
                    }))
                  }
                />
                <Input
                  label="Due date"
                  type="date"
                  required
                  value={inst.dueDate}
                  onChange={(e) =>
                    setPlanForm((p) => ({
                      ...p,
                      instalments: p.instalments.map((it, i) => (i === idx ? { ...it, dueDate: e.target.value } : it)),
                    }))
                  }
                />
                {planForm.instalments.length > 1 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-danger"
                    aria-label="Remove instalment"
                    onClick={() =>
                      setPlanForm((p) => ({
                        ...p,
                        instalments: p.instalments.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </form>
      </Modal>

      {/* Archive / Restore Plan Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title={archiveTarget?.status === 'active' ? 'Archive fee plan?' : 'Restore fee plan?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)}>Cancel</Button>
            <Button
              variant={archiveTarget?.status === 'active' ? 'danger' : 'primary'}
              loading={updatePlan.isPending}
              onClick={handleToggleArchive}
            >
              {archiveTarget?.status === 'active' ? 'Archive' : 'Restore'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Plan: <strong className="text-text">{archiveTarget?.name}</strong>. Historical invoices remain intact.
        </p>
      </Modal>

      {/* Reverse Payment Modal */}
      <Modal
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title="Reverse payment?"
        description="Creates one permanent reversal entry and recalculates invoice balances and late fines. Cannot be undone."
        footer={
          <>
            <Button variant="secondary" onClick={() => setReverseTarget(null)}>Cancel</Button>
            <Button type="submit" form="reverse-form" variant="danger" loading={reversePayment.isPending}>
              Confirm Reversal
            </Button>
          </>
        }
      >
        <form id="reverse-form" onSubmit={handleReverse} className="space-y-3">
          {reverseTarget?.method === 'razorpay' && (
            <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-xs text-text flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-accent mt-0.5" aria-hidden="true" />
              <span>
                <strong>Bookkeeping reversal only.</strong> No money will be refunded via Razorpay. Process any actual refund manually in the Razorpay Dashboard.
              </span>
            </div>
          )}
          <p className="text-sm text-muted">
            Receipt <strong className="text-text">{reverseTarget?.receiptNo}</strong> ·{' '}
            <strong className="text-text">{formatPaise(reverseTarget?.amount || 0)}</strong>
          </p>
          <Textarea
            label="Reason (required)"
            required
            rows={2}
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
          />
        </form>
      </Modal>

      {/* Reminder Report Modal */}
      <Modal
        open={Boolean(reminderReport)}
        onClose={() => setReminderReport(null)}
        title="Fee Reminders Report"
        footer={<Button onClick={() => setReminderReport(null)}>Done</Button>}
      >
        {reminderReport && (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div>Upcoming (next 3d): <strong className="text-text">{reminderReport.upcomingFound}</strong></div>
            <div>Overdue: <strong className="text-text">{reminderReport.overdueFound}</strong></div>
            <div>In-app sent: <strong className="text-success">{reminderReport.sentInApp}</strong></div>
            <div>Emails sent: <strong className="text-success">{reminderReport.sentEmail}</strong></div>
            <div>Skipped (recent 7d): <strong className="text-muted">{reminderReport.skippedRecent}</strong></div>
            <div>Skipped (prefs): <strong className="text-muted">{reminderReport.skippedPreference}</strong></div>
            <div>Skipped (daily cap): <strong className="text-accent">{reminderReport.skippedDailyCap}</strong></div>
            <div>Failed: <strong className="text-danger">{reminderReport.failed}</strong></div>
          </div>
        )}
      </Modal>

      <AdminRefundModal payment={refundTarget} onClose={() => setRefundTarget(null)} />
    </div>
  );
}
