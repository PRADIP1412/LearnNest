import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, PlayCircle, Radio } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Skeleton } from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { WatchRecordingModal } from '../../live/components/RecordingLinksModal.jsx';
import { useLecturesQuery } from '../api/useSchedule.js';
import { formatMinutes12h, getTodayISTClient } from '../utils/time.js';

export function UpcomingClassesCompact({ batchId, title = 'Upcoming Classes' }) {
  const { user } = useAuth();
  const todayIST = getTodayISTClient();
  const query = useLecturesQuery(
    { batchId, fromDate: todayIST, limit: 10 },
    { enabled: Boolean(batchId) }
  );
  const [watchTarget, setWatchTarget] = useState(null);

  const isStudent = user?.role === 'student';
  const lectures = query.data?.lectures || [];

  return (
    <Card title={title}>
      {query.isPending ? (
        <Skeleton lines={2} />
      ) : query.isError ? (
        <p className="text-xs text-muted">Could not load upcoming classes.</p>
      ) : lectures.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No upcoming classes listed"
          description="Scheduled classes for today and ahead appear here."
        />
      ) : (
        <ul className="space-y-2 text-sm">
          {lectures.map((lec) => (
            <li
              key={lec.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3"
            >
              <div className="min-w-0">
                <p className="font-semibold text-text">
                  {lec.subjectName} — {lec.date}
                </p>
                <p className="text-xs text-muted">
                  {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)} ·{' '}
                  {lec.substituteTeacherName
                    ? `Substitute: ${lec.substituteTeacherName}`
                    : lec.teacherName}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {lec.substituteTeacherName && lec.status !== 'cancelled' && (
                  <Badge variant="accent">Substitute</Badge>
                )}
                {lec.status === 'live' ? (
                  <>
                    <Badge variant="danger">Live</Badge>
                    {isStudent && (
                      <Link
                        to={`/live/${lec.id}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-input bg-primary px-3 text-xs font-semibold text-on-primary hover:opacity-90"
                      >
                        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Join Live</span>
                      </Link>
                    )}
                  </>
                ) : lec.status === 'cancelled' ? (
                  <Badge variant="danger">Cancelled</Badge>
                ) : lec.status === 'completed' ? (
                  <>
                    <Badge variant="success">Completed</Badge>
                    {isStudent && lec.hasRecording ? (
                      <Button size="sm" variant="outline" onClick={() => setWatchTarget(lec)}>
                        <PlayCircle className="h-3.5 w-3.5" /> Watch Recording
                      </Button>
                    ) : isStudent ? (
                      <span className="text-xs text-muted">Recording not available yet</span>
                    ) : null}
                  </>
                ) : (
                  <Badge variant="neutral">Scheduled</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <WatchRecordingModal
        open={Boolean(watchTarget)}
        onClose={() => setWatchTarget(null)}
        lectureId={watchTarget?.id}
        title={`${watchTarget?.subjectName || 'Class'} Recording (${watchTarget?.date || ''})`}
      />
    </Card>
  );
}
