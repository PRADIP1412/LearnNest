import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  Info,
  Trophy,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  useCancelCompetitionMutation,
  useCompetitionDetailQuery,
  useFinaliseCompetitionMutation,
} from '../api/useGamification.js';

function statusBadge(status) {
  if (status === 'finalised') {
    return <Badge variant="success" icon={CheckCircle2}>Finalised</Badge>;
  }
  if (status === 'cancelled') {
    return <Badge variant="danger" icon={Ban}>Cancelled</Badge>;
  }
  return <Badge variant="accent" icon={Clock}>Provisional</Badge>;
}

export default function CompetitionDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const backPath = `/${user?.role || 'student'}/competitions`;

  const query = useCompetitionDetailQuery(id);
  const finaliseMut = useFinaliseCompetitionMutation();
  const cancelMut = useCancelCompetitionMutation();

  const [confirmFinalise, setConfirmFinalise] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const comp = query.data;
  const unmarkedCount = comp.warnings?.unmarkedClassesCount || 0;

  const handleFinalise = async () => {
    try {
      await finaliseMut.mutateAsync(comp.id);
      toast({ title: 'Competition finalised', tone: 'success' });
      setConfirmFinalise(false);
    } catch (err) {
      toast({
        title: 'Cannot finalise competition',
        message: err?.response?.data?.error?.message || err?.message,
        tone: 'error',
      });
    }
  };

  const handleCancel = async () => {
    try {
      await cancelMut.mutateAsync({ id: comp.id, reason: cancelReason.trim() });
      toast({ title: 'Competition cancelled', tone: 'success' });
      setConfirmCancel(false);
    } catch (err) {
      toast({
        title: 'Failed to cancel competition',
        message: err?.response?.data?.error?.message || err?.message,
        tone: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <Link
        to={backPath}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-text"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to competitions</span>
      </Link>

      <PageHeader
        title={comp.title}
        description={`${
          comp.course
            ? `${comp.course.name}${comp.course.stream ? ` · ${comp.course.stream}` : ''} (${comp.course.medium}) · `
            : ''
        }${comp.academicYear} · ${comp.totalCompetitionDays} days`}
        badge={statusBadge(comp.status)}
        actions={
          isAdmin && comp.status === 'active' ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => setConfirmCancel(true)}
                icon={Ban}
              >
                Cancel
              </Button>
              <Button
                onClick={() => setConfirmFinalise(true)}
                disabled={!comp.canFinalise}
                icon={CheckCircle2}
              >
                Finalise
              </Button>
            </div>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Calendar className="h-4 w-4 text-primary" aria-hidden="true" />
        <span className="tabular-nums">
          {comp.startDate} to {comp.endDate} (IST)
        </span>
        {comp.finalisedAt && (
          <span>
            · Finalised on {new Date(comp.finalisedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
          </span>
        )}
      </div>

      <div className="flex items-start gap-2 rounded-input border border-border bg-surface p-3.5 text-xs text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>{comp.note}</p>
      </div>

      {isAdmin && comp.status === 'active' && unmarkedCount > 0 && (
        <div className="flex items-start gap-2.5 rounded-input border border-accent/40 bg-accent/10 p-3.5 text-xs text-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <p>
            <strong>Warning:</strong> There are <strong>{unmarkedCount}</strong> non-cancelled
            class(es) without marked attendance inside this competition window. Attendance XP is
            counted only for confirmed records.
          </p>
        </div>
      )}

      {isAdmin && comp.status === 'active' && (comp.blockers || []).length > 0 && (
        <Card title="Before You Can Finalise">
          <ul className="space-y-2 text-xs text-muted">
            {comp.blockers.map((b) => (
              <li key={b.code} className="flex items-start gap-2">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span>{b.message}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title={comp.provisional ? 'Provisional Standings' : 'Final Standings'}
        description="Ranked by average XP per eligible student. Ties share the same rank."
      >
        <div className="grid min-w-0 gap-3 sm:hidden">
          {(comp.batchResults || []).map((row) => (
            <div
              key={row.batchId}
              className={`min-w-0 rounded-input border p-4 space-y-2.5 ${
                row.isWinner ? 'border-success/50 bg-success/5' : 'border-border bg-bg/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-xs font-bold tabular-nums text-text">
                    {row.rank ? `#${row.rank}` : '—'}
                  </span>
                  <span className="truncate font-semibold text-text">{row.batchName}</span>
                </div>
                {row.isWinner && (
                  <Badge variant="success" icon={Trophy} className="shrink-0">Winner</Badge>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div className="col-span-2">
                  <p className="text-muted">Avg XP</p>
                  <p className="font-bold tabular-nums text-text">
                    {row.averageXp !== null ? row.averageXp : 'No eligible students'}
                  </p>
                </div>
                <div>
                  <p className="text-muted">Total XP</p>
                  <p className="font-semibold tabular-nums text-text">{row.totalXp}</p>
                </div>
                <div>
                  <p className="text-muted">Eligible</p>
                  <p className="font-semibold tabular-nums text-text">{row.eligibleStudents}</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase text-muted">
                <th className="py-2.5 pr-4">Rank</th>
                <th className="py-2.5 pr-4">Batch</th>
                <th className="py-2.5 pr-4 text-right">Eligible Students</th>
                <th className="py-2.5 pr-4 text-right">Total XP</th>
                <th className="py-2.5 text-right">Average XP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(comp.batchResults || []).map((row) => (
                <tr key={row.batchId} className={row.isWinner ? 'bg-success/5' : ''}>
                  <td className="py-3 pr-4 font-bold tabular-nums text-text">
                    {row.rank ? `#${row.rank}` : '—'}
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-text">{row.batchName}</span>
                      {row.isWinner && <Badge variant="success" icon={Trophy}>Winner</Badge>}
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-right tabular-nums text-text">
                    {row.eligibleStudents}
                  </td>
                  <td className="py-3 pr-4 text-right tabular-nums text-text">{row.totalXp}</td>
                  <td className="py-3 text-right font-semibold tabular-nums text-text">
                    {row.averageXp !== null ? row.averageXp : 'No eligible students'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {comp.status === 'cancelled' && comp.cancelReason && (
        <Card title="Cancellation Reason">
          <p className="text-sm text-text">{comp.cancelReason}</p>
        </Card>
      )}

      <Modal
        open={confirmFinalise}
        onClose={() => setConfirmFinalise(false)}
        title="Finalise Competition?"
        description="Finalising saves a permanent snapshot. Any expired test attempts in the window will be auto-submitted first."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmFinalise(false)}>
              Not yet
            </Button>
            <Button onClick={handleFinalise} loading={finaliseMut.isPending} icon={CheckCircle2}>
              Confirm Finalise
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-text">
          <p>
            Once finalised, standings cannot be changed or cancelled. Future regrades will not alter
            this saved trophy.
          </p>
          {unmarkedCount > 0 && (
            <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-xs text-text">
              <strong>Warning:</strong> {unmarkedCount} non-cancelled class(es) inside this window
              still have unmarked attendance. You can still finalise, or mark them first.
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel Competition?"
        description="Cancelled competitions cannot be finalised or reopened."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmCancel(false)}>
              Keep Active
            </Button>
            <Button variant="danger" onClick={handleCancel} loading={cancelMut.isPending} icon={Ban}>
              Confirm Cancel
            </Button>
          </>
        }
      >
        <Textarea
          label="Reason (optional)"
          placeholder="e.g. Dates changed due to exam reschedule"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          rows={3}
        />
      </Modal>
    </div>
  );
}
