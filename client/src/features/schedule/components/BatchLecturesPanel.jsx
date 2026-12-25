import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import {
  useConfirmCancelRequestMutation,
  useCreateExtraLectureMutation,
  useLecturesQuery,
  useUpdateLectureMutation,
} from '../api/useSchedule.js';
import {
  formatMinutes12h,
  getTodayISTClient,
  minutesToTimeInput,
  timeInputToMinutes,
} from '../utils/time.js';

export function BatchLecturesPanel({ batch }) {
  const { toast } = useToast();
  const todayIST = getTodayISTClient();
  const [filterMode, setFilterMode] = useState('all'); // all | unlogged | requests

  const query = useLecturesQuery({
    batchId: batch.id,
    limit: 50,
    ...(filterMode === 'unlogged' ? { unloggedOnly: true } : {}),
    ...(filterMode === 'requests' ? { pendingCancelRequests: true } : {}),
  });

  const createExtra = useCreateExtraLectureMutation();
  const updateLecture = useUpdateLectureMutation();
  const confirmReq = useConfirmCancelRequestMutation();

  const [extraModal, setExtraModal] = useState(false);
  const [extraForm, setExtraForm] = useState({
    subjectId: batch.teaching?.[0]?.subjectId || '',
    date: todayIST,
    startTime: '16:00',
    endTime: '17:00',
    title: 'Extra Class',
  });

  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleForm, setRescheduleForm] = useState({
    date: todayIST,
    startTime: '16:00',
    endTime: '17:00',
    reason: '',
  });

  const [confirmAction, setConfirmAction] = useState(null); // { lec, action: 'cancel'|'restore' }
  const [cancelReason, setCancelReason] = useState('');

  const handleCreateExtra = async (e) => {
    e.preventDefault();
    try {
      const res = await createExtra.mutateAsync({
        batchId: batch.id,
        subjectId: extraForm.subjectId,
        date: extraForm.date,
        startMin: timeInputToMinutes(extraForm.startTime),
        endMin: timeInputToMinutes(extraForm.endTime),
        title: extraForm.title.trim() || 'Extra Class',
      });
      setExtraModal(false);
      toast({
        tone: res.warnings?.length ? 'warning' : 'success',
        title: 'Extra class scheduled',
        message: res.warnings?.[0]?.message || undefined,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not schedule class', message: err?.message });
    }
  };

  const handleReschedule = async (e) => {
    e.preventDefault();
    if (!rescheduleTarget) return;
    try {
      const res = await updateLecture.mutateAsync({
        id: rescheduleTarget.id,
        action: 'reschedule',
        date: rescheduleForm.date,
        startMin: timeInputToMinutes(rescheduleForm.startTime),
        endMin: timeInputToMinutes(rescheduleForm.endTime),
        reason: rescheduleForm.reason.trim(),
      });
      setRescheduleTarget(null);
      toast({
        tone: res.warnings?.length ? 'warning' : 'success',
        title: 'Class rescheduled',
        message: res.warnings?.[0]?.message || 'Original slot kept cancelled; linked extra class created.',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Cannot reschedule', message: err?.message });
    }
  };

  const handleConfirmCancelRestore = async () => {
    if (!confirmAction) return;
    const { lec, action } = confirmAction;
    try {
      await updateLecture.mutateAsync({
        id: lec.id,
        action,
        ...(action === 'cancel' ? { reason: cancelReason.trim() || 'Cancelled by admin' } : {}),
        confirmSyllabusEffect: true,
      });
      setConfirmAction(null);
      setCancelReason('');
      toast({ tone: 'success', title: action === 'cancel' ? 'Class cancelled' : 'Class restored' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleCancelRequestDecision = async (lec, decision) => {
    try {
      await confirmReq.mutateAsync({ id: lec.id, decision });
      toast({
        tone: 'success',
        title: decision === 'approve' ? 'Cancellation approved' : 'Report rejected',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const lectures = query.data?.lectures || [];

  return (
    <Card
      title="Lectures & Extra Classes"
      description="Past and today's classes are generated automatically from timetable slots."
      actions={
        <div className="flex flex-wrap gap-2">
          <Select
            aria-label="Filter lectures"
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value)}
            options={[
              { value: 'all', label: 'All lectures' },
              { value: 'unlogged', label: 'Not logged' },
              { value: 'requests', label: 'Cancel reports' },
            ]}
          />
          <Button
            size="sm"
            leftIcon={CalendarPlus}
            disabled={batch.status !== 'active' || !(batch.teaching?.length)}
            onClick={() => {
              setExtraForm((p) => ({ ...p, subjectId: batch.teaching?.[0]?.subjectId || '' }));
              setExtraModal(true);
            }}
          >
            Add Extra Class
          </Button>
        </div>
      }
    >
      {query.isPending ? (
        <Skeleton lines={4} />
      ) : query.isError ? (
        <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
      ) : lectures.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="No lectures found"
          description="Save a weekly timetable or add an extra class to get started."
        />
      ) : (
        <ul className="space-y-3">
          {lectures.map((lec) => (
            <li key={lec.id} className="rounded-input border border-border bg-bg/50 p-3.5 space-y-2.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-text">
                    {lec.subjectName} — {lec.date} · {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)}
                  </p>
                  <p className="text-xs text-muted">
                    Teacher: {lec.substituteTeacherName ? `Substitute: ${lec.substituteTeacherName}` : lec.teacherName}
                    {lec.isExtra && ' · Extra class'}
                    {lec.rescheduledFromId && ' · Rescheduled'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {lec.status === 'cancelled' && (
                    <Badge variant="danger" icon={XCircle}>
                      Cancelled{lec.cancelReason ? `: ${lec.cancelReason}` : ''}
                    </Badge>
                  )}
                  {lec.coverageLogged && lec.status !== 'cancelled' && (
                    <Badge variant="success" icon={CheckCircle2}>
                      {lec.noNewTopic ? `Logged (${lec.noNewTopicKind})` : `Logged (${lec.topics.length} topics)`}
                    </Badge>
                  )}
                  {lec.isNotLogged && (
                    <Badge variant="accent" icon={AlertTriangle}>Not logged</Badge>
                  )}
                  {!lec.isNotLogged && !lec.coverageLogged && lec.status === 'scheduled' && (
                    <Badge variant="neutral">Scheduled</Badge>
                  )}
                </div>
              </div>

              {lec.coverageNote && (
                <p className="text-xs text-muted">Staff note: {lec.coverageNote}</p>
              )}

              {lec.cancelRequest?.status === 'pending' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-accent/40 bg-accent/10 p-2.5 text-xs">
                  <span className="text-text">
                    Teacher reported class did not happen: <strong>{lec.cancelRequest.reason}</strong>
                  </span>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="danger" loading={confirmReq.isPending} onClick={() => handleCancelRequestDecision(lec, 'approve')}>
                      Approve Cancel
                    </Button>
                    <Button size="sm" variant="secondary" loading={confirmReq.isPending} onClick={() => handleCancelRequestDecision(lec, 'reject')}>
                      Reject
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {lec.status !== 'cancelled' && lec.canLogCoverage && (
                  <Link
                    to={`/teacher/lectures/${lec.id}/log`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{lec.coverageLogged ? 'Edit Coverage' : 'Log Coverage'}</span>
                  </Link>
                )}
                {lec.status !== 'cancelled' && !lec.coverageLogged && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setRescheduleForm({
                        date: lec.date,
                        startTime: minutesToTimeInput(lec.startMin),
                        endTime: minutesToTimeInput(lec.endMin),
                        reason: '',
                      });
                      setRescheduleTarget(lec);
                    }}
                  >
                    Reschedule
                  </Button>
                )}
                {lec.status !== 'cancelled' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger hover:bg-danger/10"
                    onClick={() => {
                      setCancelReason('');
                      setConfirmAction({ lec, action: 'cancel' });
                    }}
                  >
                    Cancel
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={RotateCcw}
                    onClick={() => setConfirmAction({ lec, action: 'restore' })}
                  >
                    Restore
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Add Extra Class Modal */}
      <Modal
        open={extraModal}
        onClose={() => setExtraModal(false)}
        title="Schedule extra class"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExtraModal(false)}>Cancel</Button>
            <Button type="submit" form="extra-lec-form" loading={createExtra.isPending}>Schedule</Button>
          </>
        }
      >
        <form id="extra-lec-form" onSubmit={handleCreateExtra} className="space-y-3">
          <Select
            label="Subject"
            value={extraForm.subjectId}
            options={(batch.teaching || []).map((t) => ({ value: t.subjectId, label: `${t.subjectName} (${t.teacherName})` }))}
            onChange={(e) => setExtraForm((p) => ({ ...p, subjectId: e.target.value }))}
          />
          <Input label="Title" value={extraForm.title} onChange={(e) => setExtraForm((p) => ({ ...p, title: e.target.value }))} />
          <Input label="Date (IST)" type="date" value={extraForm.date} onChange={(e) => setExtraForm((p) => ({ ...p, date: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Start" type="time" value={extraForm.startTime} onChange={(e) => setExtraForm((p) => ({ ...p, startTime: e.target.value }))} />
            <Input label="End" type="time" value={extraForm.endTime} onChange={(e) => setExtraForm((p) => ({ ...p, endTime: e.target.value }))} />
          </div>
        </form>
      </Modal>

      {/* Reschedule Modal */}
      <Modal
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule class"
        description="Slot classes keep the original date cancelled ('rescheduled') and create a linked extra class."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRescheduleTarget(null)}>Cancel</Button>
            <Button type="submit" form="resched-form" loading={updateLecture.isPending}>Reschedule</Button>
          </>
        }
      >
        <form id="resched-form" onSubmit={handleReschedule} className="space-y-3">
          <Input label="New date (IST)" type="date" value={rescheduleForm.date} onChange={(e) => setRescheduleForm((p) => ({ ...p, date: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Start" type="time" value={rescheduleForm.startTime} onChange={(e) => setRescheduleForm((p) => ({ ...p, startTime: e.target.value }))} />
            <Input label="End" type="time" value={rescheduleForm.endTime} onChange={(e) => setRescheduleForm((p) => ({ ...p, endTime: e.target.value }))} />
          </div>
          <Input label="Reason (optional)" value={rescheduleForm.reason} onChange={(e) => setRescheduleForm((p) => ({ ...p, reason: e.target.value }))} />
        </form>
      </Modal>

      {/* Cancel / Restore Confirmation Modal */}
      <Modal
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={confirmAction?.action === 'cancel' ? 'Cancel lecture?' : 'Restore lecture?'}
        description={
          confirmAction?.lec.coverageLogged
            ? 'This lecture has logged syllabus coverage. Changing its status will immediately recalculate syllabus progress and forecast for this batch.'
            : 'Confirm updating this class status.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAction(null)}>Back</Button>
            <Button
              variant={confirmAction?.action === 'cancel' ? 'danger' : 'primary'}
              loading={updateLecture.isPending}
              onClick={handleConfirmCancelRestore}
            >
              {confirmAction?.action === 'cancel' ? 'Confirm Cancel' : 'Confirm Restore'}
            </Button>
          </>
        }
      >
        {confirmAction?.action === 'cancel' && (
          <Input
            label="Reason"
            value={cancelReason}
            placeholder="e.g. Teacher unavailable"
            onChange={(e) => setCancelReason(e.target.value)}
          />
        )}
      </Modal>
    </Card>
  );
}
