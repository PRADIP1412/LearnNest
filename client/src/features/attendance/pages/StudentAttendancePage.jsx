import { CheckSquare } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useAttendanceReportQuery } from '../api/useAttendance.js';
import { MissedTopicsCard } from '../components/MissedTopicsCard.jsx';

export default function StudentAttendancePage() {
  const { user } = useAuth();
  const query = useAttendanceReportQuery({});

  if (query.isPending) return <Skeleton lines={5} />;
  if (query.isError) return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;

  const { overall, bySubject = [], records = [], threshold = 75 } = query.data || {};
  const pctText = overall?.percentage === null || overall?.percentage === undefined
    ? 'No classes yet'
    : `${overall.percentage}%`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Attendance"
        description={`Marked, non-cancelled classes only. Low-attendance alert below ${threshold}% after 5 classes.`}
        badge={<Badge variant="success">Student</Badge>}
      />

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Overall" value={pctText} />
        <StatCard label="Present" value={overall?.present ?? 0} />
        <StatCard label="Absent" value={overall?.absent ?? 0} />
        <StatCard label="Total marked" value={overall?.total ?? 0} />
      </div>

      <Card title="By Subject">
        {bySubject.length === 0 ? (
          <EmptyState icon={CheckSquare} title="No classes yet" description="Your subject-wise attendance appears once classes are marked." />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {bySubject.map((s) => (
              <li key={`${s.subjectId}:${s.academicYear}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">{s.subjectName}</p>
                  <p className="text-xs text-muted">{s.academicYear} · {s.present}/{s.total} classes present</p>
                </div>
                <Badge variant={s.percentage === null ? 'neutral' : s.isLow ? 'danger' : 'success'}>
                  {s.percentage === null ? 'No classes yet' : `${s.percentage}%${s.isLow ? ' — Low' : ''}`}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <MissedTopicsCard studentId={user?.id} />

      <Card title="Recent Classes">
        {records.length === 0 ? (
          <EmptyState title="No classes yet" />
        ) : (
          <ul className="space-y-2 text-sm">
            {records.slice(0, 20).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">{r.subjectName}</p>
                  <p className="text-xs text-muted">{r.batchName} · {r.date}</p>
                </div>
                <Badge variant={r.status === 'present' ? 'success' : 'danger'}>
                  {r.status === 'present' ? 'Present' : 'Absent'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
