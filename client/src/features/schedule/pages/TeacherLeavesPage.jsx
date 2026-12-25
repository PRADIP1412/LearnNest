import { useState } from 'react';
import {
  CalendarOff,
  Clock,
  Plus,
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
  PageHeader,
  Skeleton,
  StatCard,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  useCreateLeaveMutation,
  useDecideLeaveMutation,
  useLeavesQuery,
  useTeacherWorkloadQuery,
} from '../api/useLeaves.js';
import { getTodayISTClient } from '../utils/time.js';

function leaveStatusVariant(status) {
  if (status === 'approved') return 'success';
  if (status === 'rejected') return 'danger';
  if (status === 'cancelled') return 'neutral';
  return 'accent';
}

export default function TeacherLeavesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const todayIST = getTodayISTClient();

  const leavesQuery = useLeavesQuery({ limit: 50 });
  const workloadQuery = useTeacherWorkloadQuery(user?.id);
  const createLeave = useCreateLeaveMutation();
  const decideLeave = useDecideLeaveMutation();

  const [applyOpen, setApplyOpen] = useState(false);
  const [form, setForm] = useState({
    fromDate: todayIST,
    toDate: todayIST,
    reason: '',
  });
  const [cancelTarget, setCancelTarget] = useState(null);

  const handleApply = async (e) => {
    e.preventDefault();
    try {
      const res = await createLeave.mutateAsync(form);
      setApplyOpen(false);
      setForm({ fromDate: todayIST, toDate: todayIST, reason: '' });
      toast({
        tone: 'success',
        title: 'Leave applied',
        message: `${res.affectedClasses?.length || 0} class(es) fall in this range.`,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not apply', message: err?.message });
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    try {
      await decideLeave.mutateAsync({ id: cancelTarget.id, action: 'cancel' });
      setCancelTarget(null);
      toast({ tone: 'success', title: 'Pending leave cancelled' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const wl = workloadQuery.data;
  const leaves = leavesQuery.data?.leaves || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Leaves & Workload"
        description="Apply for full-day leave from today onward (max 60 days). Your leave reason is visible only to you and admins."
        actions={
          <Button leftIcon={Plus} onClick={() => setApplyOpen(true)}>
            Apply Leave
          </Button>
        }
      />

      {/* Workload Summary */}
      {wl && (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <StatCard label="Weekly classes" value={wl.weeklyClasses} icon={Clock} />
          <StatCard label="Weekly hours" value={`${wl.weeklyHours}h`} />
          <StatCard label="Cover duties (week)" value={wl.substituteDuties} />
          <StatCard label="Leave days (week)" value={wl.leaveDays} icon={CalendarOff} />
        </div>
      )}

      <Card title="My Leave Requests">
        {leavesQuery.isPending ? (
          <Skeleton lines={4} />
        ) : leavesQuery.isError ? (
          <ErrorState message={leavesQuery.error?.message} onRetry={() => leavesQuery.refetch()} />
        ) : leaves.length === 0 ? (
          <EmptyState
            icon={CalendarOff}
            title="No leave requests yet"
            description="Apply for leave whenever you need time off."
            action={<Button size="sm" onClick={() => setApplyOpen(true)}>Apply Leave</Button>}
          />
        ) : (
          <ul className="space-y-3">
            {leaves.map((lv) => (
              <li key={lv.id} className="rounded-input border border-border bg-bg/50 p-3.5 text-sm space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-text">
                      {lv.fromDate === lv.toDate ? lv.fromDate : `${lv.fromDate} → ${lv.toDate}`}
                    </p>
                    <p className="text-xs text-muted mt-0.5">Reason (private): {lv.reason}</p>
                  </div>
                  <Badge variant={leaveStatusVariant(lv.status)}>
                    {lv.status.charAt(0).toUpperCase() + lv.status.slice(1)}
                  </Badge>
                </div>
                {lv.status === 'pending' && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger hover:bg-danger/10"
                      leftIcon={XCircle}
                      onClick={() => setCancelTarget(lv)}
                    >
                      Cancel Request
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="Apply for leave"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApplyOpen(false)}>Cancel</Button>
            <Button type="submit" form="teacher-leave-form" loading={createLeave.isPending}>
              Submit Leave
            </Button>
          </>
        }
      >
        <form id="teacher-leave-form" onSubmit={handleApply} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="From date (IST)"
              type="date"
              min={todayIST}
              required
              value={form.fromDate}
              onChange={(e) => setForm((p) => ({ ...p, fromDate: e.target.value }))}
            />
            <Input
              label="To date (IST)"
              type="date"
              min={form.fromDate || todayIST}
              required
              value={form.toDate}
              onChange={(e) => setForm((p) => ({ ...p, toDate: e.target.value }))}
            />
          </div>
          <Textarea
            label="Reason (visible only to you and admin)"
            required
            rows={3}
            value={form.reason}
            onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
          />
        </form>
      </Modal>

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Cancel pending leave?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelTarget(null)}>Back</Button>
            <Button variant="danger" loading={decideLeave.isPending} onClick={handleCancel}>
              Cancel Leave
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Dates: <strong className="text-text">{cancelTarget?.fromDate} → {cancelTarget?.toDate}</strong>
        </p>
      </Modal>
    </div>
  );
}
