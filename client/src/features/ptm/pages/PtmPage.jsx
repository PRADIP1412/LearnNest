import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  Plus,
  Trash2,
  Video,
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
  Tabs,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useDashboardQuery } from '../../dashboards/api/useDashboard.js';
import { useUsersQuery } from '../../users/api/useUsers.js';
import {
  useBookPtmSlotMutation,
  useCancelPtmSlotMutation,
  useCompletePtmSlotMutation,
  useCreatePtmSlotMutation,
  useDeletePtmSlotMutation,
  useParentPtmTeachersQuery,
  usePtmSlotsQuery,
} from '../api/usePtm.js';

function hhmmToMin(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return h * 60 + m;
}

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function modeMeta(mode) {
  if (mode === 'online') return { label: 'Online', icon: Video };
  if (mode === 'phone') return { label: 'Phone', icon: Phone };
  return { label: 'In person', icon: MapPin };
}

function statusBadge(status) {
  if (status === 'booked') return <Badge variant="primary" icon={Calendar}>Booked</Badge>;
  if (status === 'completed') return <Badge variant="success" icon={CheckCircle2}>Completed</Badge>;
  if (status === 'cancelled') return <Badge variant="danger" icon={Ban}>Cancelled</Badge>;
  return <Badge variant="neutral" icon={Clock}>Available</Badge>;
}

