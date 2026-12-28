import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  HelpCircle,
  UserCheck,
} from 'lucide-react';
import { Badge, ErrorState, PageHeader, Skeleton } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';
import { useDashboardQuery } from './api/useDashboard.js';
import { SectionFrame, formatMinutes12h } from './components/SectionFrame.jsx';

export default function TeacherDashboardPage() {
  const { user } = useAuth();
  const query = useDashboardQuery();

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
        <Skeleton className="h-56 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const s = query.data?.sections || {};
  const todayClasses = s.todayClasses?.data?.items || [];
  const unlogged = s.unloggedClasses?.data || { count: 0, items: [] };
  const unmarked = s.unmarkedAttendance?.data || { count: 0, items: [] };
  const doubts = s.oldestDoubts?.data || { count: 0, overdue48hCount: 0, items: [] };
  const workToGrade = s.workToGrade?.data || { count: 0, items: [] };
  const behind = s.batchesBehindTarget?.data || { count: 0, items: [] };
  const cover = s.coverDuties?.data || { count: 0, items: [] };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Teacher'}`}
        description="Classes, logs, doubts, grading, and cover duties that need your attention."
        badge={<Badge variant="primary">Teacher</Badge>}
      />

      {/* Attention metrics first — strictly NO fee data */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/teacher/classes" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Unlogged Classes</span>
            <CalendarClock className={`h-4 w-4 ${unlogged.count > 0 ? 'text-accent' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.unloggedClasses?.ok === false ? '—' : unlogged.count}
          </p>
          <p className="text-xs text-muted">Log covered topics</p>
        </Link>

        <Link to="/teacher/attendance" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Unmarked Attendance</span>
            <CheckSquare className={`h-4 w-4 ${unmarked.count > 0 ? 'text-danger' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.unmarkedAttendance?.ok === false ? '—' : unmarked.count}
          </p>
          <p className="text-xs text-muted">Within 48h window</p>
        </Link>

        <Link to="/teacher/doubts" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Open Doubts</span>
            <HelpCircle className={`h-4 w-4 ${doubts.overdue48hCount > 0 ? 'text-danger' : 'text-primary'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.oldestDoubts?.ok === false ? '—' : doubts.count}
          </p>
          <p className={`text-xs ${doubts.overdue48hCount > 0 ? 'text-danger font-medium' : 'text-muted'}`}>
            {doubts.overdue48hCount > 0 ? `${doubts.overdue48hCount} waiting 48h+` : 'Oldest first queue'}
          </p>
        </Link>

        <Link to="/teacher/assignments" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Work to Grade</span>
            <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.workToGrade?.ok === false ? '—' : workToGrade.count}
          </p>
          <p className="text-xs text-muted">Submitted awaiting marks</p>
        </Link>
      </div>

      {/* Today's Classes & Oldest Doubts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionFrame
          title="Today's Classes"
          description="Your scheduled and substitute classes today."
          linkTo="/teacher/classes"
          linkLabel="All classes"
          section={s.todayClasses}
          onRetry={() => query.refetch()}
        >
          {todayClasses.length === 0 ? (
            <p className="text-sm text-muted py-4">No classes assigned today.</p>
          ) : (
            <ul className="divide-y divide-border">
              {todayClasses.map((cls) => (
                <li key={cls.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-text">
                      {cls.subjectName} — {cls.batchName}
                    </p>
                    <p className="text-xs text-muted">
                      {formatMinutes12h(cls.startMin)} – {formatMinutes12h(cls.endMin)}
                      {cls.isSubstitute ? ' · Cover Duty' : ''}
                    </p>
                  </div>
                  <Link
                    to={`/teacher/lectures/${cls.id}/log`}
                    className="inline-flex h-8 items-center rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/15 whitespace-nowrap"
                  >
                    {cls.coverageLogged && cls.attendanceMarked ? 'View / Edit' : 'Log Class'}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Oldest Unanswered Doubts"
          description="Reply to the longest-waiting students first."
          linkTo="/teacher/doubts"
          linkLabel="Doubt queue"
          section={s.oldestDoubts}
          onRetry={() => query.refetch()}
        >
          {doubts.items.length === 0 ? (
            <p className="text-sm text-muted py-4">No unanswered doubts right now.</p>
          ) : (
            <ul className="divide-y divide-border">
              {doubts.items.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0">
                    <Link to={`/doubts/${d.id}`} className="font-semibold text-text hover:text-primary truncate block">
                      {d.title}
                    </Link>
                    <p className="text-xs text-muted">{d.studentName} · {d.subjectName}</p>
                  </div>
                  <Badge variant={d.overdue48h ? 'danger' : 'accent'}>
                    {d.overdue48h ? '48h+' : 'Waiting'}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>
      </div>

      {/* Work to Grade, Batches Behind Target, Cover Duties */}
      <div className="grid gap-4 lg:grid-cols-3">
        <SectionFrame
          title="Work to Grade"
          linkTo="/teacher/assignments"
          linkLabel="Open"
          section={s.workToGrade}
          onRetry={() => query.refetch()}
        >
          {workToGrade.items.length === 0 ? (
            <p className="text-sm text-muted py-3">All submissions are graded.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {workToGrade.items.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <Link to={`/assignments/${a.id}`} className="min-w-0 truncate font-medium text-text hover:text-primary">
                    {a.title} ({a.batchName})
                  </Link>
                  <Badge variant="accent">{a.pendingCount}</Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Batches Behind Target"
          linkTo="/teacher/batches"
          linkLabel="My batches"
          section={s.batchesBehindTarget}
          onRetry={() => query.refetch()}
        >
          {behind.items.length === 0 ? (
            <p className="text-sm text-muted py-3">All assigned batches are on track.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {behind.items.map((b) => (
                <li key={`${b.batchId}-${b.subjectId}`} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium text-text truncate">{b.batchName} · {b.subjectName}</p>
                    <p className="text-xs text-muted">{b.percent}% complete{b.targetDate ? ` · Target ${b.targetDate}` : ''}</p>
                  </div>
                  <Badge variant="danger" icon={AlertTriangle}>Behind</Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Upcoming Cover Duties"
          linkTo="/teacher/classes"
          linkLabel="Schedule"
          section={s.coverDuties}
          onRetry={() => query.refetch()}
        >
          {cover.items.length === 0 ? (
            <p className="text-sm text-muted py-3">No substitute cover duties assigned.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {cover.items.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium text-text truncate">{c.subjectName} — {c.batchName}</p>
                    <p className="text-xs text-muted">{c.date} · {formatMinutes12h(c.startMin)}</p>
                  </div>
                  <Badge variant="accent" icon={UserCheck}>Cover</Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>
      </div>
    </div>
  );
}
