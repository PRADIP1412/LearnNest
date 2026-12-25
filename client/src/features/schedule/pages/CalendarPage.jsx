import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Edit3,
  Plus,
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
  Select,
  Skeleton,
  Table,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import {
  useCreateEventMutation,
  useDeleteEventMutation,
  useEventsQuery,
  useUpdateEventMutation,
} from '../api/useSchedule.js';
import { getTodayISTClient } from '../utils/time.js';

export default function CalendarPage() {
  const { toast } = useToast();
  const todayIST = getTodayISTClient();
  const [kindFilter, setKindFilter] = useState('');

  const eventsQuery = useEventsQuery({ limit: 100, kind: kindFilter || undefined });
  const batchesQuery = useBatchesQuery({ limit: 100, status: 'active' });
  const createEvent = useCreateEventMutation();
  const updateEvent = useUpdateEventMutation();
  const deleteEvent = useDeleteEventMutation();

  const [modal, setModal] = useState(null); // null | { mode, item? }
  const [form, setForm] = useState({
    title: '',
    kind: 'holiday',
    blocksClasses: true,
    fromDate: todayIST,
    toDate: todayIST,
    batchIds: [],
    description: '',
  });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [warnings, setWarnings] = useState([]);

  const batches = batchesQuery.data?.batches || [];
  const batchNameMap = new Map(batches.map((b) => [b.id, `${b.name} (${b.academicYear})`]));

  const openCreate = () => {
    setForm({
      title: '',
      kind: 'holiday',
      blocksClasses: true,
      fromDate: todayIST,
      toDate: todayIST,
      batchIds: [],
      description: '',
    });
    setModal({ mode: 'create' });
  };

  const openEdit = (item) => {
    setForm({
      title: item.title,
      kind: item.kind,
      blocksClasses: item.kind === 'holiday' ? true : Boolean(item.blocksClasses),
      fromDate: item.fromDate,
      toDate: item.toDate,
      batchIds: item.batchIds || [],
      description: item.description || '',
    });
    setModal({ mode: 'edit', item });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        blocksClasses: form.kind === 'holiday' ? true : Boolean(form.blocksClasses),
      };
      const res =
        modal.mode === 'create'
          ? await createEvent.mutateAsync(payload)
          : await updateEvent.mutateAsync({ id: modal.item.id, ...payload });
      setWarnings(res.warnings || []);
      setModal(null);
      toast({
        tone: res.warnings?.length ? 'warning' : 'success',
        title: modal.mode === 'create' ? 'Event added' : 'Event updated',
        message:
          res.cancelledLectures > 0
            ? `${res.cancelledLectures} unlogged class(es) cancelled.`
            : undefined,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await deleteEvent.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
      toast({
        tone: 'success',
        title: 'Event removed',
        message:
          res.restoredLectures > 0
            ? `${res.restoredLectures} cancelled class(es) restored.`
            : undefined,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const columns = [
    {
      key: 'title',
      label: 'Event',
      render: (ev) => (
        <div>
          <p className="font-semibold text-text">{ev.title}</p>
          {ev.description && <p className="text-xs text-muted">{ev.description}</p>}
        </div>
      ),
    },
    {
      key: 'kind',
      label: 'Type',
      render: (ev) => (
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={ev.kind === 'holiday' ? 'danger' : ev.kind === 'exam' ? 'accent' : 'primary'}>
            {ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1)}
          </Badge>
          {ev.blocksClasses && <Badge variant="neutral">Blocks classes</Badge>}
        </div>
      ),
    },
    {
      key: 'dates',
      label: 'Dates (IST)',
      render: (ev) => (ev.fromDate === ev.toDate ? ev.fromDate : `${ev.fromDate} → ${ev.toDate}`),
    },
    {
      key: 'batches',
      label: 'Applies to',
      render: (ev) =>
        ev.batchIds?.length
          ? ev.batchIds.map((bid) => batchNameMap.get(bid) || 'Batch').join(', ')
          : 'All batches',
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (ev) => (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" leftIcon={Edit3} onClick={() => openEdit(ev)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" className="text-danger hover:bg-danger/10" leftIcon={Trash2} onClick={() => setDeleteTarget(ev)}>
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academic Calendar"
        description="Holidays always block classes. Exams and events can optionally block classes and adjust forecasts."
        actions={<Button leftIcon={Plus} onClick={openCreate}>Add Event</Button>}
      />

      {warnings.length > 0 && (
        <div className="rounded-card border border-accent/40 bg-accent/10 p-4 text-xs text-text space-y-1">
          <p className="font-semibold inline-flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4 text-accent" aria-hidden="true" />
            Already logged classes were kept:
          </p>
          {warnings.map((w, i) => (
            <p key={i} className="text-muted">• {w.message}</p>
          ))}
        </div>
      )}

      <Card padding="none">
        <div className="border-b border-border p-4 sm:px-5 max-w-xs">
          <Select
            aria-label="Filter by event type"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
            options={[
              { value: '', label: 'All types' },
              { value: 'holiday', label: 'Holidays' },
              { value: 'exam', label: 'Exams' },
              { value: 'event', label: 'Events' },
            ]}
          />
        </div>
        <div className="p-4 sm:p-5">
          {eventsQuery.isPending ? (
            <Skeleton lines={4} />
          ) : eventsQuery.isError ? (
            <ErrorState message={eventsQuery.error?.message} onRetry={() => eventsQuery.refetch()} />
          ) : (eventsQuery.data?.events || []).length === 0 ? (
            <EmptyState
              icon={Calendar}
              title="No calendar events yet"
              description="Add holidays, exam dates, or institute events."
              action={<Button size="sm" onClick={openCreate}>Add Event</Button>}
            />
          ) : (
            <Table caption="Academic calendar events" columns={columns} rows={eventsQuery.data.events} />
          )}
        </div>
      </Card>

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal?.mode === 'edit' ? 'Edit Event' : 'Add Calendar Event'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>Cancel</Button>
            <Button type="submit" form="event-form" loading={createEvent.isPending || updateEvent.isPending}>
              Save Event
            </Button>
          </>
        }
      >
        <form id="event-form" onSubmit={handleSave} className="space-y-3.5">
          <Input label="Title" required value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} />
          <Select
            label="Kind"
            value={form.kind}
            options={[
              { value: 'holiday', label: 'Holiday (always blocks classes)' },
              { value: 'exam', label: 'Exam' },
              { value: 'event', label: 'Event' },
            ]}
            onChange={(e) => {
              const kind = e.target.value;
              setForm((p) => ({
                ...p,
                kind,
                blocksClasses: kind === 'holiday' ? true : p.blocksClasses,
              }));
            }}
          />
          <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
            <input
              type="checkbox"
              checked={form.kind === 'holiday' ? true : form.blocksClasses}
              disabled={form.kind === 'holiday'}
              onChange={(e) => setForm((p) => ({ ...p, blocksClasses: e.target.checked }))}
            />
            <span>Blocks regular classes (cancels unlogged classes &amp; updates forecast)</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Input label="From date" type="date" required value={form.fromDate} onChange={(e) => setForm((p) => ({ ...p, fromDate: e.target.value }))} />
            <Input label="To date" type="date" required value={form.toDate} onChange={(e) => setForm((p) => ({ ...p, toDate: e.target.value }))} />
          </div>
          {batches.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted">Applies to (leave all unchecked for ALL batches):</p>
              <div className="max-h-32 overflow-y-auto space-y-1 rounded-input border border-border bg-bg p-2.5">
                {batches.map((b) => {
                  const checked = form.batchIds.includes(b.id);
                  return (
                    <label key={b.id} className="flex items-center gap-2 text-sm text-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            batchIds: e.target.checked
                              ? [...p.batchIds, b.id]
                              : p.batchIds.filter((id) => id !== b.id),
                          }))
                        }
                      />
                      <span>{b.name} ({b.academicYear})</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <Textarea label="Description (optional)" rows={2} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete event?"
        description="Only unlogged classes cancelled by this event will be restored."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="danger" loading={deleteEvent.isPending} onClick={handleDelete}>Delete</Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Event: <strong className="text-text">{deleteTarget?.title}</strong>
        </p>
      </Modal>
    </div>
  );
}