export default function PtmPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const isTeacher = user?.role === 'teacher';
  const isParent = user?.role === 'parent';

  const [tab, setTab] = useState(isParent ? 'available' : 'all');
  const [createOpen, setCreateOpen] = useState(false);
  const [bookingSlot, setBookingSlot] = useState(null);
  const [bookNote, setBookNote] = useState('');
  const [cancelSlot, setCancelSlot] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [selectedChildId, setSelectedChildId] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');

  // Create form state
  const [newTeacherId, setNewTeacherId] = useState('');
  const [newDate, setNewDate] = useState(todayIST());
  const [newStart, setNewStart] = useState('16:00');
  const [newEnd, setNewEnd] = useState('16:20');
  const [newMode, setNewMode] = useState('in_person');
  const [newLoc, setNewLoc] = useState('');
  const [formErr, setFormErr] = useState('');

  const parentDash = useDashboardQuery({}, { enabled: isParent });
  const children = parentDash.data?.children || [];
  const activeChildId = selectedChildId || children[0]?.id || '';

  const parentTeachersQuery = useParentPtmTeachersQuery(activeChildId, {
    enabled: isParent && Boolean(activeChildId),
  });
  const adminTeachersQuery = useUsersQuery(
    { role: 'teacher', status: 'active', limit: 100 },
    { enabled: isAdmin }
  );

  const statusParam =
    tab === 'all' ? undefined : tab === 'booked' ? 'booked' : tab === 'available' ? 'available' : tab;

  const slotsQuery = usePtmSlotsQuery({
    status: statusParam,
    teacherId: teacherFilter || undefined,
    childId: isParent && activeChildId ? activeChildId : undefined,
    limit: 50,
  });

  const createMut = useCreatePtmSlotMutation();
  const bookMut = useBookPtmSlotMutation();
  const cancelMut = useCancelPtmSlotMutation();
  const completeMut = useCompletePtmSlotMutation();
  const deleteMut = useDeletePtmSlotMutation();

  const items = slotsQuery.data?.items || [];
  const teachers = isAdmin
    ? (adminTeachersQuery.data?.users || []).map((t) => ({ id: t.id, name: t.name }))
    : parentTeachersQuery.data || [];

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormErr('');
    try {
      await createMut.mutateAsync({
        teacherId: isAdmin ? newTeacherId : undefined,
        date: newDate,
        startMin: hhmmToMin(newStart),
        endMin: hhmmToMin(newEnd),
        mode: newMode,
        locationOrLink: newLoc.trim(),
      });
      toast({ title: 'PTM slot published', tone: 'success' });
      setCreateOpen(false);
      setNewLoc('');
    } catch (err) {
      setFormErr(err?.message || 'Failed to publish slot.');
    }
  };

  const handleBook = async () => {
    if (!bookingSlot || !activeChildId) return;
    try {
      await bookMut.mutateAsync({
        slotId: bookingSlot.id,
        studentId: activeChildId,
        note: bookNote.trim(),
      });
      toast({ title: 'Meeting booked', tone: 'success' });
      setBookingSlot(null);
      setBookNote('');
    } catch (err) {
      toast({ title: 'Cannot book slot', message: err?.message, tone: 'error' });
    }
  };

  const handleCancel = async () => {
    if (!cancelSlot) return;
    try {
      await cancelMut.mutateAsync({ slotId: cancelSlot.id, reason: cancelReason.trim() });
      toast({ title: 'Meeting cancelled', tone: 'success' });
      setCancelSlot(null);
      setCancelReason('');
    } catch (err) {
      toast({ title: 'Failed to cancel', message: err?.message, tone: 'error' });
    }
  };

  const handleComplete = async (slotId) => {
    try {
      await completeMut.mutateAsync(slotId);
      toast({ title: 'Marked completed', tone: 'success' });
    } catch (err) {
      toast({ title: 'Failed to update', message: err?.message, tone: 'error' });
    }
  };

  const handleDelete = async (slotId) => {
    try {
      await deleteMut.mutateAsync(slotId);
      toast({ title: 'Slot removed', tone: 'success' });
    } catch (err) {
      toast({ title: 'Cannot remove slot', message: err?.message, tone: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Parent-Teacher Meetings"
        description={
          isParent
            ? 'Book a meeting slot with a teacher currently teaching your child.'
            : 'Publish and manage available meeting slots with parents.'
        }
        badge={<Badge variant="primary">PTM</Badge>}
        actions={
          isTeacher || isAdmin ? (
            <Button onClick={() => { setFormErr(''); setCreateOpen(true); }} icon={Plus}>
              New Slot
            </Button>
          ) : null
        }
      />

      {isParent && children.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 max-w-xl">
          {children.length > 1 && (
            <Select
              label="Child"
              value={activeChildId}
              onChange={(e) => {
                setSelectedChildId(e.target.value);
                setTeacherFilter('');
              }}
              options={children.map((c) => ({ value: c.id, label: c.name }))}
            />
          )}
          <Select
            label="Teacher"
            value={teacherFilter}
            onChange={(e) => setTeacherFilter(e.target.value)}
            options={[
              { value: '', label: 'All current teachers' },
              ...teachers.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
        </div>
      )}

      {isAdmin && (
        <div className="max-w-xs">
          <Select
            label="Teacher"
            value={teacherFilter}
            onChange={(e) => setTeacherFilter(e.target.value)}
            options={[
              { value: '', label: 'All teachers' },
              ...teachers.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
        </div>
      )}

      <Tabs
        ariaLabel="PTM slot filters"
        value={tab}
        onChange={setTab}
        items={
          isParent
            ? [
                { value: 'available', label: 'Available', icon: Clock },
                { value: 'booked', label: 'My Bookings', icon: Calendar },
                { value: 'cancelled', label: 'Cancelled', icon: Ban },
              ]
            : [
                { value: 'all', label: 'All Slots', icon: Calendar },
                { value: 'available', label: 'Available', icon: Clock },
                { value: 'booked', label: 'Booked', icon: CheckCircle2 },
                { value: 'cancelled', label: 'Cancelled', icon: Ban },
              ]
        }
      />

      {slotsQuery.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : slotsQuery.isError ? (
        <ErrorState message={slotsQuery.error?.message} onRetry={() => slotsQuery.refetch()} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Calendar}
            title="No meeting slots found"
            description={
              isParent
                ? 'No slots match this filter yet. Check back once your child’s teachers publish availability.'
                : 'Publish an available slot so parents can book a time with you.'
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((slot) => {
            const m = modeMeta(slot.mode);
            const ModeIcon = m.icon;
            const isPast = new Date(slot.startAt) <= new Date();
            return (
              <Card key={slot.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-heading text-sm font-bold text-text">
                      {slot.date} · {slot.timeLabel}
                    </p>
                    <p className="text-xs text-muted">{slot.teacherName}</p>
                  </div>
                  {statusBadge(slot.status)}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg px-2.5 py-0.5 text-text">
                    <ModeIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span>{m.label}</span>
                  </span>
                  {slot.locationOrLink && (
                    <span className="truncate max-w-[220px]">
                      {slot.mode === 'online' ? (
                        <a
                          href={slot.locationOrLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                        >
                          Meeting link
                        </a>
                      ) : (
                        slot.locationOrLink
                      )}
                    </span>
                  )}
                </div>

                {slot.conflictWarning && (
                  <div className="flex items-start gap-2 rounded-input border border-accent/40 bg-accent/10 p-2.5 text-xs text-text">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{slot.conflictWarning.message}</span>
                  </div>
                )}

                {slot.booking && (
                  <div className="rounded-input border border-border bg-bg p-2.5 text-xs space-y-0.5">
                    <p className="font-semibold text-text">
                      {slot.booking.studentName}
                      {slot.booking.batchName ? ` · ${slot.booking.batchName}` : ''}
                    </p>
                    <p className="text-muted">Parent: {slot.booking.parentName}</p>
                    {slot.booking.note && <p className="text-text pt-1">{slot.booking.note}</p>}
                  </div>
                )}

                {slot.status === 'cancelled' && slot.cancelReason && (
                  <p className="text-xs text-muted">Reason: {slot.cancelReason}</p>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  {isParent && slot.status === 'available' && !isPast && !slot.conflictWarning && (
                    <Button
                      size="sm"
                      disabled={!activeChildId}
                      onClick={() => {
                        setBookNote('');
                        setBookingSlot(slot);
                      }}
                    >
                      Book Slot
                    </Button>
                  )}
                  {slot.status === 'booked' && !isPast && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setCancelReason('');
                        setCancelSlot(slot);
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                  {(isTeacher || isAdmin) && slot.status === 'booked' && isPast && (
                    <Button
                      size="sm"
                      onClick={() => handleComplete(slot.id)}
                      loading={completeMut.isPending}
                      icon={CheckCircle2}
                    >
                      Mark Completed
                    </Button>
                  )}
                  {(isTeacher || isAdmin) && slot.status === 'available' && (
                    <>
                      {!isPast && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setCancelReason('');
                            setCancelSlot(slot);
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        onClick={() => handleDelete(slot.id)}
                        loading={deleteMut.isPending}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Publish PTM Slot"
        description="Slots are checked against classes, substitute duties, and approved leave."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate} loading={createMut.isPending}>Publish</Button>
          </>
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formErr && (
            <div className="rounded-input border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
              {formErr}
            </div>
          )}
          {isAdmin && (
            <Select
              label="Teacher"
              value={newTeacherId}
              onChange={(e) => setNewTeacherId(e.target.value)}
              options={[
                { value: '', label: 'Select teacher...' },
                ...teachers.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          )}
          <Input
            label="Date (IST)"
            type="date"
            min={todayIST()}
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Time"
              type="time"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
              required
            />
            <Input
              label="End Time"
              type="time"
              value={newEnd}
              onChange={(e) => setNewEnd(e.target.value)}
              required
            />
          </div>
          <Select
            label="Mode"
            value={newMode}
            onChange={(e) => setNewMode(e.target.value)}
            options={[
              { value: 'in_person', label: 'In person' },
              { value: 'phone', label: 'Phone call' },
              { value: 'online', label: 'Online link (https://)' },
            ]}
          />
          <Input
            label={newMode === 'online' ? 'Meeting Link (https://...)' : 'Room / Contact Details'}
            placeholder={newMode === 'online' ? 'https://meet.google.com/...' : 'e.g. Room 204 or office phone'}
            value={newLoc}
            onChange={(e) => setNewLoc(e.target.value)}
          />
        </form>
      </Modal>

      <Modal
        open={Boolean(bookingSlot)}
        onClose={() => setBookingSlot(null)}
        title="Book PTM Slot"
        description={
          bookingSlot ? `${bookingSlot.date} · ${bookingSlot.timeLabel} with ${bookingSlot.teacherName}` : ''
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setBookingSlot(null)}>Cancel</Button>
            <Button onClick={handleBook} loading={bookMut.isPending}>Confirm Booking</Button>
          </>
        }
      >
        <Textarea
          label="Note for teacher (optional)"
          placeholder="Topics you would like to discuss..."
          value={bookNote}
          onChange={(e) => setBookNote(e.target.value)}
          rows={3}
        />
      </Modal>

      <Modal
        open={Boolean(cancelSlot)}
        onClose={() => setCancelSlot(null)}
        title="Cancel Meeting?"
        description="The other side will be notified. Cancelled records are kept in history."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelSlot(null)}>Keep</Button>
            <Button variant="danger" onClick={handleCancel} loading={cancelMut.isPending}>
              Confirm Cancel
            </Button>
          </>
        }
      >
        <Textarea
          label="Reason (optional)"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          rows={3}
        />
      </Modal>
    </div>
  );
}
