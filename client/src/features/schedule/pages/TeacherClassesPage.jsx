import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Link2,
  Radio,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  useLecturesQuery,
  useReportCancelledMutation,
} from '../api/useSchedule.js';
import { formatMinutes12h, getTodayISTClient } from '../utils/time.js';
import { RecordingLinksModal } from '../../live/components/RecordingLinksModal.jsx';
import { SavedRecordingsCard } from '../../live/components/SavedRecordingsCard.jsx';

export default function TeacherClassesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const todayIST = getTodayISTClient();

  const todayQuery = useLecturesQuery({ date: todayIST, limit: 50 });
  const unloggedQuery = useLecturesQuery({ unloggedOnly: true, limit: 30 });
  const reportCancelled = useReportCancelledMutation();

  const [reportTarget, setReportTarget] = useState(null);
  const [reportReason, setReportReason] = useState('');
  const [recLinksTarget, setRecLinksTarget] = useState(null);

  const handleSubmitReport = async (e) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await reportCancelled.mutateAsync({
        id: reportTarget.id,
        reason: reportReason.trim(),
      });
      setReportTarget(null);
      setReportReason('');
      toast({
        tone: 'success',
        title: 'Reported to admin',
        message: 'Admin will confirm cancellation of this class.',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not report', message: err?.message });
    }
  };

  const todayLectures = todayQuery.data?.lectures || [];
  const overdueLectures = (unloggedQuery.data?.lectures || []).filter(
    (l) => l.date < todayIST
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Today's Classes"
        description={`Schedule for ${todayIST} (IST). Tap any started class to log topics quickly.`}
        badge={<Badge variant="primary">Teacher</Badge>}
      />

      <SavedRecordingsCard />

      {overdueLectures.length > 0 && (
        <Card
          title={`Unlogged Past Classes (${overdueLectures.length})`}
          description="These past classes have no syllabus coverage logged yet."
        >
          <ul className="space-y-2.5">
            {overdueLectures.map((lec) => (
              <li key={lec.id} className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-accent/40 bg-accent/10 p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-text">
                    {lec.batchName} · {lec.subjectName}
                  </p>
                  <p className="text-xs text-muted">
                    {lec.date} · {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)}
                  </p>
                  {lec.cancelRequest?.status === 'pending' && (
                    <Badge variant="accent" className="mt-1">Cancellation reported (awaiting admin)</Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/teacher/lectures/${lec.id}/log`}
                    className="inline-flex h-10 items-center gap-1.5 rounded-input bg-primary px-4 text-sm font-medium text-on-primary hover:opacity-90"
                  >
                    <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Log Now</span>
                  </Link>
                  {!lec.cancelRequest || lec.cancelRequest.status !== 'pending' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setReportReason('');
                        setReportTarget(lec);
                      }}
                    >
                      Did not happen
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={`Classes on ${todayIST}`}>
        {todayQuery.isPending ? (
          <Skeleton lines={4} />
        ) : todayQuery.isError ? (
          <ErrorState message={todayQuery.error?.message} onRetry={() => todayQuery.refetch()} />
        ) : todayLectures.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="No classes scheduled today"
            description="Enjoy your free day or check your assigned batches."
          />
        ) : (
          <ul className="space-y-3">
            {todayLectures.map((lec) => {
              const isSubCover = Boolean(lec.substituteTeacherId && lec.substituteTeacherId === user?.id);
              const coveredByOther = Boolean(lec.substituteTeacherId && lec.substituteTeacherId !== user?.id);
              return (
              <li key={lec.id} className="rounded-card border border-border bg-bg/50 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-heading text-base font-semibold text-text">
                      {lec.subjectName} — {lec.batchName}
                    </p>
                    <p className="text-sm text-muted">
                      {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)}
                      {lec.isExtra && ' · Extra class'}
                      {coveredByOther && ` · Covered by ${lec.substituteTeacherName}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {isSubCover && <Badge variant="primary">Cover Duty</Badge>}
                    {coveredByOther && <Badge variant="neutral">Substitute assigned</Badge>}
                    {lec.status === 'cancelled' ? (
                      <Badge variant="danger" icon={XCircle}>Cancelled</Badge>
                    ) : lec.coverageLogged ? (
                      <Badge variant="success" icon={CheckCircle2}>
                        {lec.noNewTopic ? `Logged (${lec.noNewTopicKind})` : 'Logged'}
                      </Badge>
                    ) : lec.isNotLogged ? (
                      <Badge variant="accent" icon={AlertTriangle}>Not logged</Badge>
                    ) : (
                      <Badge variant="neutral">Scheduled</Badge>
                    )}
                  </div>
                </div>

                {lec.status === 'cancelled' && lec.cancelReason && (
                  <p className="text-xs text-muted">Reason: {lec.cancelReason}</p>
                )}

                {lec.status !== 'cancelled' && !coveredByOther && (
                  <div className="flex flex-wrap gap-2">
                    {(lec.canStartLive || lec.canJoinLive) && (
                      <Link
                        to={`/live/${lec.id}`}
                        className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 whitespace-nowrap rounded-input bg-accent px-5 py-2 text-sm font-semibold text-on-primary hover:opacity-90"
                      >
                        <Radio className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          {lec.status === 'live'
                            ? 'Open Live Class'
                            : lec.status === 'completed'
                              ? 'Restart Class'
                              : 'Start Class'}
                        </span>
                      </Link>
                    )}
                    {lec.canLogCoverage ? (
                      <Link
                        to={`/teacher/lectures/${lec.id}/log`}
                        className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 whitespace-nowrap rounded-input bg-primary px-5 py-2 text-sm font-semibold text-on-primary hover:opacity-90"
                      >
                        <ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{lec.coverageLogged ? 'Edit Coverage' : 'Log Topics'}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex h-10 items-center rounded-input border border-border bg-surface px-3 text-xs text-muted">
                        Logging opens at {formatMinutes12h(lec.startMin)}
                      </span>
                    )}
                    {(lec.status === 'completed' || lec.hasRecording) && (
                      <Button
                        variant="outline"
                        className="h-11"
                        onClick={() => setRecLinksTarget(lec)}
                      >
                        <Link2 className="h-4 w-4" aria-hidden="true" />
                        <span>Recording Links{lec.recordingPartsCount > 0 ? ` (${lec.recordingPartsCount})` : ''}</span>
                      </Button>
                    )}
                    {lec.isNotLogged && (!lec.cancelRequest || lec.cancelRequest.status !== 'pending') && (
                      <Button
                        variant="secondary"
                        className="h-11"
                        onClick={() => {
                          setReportReason('');
                          setReportTarget(lec);
                        }}
                      >
                        Did not happen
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

      <Modal
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        title="Report class did not happen"
        description="Your admin will review and confirm cancellation of this past unlogged class."
        footer={
          <>
            <Button variant="secondary" onClick={() => setReportTarget(null)}>Cancel</Button>
            <Button type="submit" form="report-cancel-form" loading={reportCancelled.isPending}>
              Send Report
            </Button>
          </>
        }
      >
        <form id="report-cancel-form" onSubmit={handleSubmitReport} className="space-y-3">
          <p className="text-sm text-text">
            {reportTarget?.batchName} · {reportTarget?.subjectName} ({reportTarget?.date})
          </p>
          <Textarea
            label="Reason"
            required
            placeholder="e.g. Power outage, students absent, sudden illness..."
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
          />
        </form>
      </Modal>

      <RecordingLinksModal
        open={Boolean(recLinksTarget)}
        onClose={() => setRecLinksTarget(null)}
        lectureId={recLinksTarget?.id}
        title={`Recording Links — ${recLinksTarget?.subjectName || ''}`}
      />
    </div>
  );
}
