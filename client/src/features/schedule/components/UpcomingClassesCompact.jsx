import { CalendarClock } from 'lucide-react';
import { Badge, Card, EmptyState, Skeleton } from '../../../components/ui/index.js';
import { useLecturesQuery } from '../api/useSchedule.js';
import { formatMinutes12h, getTodayISTClient } from '../utils/time.js';

export function UpcomingClassesCompact({ batchId, title = 'Upcoming Classes' }) {
  const todayIST = getTodayISTClient();
  const query = useLecturesQuery(
    { batchId, fromDate: todayIST, limit: 10 },
    { enabled: Boolean(batchId) }
  );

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
              <div className="flex flex-wrap gap-1.5">
                {lec.substituteTeacherName && lec.status !== 'cancelled' && (
                  <Badge variant="accent">Substitute</Badge>
                )}
                {lec.status === 'cancelled' ? (
                  <Badge variant="danger">Cancelled</Badge>
                ) : (
                  <Badge variant="neutral">Scheduled</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
