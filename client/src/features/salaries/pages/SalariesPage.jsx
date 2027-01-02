import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  Plus,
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
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import {
  generateIdempotencyKey,
  paiseToInputString,
  parseRupeesToPaise,
} from '../../fees/utils/moneyInput.js';
import {
  downloadSalariesCsv,
  downloadSalarySlipPdf,
  useCreateSalaryMutation,
  useDeleteSalaryMutation,
  usePaySalaryMutation,
  useReverseSalaryMutation,
  useSalariesQuery,
  useSalaryTeachersQuery,
  useUpdateSalaryMutation,
} from '../api/useSalaries.js';

const STATUS_BADGE = {
  draft: { label: 'Draft', variant: 'accent' },
  paid: { label: 'Paid', variant: 'success' },
  reversed: { label: 'Reversed', variant: 'danger' },
};

function currentMonthLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function SalariesPage() {
  const { toast } = useToast();
  const [page, setPage] = useState(1);
  const [fTeacherId, setFTeacherId] = useState('');
  const [fMonth, setFMonth] = useState('');
  const [fStatus, setFStatus] = useState('');

  const teachersQ = useSalaryTeachersQuery();
  const teachers = teachersQ.data || [];

  const query = useSalariesQuery({
    page,
    limit: 20,
    teacherId: fTeacherId || undefined,
    month: fMonth || undefined,
    status: fStatus || undefined,
  });
  const items = query.data?.salaries || [];
  const meta = query.data?.meta;

  const createMut = useCreateSalaryMutation();
  const updateMut = useUpdateSalaryMutation();
  const deleteMut = useDeleteSalaryMutation();
  const payMut = usePaySalaryMutation();
  const reverseMut = useReverseSalaryMutation();

  // Create / Edit draft modal
  const [editor, setEditor] = useState(null); // { mode: 'create'|'edit', record?, reversesSalaryId? }
  const [teacherId, setTeacherId] = useState('');
  const [month, setMonth] = useState(currentMonthLocal());
  const [baseRupees, setBaseRupees] = useState('');
  const [additions, setAdditions] = useState([]);
  const [deductions, setDeductions] = useState([]);
  const [note, setNote] = useState('');

  // Pay modal
  const [payTarget, setPayTarget] = useState(null);
  const [paidDate, setPaidDate] = useState(todayLocal());
  const [paidMethod, setPaidMethod] = useState('bank');
  const [paymentReference, setPaymentReference] = useState('');
  const [payKey, setPayKey] = useState('');

  // Reverse modal
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');

  // Delete draft modal
  const [deleteTarget, setDeleteTarget] = useState(null);

  const openCreate = (opts = {}) => {
    setEditor({ mode: 'create', reversesSalaryId: opts.reversesSalaryId });
    setTeacherId(opts.teacherId || teachers[0]?.id || '');
    setMonth(opts.month || currentMonthLocal());
    setBaseRupees(opts.base != null ? paiseToInputString(opts.base) : '');
    setAdditions(
      (opts.additions || []).map((a) => ({ label: a.label, rupees: paiseToInputString(a.amount) }))
    );
    setDeductions(
      (opts.deductions || []).map((d) => ({ label: d.label, rupees: paiseToInputString(d.amount) }))
    );
    setNote(opts.note || '');
  };

  const openEdit = (rec) => {
    setEditor({ mode: 'edit', record: rec });
    setTeacherId(rec.teacherId);
    setMonth(rec.month);
    setBaseRupees(paiseToInputString(rec.base));
    setAdditions((rec.additions || []).map((a) => ({ label: a.label, rupees: paiseToInputString(a.amount) })));
    setDeductions((rec.deductions || []).map((d) => ({ label: d.label, rupees: paiseToInputString(d.amount) })));
    setNote(rec.note || '');
  };

  const computePreviewNet = () => {
    const b = parseRupeesToPaise(baseRupees, { allowZero: true });
    if (b === null) return null;
    let total = b;
    for (const a of additions) {
      if (!a.label.trim() && !a.rupees.trim()) continue;
      const v = parseRupeesToPaise(a.rupees);
      if (v === null) return null;
      total += v;
    }
    for (const d of deductions) {
      if (!d.label.trim() && !d.rupees.trim()) continue;
      const v = parseRupeesToPaise(d.rupees);
      if (v === null) return null;
      total -= v;
    }
    return total;
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const base = parseRupeesToPaise(baseRupees, { allowZero: true });
    if (base === null) {
      toast({ tone: 'error', message: 'Enter a valid base salary (up to 2 decimals).' });
      return;
    }
    const cleanAdds = [];
    for (const a of additions) {
      if (!a.label.trim() && !a.rupees.trim()) continue;
      const amt = parseRupeesToPaise(a.rupees);
      if (!a.label.trim() || amt === null) {
        toast({ tone: 'error', message: 'Each addition needs a label and positive amount.' });
        return;
      }
      cleanAdds.push({ label: a.label.trim(), amount: amt });
    }
    const cleanDeds = [];
    for (const d of deductions) {
      if (!d.label.trim() && !d.rupees.trim()) continue;
      const amt = parseRupeesToPaise(d.rupees);
      if (!d.label.trim() || amt === null) {
        toast({ tone: 'error', message: 'Each deduction needs a label and positive amount.' });
        return;
      }
      cleanDeds.push({ label: d.label.trim(), amount: amt });
    }

    try {
      if (editor.mode === 'edit') {
        await updateMut.mutateAsync({
          id: editor.record.id,
          body: { base, additions: cleanAdds, deductions: cleanDeds, note },
        });
        toast({ tone: 'success', message: 'Draft salary record updated.' });
      } else {
        await createMut.mutateAsync({
          teacherId,
          month,
          base,
          additions: cleanAdds,
          deductions: cleanDeds,
          note,
          ...(editor.reversesSalaryId ? { reversesSalaryId: editor.reversesSalaryId } : {}),
        });
        toast({ tone: 'success', message: 'Draft salary record created.' });
      }
      setEditor(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not save salary record.' });
    }
  };

  const handlePay = async (e) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await payMut.mutateAsync({
        id: payTarget.id,
        idempotencyKey: payKey,
        body: { paidDate, paidMethod, paymentReference },
      });
      toast({ tone: 'success', message: 'Marked paid. Slip is now available.' });
      setPayTarget(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not mark paid.' });
    }
  };

  const handleReverse = async (e) => {
    e.preventDefault();
    if (!reverseTarget) return;
    try {
      await reverseMut.mutateAsync({ id: reverseTarget.id, reason: reverseReason.trim() });
      toast({ tone: 'success', message: 'Salary record reversed. You can now create a replacement.' });
      setReverseTarget(null);
      setReverseReason('');
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not reverse record.' });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMut.mutateAsync(deleteTarget.id);
      toast({ tone: 'success', message: 'Draft deleted.' });
      setDeleteTarget(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not delete draft.' });
    }
  };

  const previewNet = editor ? computePreviewNet() : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teacher Salaries"
        description="Monthly salary records in rupees (stored in paise). No tax calculation or direct bank transfer."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={Download}
              onClick={() =>
                downloadSalariesCsv({
                  teacherId: fTeacherId,
                  month: fMonth,
                  status: fStatus,
                }).catch((e) => toast({ tone: 'error', message: e.message }))
              }
            >
              Export CSV
            </Button>
            <Button size="sm" leftIcon={Plus} onClick={() => openCreate()}>
              New Record
            </Button>
          </div>
        }
      />

      <Card className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted">Teacher</label>
          <select
            className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            value={fTeacherId}
            onChange={(e) => {
              setFTeacherId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Teachers</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{t.status === 'inactive' ? ' (Inactive)' : ''}
              </option>
            ))}
          </select>
        </div>
        <Input
          label="Month"
          type="month"
          max={currentMonthLocal()}
          value={fMonth}
          onChange={(e) => {
            setFMonth(e.target.value);
            setPage(1);
          }}
        />
        <div>
          <label className="mb-1 block text-xs font-medium text-muted">Status</label>
          <select
            className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            value={fStatus}
            onChange={(e) => {
              setFStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="paid">Paid</option>
            <option value="reversed">Reversed</option>
          </select>
        </div>
      </Card>

      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
      ) : query.isError ? (
        <ErrorState message="Could not load salary records." onRetry={query.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No salary records found"
          description="Create a monthly salary draft to get started."
        />
      ) : (
        <div className="space-y-3">
          {items.map((s) => {
            const st = STATUS_BADGE[s.status] || { label: s.status, variant: 'neutral' };
            const addSum = (s.additions || []).reduce((sum, a) => sum + a.amount, 0);
            const dedSum = (s.deductions || []).reduce((sum, d) => sum + d.amount, 0);
            return (
              <Card key={s.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-heading text-base font-semibold text-text">
                        {s.teacherName}
                      </span>
                      {s.teacherStatus === 'inactive' && <Badge variant="neutral">Inactive</Badge>}
                      <Badge variant={st.variant}>{st.label}</Badge>
                      <span className="text-xs font-medium text-muted">{s.month}</span>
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
                    {s.paidDate && (
                      <p className="text-xs text-muted">
                        Paid {s.paidDate} · {String(s.paidMethod || '').toUpperCase()}
                        {s.paymentReference ? ` · Ref: ${s.paymentReference}` : ''}
                      </p>
                    )}
                    {s.status === 'reversed' && s.reversalReason && (
                      <p className="text-xs text-danger">Reversed: {s.reversalReason}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {s.status === 'draft' && (
                      <>
                        <Button size="sm" variant="secondary" leftIcon={Edit3} onClick={() => openEdit(s)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          leftIcon={CheckCircle2}
                          onClick={() => {
                            setPayTarget(s);
                            setPaidDate(todayLocal());
                            setPaidMethod('bank');
                            setPaymentReference('');
                            setPayKey(generateIdempotencyKey());
                          }}
                        >
                          Mark Paid
                        </Button>
                        <Button size="sm" variant="ghost" leftIcon={Trash2} onClick={() => setDeleteTarget(s)}>
                          Delete
                        </Button>
                      </>
                    )}
                    {s.status === 'paid' && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={Download}
                          onClick={() =>
                            downloadSalarySlipPdf(s.id, s.slipNo || s.month).catch((e) =>
                              toast({ tone: 'error', message: e.message })
                            )
                          }
                        >
                          PDF Slip
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          leftIcon={RotateCcw}
                          onClick={() => {
                            setReverseTarget(s);
                            setReverseReason('');
                          }}
                        >
                          Reverse
                        </Button>
                      </>
                    )}
                    {s.status === 'reversed' && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={Download}
                          onClick={() =>
                            downloadSalarySlipPdf(s.id, s.slipNo || s.month).catch((e) =>
                              toast({ tone: 'error', message: e.message })
                            )
                          }
                        >
                          Reversed PDF
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={Plus}
                          onClick={() =>
                            openCreate({
                              teacherId: s.teacherId,
                              month: s.month,
                              base: s.base,
                              additions: s.additions,
                              deductions: s.deductions,
                              note: s.note,
                              reversesSalaryId: s.id,
                            })
                          }
                        >
                          Create Replacement
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {/* Create / Edit Draft Modal */}
      <Modal
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        title={editor?.mode === 'edit' ? 'Edit Draft Salary' : 'New Salary Record (Draft)'}
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Teacher *</label>
              <select
                required
                disabled={editor?.mode === 'edit'}
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
              >
                <option value="">Select teacher</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.status === 'inactive' ? ' (Inactive)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Month (no future months) *"
              type="month"
              required
              disabled={editor?.mode === 'edit'}
              max={currentMonthLocal()}
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </div>

          <Input
            label="Base Salary (₹) *"
            type="text"
            inputMode="decimal"
            required
            placeholder="e.g. 25000.00"
            value={baseRupees}
            onChange={(e) => setBaseRupees(e.target.value)}
          />

          <div className="space-y-2 rounded-input border border-border bg-bg p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted">Additions (optional)</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setAdditions((p) => [...p, { label: '', rupees: '' }])}
              >
                + Add
              </Button>
            </div>
            {additions.map((a, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  className="h-9 flex-1 rounded-input border border-border bg-surface px-2.5 text-sm text-text"
                  placeholder="Label (e.g. Extra classes)"
                  value={a.label}
                  onChange={(e) =>
                    setAdditions((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                  }
                />
                <input
                  className="h-9 w-28 rounded-input border border-border bg-surface px-2.5 text-sm text-text"
                  placeholder="₹"
                  value={a.rupees}
                  onChange={(e) =>
                    setAdditions((p) => p.map((x, i) => (i === idx ? { ...x, rupees: e.target.value } : x)))
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setAdditions((p) => p.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>

          <div className="space-y-2 rounded-input border border-border bg-bg p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted">Deductions (optional)</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setDeductions((p) => [...p, { label: '', rupees: '' }])}
              >
                + Add
              </Button>
            </div>
            {deductions.map((d, idx) => (
              <div key={idx} className="flex gap-2">
                <input
                  className="h-9 flex-1 rounded-input border border-border bg-surface px-2.5 text-sm text-text"
                  placeholder="Label (e.g. Unpaid leave)"
                  value={d.label}
                  onChange={(e) =>
                    setDeductions((p) => p.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                  }
                />
                <input
                  className="h-9 w-28 rounded-input border border-border bg-surface px-2.5 text-sm text-text"
                  placeholder="₹"
                  value={d.rupees}
                  onChange={(e) =>
                    setDeductions((p) => p.map((x, i) => (i === idx ? { ...x, rupees: e.target.value } : x)))
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDeductions((p) => p.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>

          <div className="rounded-input border border-border bg-surface px-3 py-2 text-sm">
            <span className="text-muted">Preview Net: </span>
            <strong className={previewNet !== null && previewNet < 0 ? 'text-danger' : 'text-text'}>
              {previewNet !== null ? formatPaise(previewNet) : '—'}
            </strong>
          </div>

          <Textarea label="Note (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMut.isPending || updateMut.isPending}>
              Save Draft
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mark Paid Modal */}
      <Modal open={Boolean(payTarget)} onClose={() => setPayTarget(null)} title="Mark Salary Paid">
        <form onSubmit={handlePay} className="space-y-4">
          <p className="text-sm text-muted">
            Once marked paid, <strong className="text-text">{payTarget?.teacherName}</strong> ({payTarget?.month}) —{' '}
            <strong className="text-text">{formatPaise(payTarget?.net || 0)}</strong> — cannot be edited or deleted.
            Corrections require a reversal and a new record.
          </p>
          <Input
            label="Paid Date *"
            type="date"
            required
            max={todayLocal()}
            value={paidDate}
            onChange={(e) => setPaidDate(e.target.value)}
          />
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Payment Method *</label>
            <select
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              value={paidMethod}
              onChange={(e) => setPaidMethod(e.target.value)}
            >
              <option value="bank">Bank Transfer</option>
              <option value="upi">UPI</option>
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
            </select>
          </div>
          <Input
            label="Reference / Transaction No (optional)"
            value={paymentReference}
            onChange={(e) => setPaymentReference(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={payMut.isPending}>
              Confirm Paid
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reverse Modal */}
      <Modal open={Boolean(reverseTarget)} onClose={() => setReverseTarget(null)} title="Reverse Paid Salary?">
        <form onSubmit={handleReverse} className="space-y-4">
          <p className="text-sm text-muted">
            This marks the slip for <strong className="text-text">{reverseTarget?.teacherName}</strong> ({reverseTarget?.month}) as reversed
            (record-keeping only; no money is transferred) and lets you create a corrected replacement record.
          </p>
          <Textarea
            label="Reason (required) *"
            required
            rows={2}
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReverseTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={reverseMut.isPending}>
              Reverse Record
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Draft Modal */}
      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Delete Draft Salary?">
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Delete the unpaid draft for <strong className="text-text">{deleteTarget?.teacherName}</strong> ({deleteTarget?.month})?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleteMut.isPending} onClick={handleDelete}>
              Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
