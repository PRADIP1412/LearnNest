import { Link } from 'react-router-dom';
import { CheckSquare } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../../components/ui/index.js';
import { useLecturesQuery } from '../../schedule/api/useSchedule.js';
import { formatMinutes12h, getTodayISTClient } from '../../schedule/utils/time.js';

export default function TeacherAttendancePage() {
  const todayIST = getTodayISTClient();
  const query = useLecturesQuery({ toDate: todayIST, limit: 30 });

  if (query.isPending) return <Skeleton lines={4} />;
  if (query.isError) return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;

  const lectures = query.data?.lectures || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        description="Mark or edit attendance for your classes up to 48 hours after class end."
      />
      <Card title="Recent & Today's Classes">
        {lectures.length === 0 ? (
          <EmptyState icon={CheckSquare} title="No classes yet" />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {lectures.map((lec) => (
              <li key={lec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">{lec.subjectName} — {lec.batchName}</p>
                  <p className="text-xs text-muted">{lec.date} · {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {lec.status === 'cancelled' ? (
                    <Badge variant="danger">Cancelled</Badge>
                  ) : lec.attendanceMarked ? (
                    <Badge variant="success">Marked</Badge>
                  ) : (
                    <Badge variant="accent">Unmarked</Badge>
                  )}
                  {lec.status !== 'cancelled' && lec.canLogCoverage && (
                    <Link
                      to={`/teacher/lectures/${lec.id}/log`}
                      className="inline-flex h-9 items-center rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
                    >
                      {lec.attendanceMarked ? 'View / Edit' : 'Mark Attendance'}
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
