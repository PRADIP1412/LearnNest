import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  IndianRupee,
} from 'lucide-react';
import { Badge, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';
import { useDashboardQuery } from './api/useDashboard.js';
import { SectionFrame, formatMinutes12h, formatPaiseToINR } from './components/SectionFrame.jsx';
import { StudyLoopRing } from './components/StudyLoopRing.jsx';

export default function StudentDashboardPage() {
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
  const todayItems = s.todayClasses?.data?.items || [];
  const pendingAsgns = s.pendingWork?.data?.assignments || [];
  const pendingQuizzes = s.pendingWork?.data?.quizzes || [];
  const upcomingTests = s.upcomingTests?.data?.items || [];
  const attendance = s.attendance?.data;
  const syllabusSubjects = s.syllabusProgress?.data?.subjects || [];
  const rev = s.revisionLoop?.data || { dueCount: 0, activeCount: 0, masteredCount: 0, totalCount: 0, dueTopics: [] };
  const fees = s.feeDues?.data;
  const notices = s.notices?.data?.items || [];

  const totalPending = pendingAsgns.length + pendingQuizzes.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Student'}`}
        description="Focus on what needs your attention today."
        badge={<Badge variant="success">Student</Badge>}
        actions={
          <Link
            to="/student/history"
            className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
          >
            <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Academic History</span>
          </Link>
        }
      />

      {/* Attention strip first */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/student/revision" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Revision Due</span>
            <Clock className="h-4 w-4 text-accent" aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.revisionLoop?.ok === false ? '—' : rev.dueCount}
          </p>
          <p className="text-xs text-muted">{rev.dueCount > 0 ? 'Ready to practice' : 'All caught up'}</p>
        </Link>

        <Link to="/student/assignments" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Pending Work</span>
            <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.pendingWork?.ok === false ? '—' : totalPending}
          </p>
          <p className="text-xs text-muted">
            {pendingAsgns.length} assignments · {pendingQuizzes.length} quizzes/DPPs
          </p>
        </Link>

        <Link to="/student/attendance" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Attendance</span>
            <CheckCircle2 className={`h-4 w-4 ${attendance?.overall?.isLow ? 'text-danger' : 'text-success'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.attendance?.ok === false
              ? '—'
              : attendance?.overall?.percentage !== null && attendance?.overall?.percentage !== undefined
                ? `${attendance.overall.percentage}%`
                : 'No classes yet'}
          </p>
          <p className={`text-xs ${attendance?.overall?.isLow ? 'text-danger font-medium' : 'text-muted'}`}>
            {attendance?.overall?.isLow
              ? `Below ${attendance.threshold}% threshold`
              : attendance?.overall?.total > 0
                ? `${attendance.overall.present}/${attendance.overall.total} attended`
                : 'Marked classes appear here'}
          </p>
        </Link>

        <Link to="/student/fees" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Fee Dues</span>
            <IndianRupee className={`h-4 w-4 ${fees?.overdueCount > 0 ? 'text-danger' : 'text-primary'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.feeDues?.ok === false ? '—' : formatPaiseToINR(fees?.totalDue || 0)}
          </p>
          <p className={`text-xs ${fees?.overdueCount > 0 ? 'text-danger font-medium' : 'text-muted'}`}>
            {fees?.overdueCount > 0
              ? `${fees.overdueCount} overdue (${formatPaiseToINR(fees.overdueDue)})`
              : fees?.nextDueDate
                ? `Next due: ${fees.nextDueDate}`
                : 'No dues pending'}
          </p>
        </Link>
      </div>

      {/* Study Loop + Today's Classes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionFrame
          title="Study Loop — Revision Due"
          description="Spaced revision from closed tests and topic doubts."
          linkTo="/student/revision"
          linkLabel="Open revision"
          section={s.revisionLoop}
          onRetry={() => query.refetch()}
        >
          <StudyLoopRing
            dueCount={rev.dueCount}
            activeCount={rev.activeCount}
            masteredCount={rev.masteredCount}
            totalCount={rev.totalCount}
          />
          {rev.dueTopics?.length > 0 && (
            <ul className="mt-4 divide-y divide-border border-t border-border pt-2">
              {rev.dueTopics.map((t, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="font-medium text-text truncate">{t.topicName}</span>
                  <Badge variant="accent">{t.subjectName}</Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Today's Classes"
          description="Your scheduled and live lectures for today."
          linkTo="/student/batch"
          linkLabel="My batch"
          section={s.todayClasses}
          onRetry={() => query.refetch()}
        >
          {todayItems.length === 0 ? (
            <p className="text-sm text-muted py-4">No classes scheduled today.</p>
          ) : (
            <ul className="divide-y divide-border">
              {todayItems.map((cls) => (
                <li key={cls.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-text">{cls.subjectName}</p>
                    <p className="text-xs text-muted">
                      {formatMinutes12h(cls.startMin)} – {formatMinutes12h(cls.endMin)}
                      {cls.teacherName ? ` · ${cls.teacherName}` : ''}
                      {cls.isSubstitute ? ' (Substitute)' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {cls.status === 'cancelled' ? (
                      <Badge variant="danger">Cancelled</Badge>
                    ) : cls.liveStatus === 'live' ? (
                      <Link
                        to={`/live/${cls.id}`}
                        className="inline-flex h-8 items-center rounded-input bg-primary px-3 text-xs font-semibold text-on-primary"
                      >
                        Join Live
                      </Link>
                    ) : (
                      <Badge variant="neutral">Scheduled</Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>
      </div>

      {/* Pending Work & Upcoming Tests */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionFrame
          title="Pending Work"
          description="Open assignments, daily quizzes, and DPPs."
          linkTo="/student/assignments"
          linkLabel="Assignments"
          section={s.pendingWork}
          onRetry={() => query.refetch()}
        >
          {totalPending === 0 ? (
            <p className="text-sm text-muted py-4">Nothing pending right now. Great work!</p>
          ) : (
            <ul className="divide-y divide-border">
              {pendingQuizzes.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0">
                    <Link to={`/tests/${q.id}/take`} className="font-semibold text-primary hover:underline truncate block">
                      {q.title}
                    </Link>
                    <p className="text-xs text-muted">{q.subjectName} · {q.kind === 'daily' ? 'Daily Quiz' : 'DPP'}</p>
                  </div>
                  <Badge variant="accent">Open</Badge>
                </li>
              ))}
              {pendingAsgns.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0">
                    <Link to={`/assignments/${a.id}`} className="font-semibold text-text hover:text-primary truncate block">
                      {a.title}
                    </Link>
                    <p className="text-xs text-muted">{a.subjectName} · Due {a.dueDate}</p>
                  </div>
                  <Badge variant={a.status === 'returned' ? 'danger' : 'neutral'}>
                    {a.status === 'returned' ? 'Returned' : 'Pending'}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Upcoming Tests"
          description="Published tests open now or coming up soon."
          linkTo="/student/tests"
          linkLabel="All tests"
          section={s.upcomingTests}
          onRetry={() => query.refetch()}
        >
          {upcomingTests.length === 0 ? (
            <p className="text-sm text-muted py-4">No upcoming tests scheduled.</p>
          ) : (
            <ul className="divide-y divide-border">
              {upcomingTests.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-text truncate">{t.title}</p>
                    <p className="text-xs text-muted">
                      {t.subjectName} · {t.durationMin ? `${t.durationMin} min` : 'Untimed'} ·{' '}
                      {new Date(t.opensAt).toLocaleDateString('en-IN')}
                    </p>
                  </div>
                  {t.isOpenNow ? (
                    <Link
                      to={`/tests/${t.id}/take`}
                      className="inline-flex h-8 items-center rounded-input bg-primary px-3 text-xs font-semibold text-on-primary"
                    >
                      Start
                    </Link>
                  ) : (
                    <Badge variant="neutral" icon={Calendar}>Upcoming</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>
      </div>

      {/* Syllabus Progress & Notices */}
      <div className="grid gap-4 lg:grid-cols-2 min-w-0">
        <SectionFrame
          title="Syllabus Progress"
          description={s.syllabusProgress?.data?.batchName ? `Batch: ${s.syllabusProgress.data.batchName}` : 'Current batch progress.'}
          linkTo="/student/batch"
          linkLabel="Details"
          section={s.syllabusProgress}
          onRetry={() => query.refetch()}
        >
          {syllabusSubjects.length === 0 ? (
            <p className="text-sm text-muted py-4">No published syllabus progress yet.</p>
          ) : (
            <ul className="space-y-3">
              {syllabusSubjects.map((sub) => (
                <li key={sub.subjectId} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <Link to={`/syllabus/${sub.subjectId}`} className="font-medium text-text hover:text-primary truncate">
                      {sub.subjectName}
                    </Link>
                    <span className="text-xs font-semibold tabular-nums text-muted shrink-0">
                      {sub.percent}% ({sub.completedTopics}/{sub.totalTopics})
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-bg border border-border">
                    <div
                      className="h-full bg-primary transition-all motion-reduce:transition-none"
                      style={{ width: `${Math.min(100, Math.max(0, sub.percent))}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>

        <SectionFrame
          title="Notices"
          description="Recent announcements for your batch."
          linkTo="/announcements"
          linkLabel="All notices"
          section={s.notices}
          onRetry={() => query.refetch()}
        >
          {notices.length === 0 ? (
            <p className="text-sm text-muted py-4">No announcements yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {notices.map((n) => (
                <li key={n.id} className="flex items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="flex items-start gap-2 min-w-0">
                    <Bell className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <Link to="/announcements" className="min-w-0 flex-1 font-medium text-text hover:text-primary break-words">
                      {n.title}
                    </Link>
                  </div>
                  {n.pinned && <Badge variant="accent">Pinned</Badge>}
                </li>
              ))}
            </ul>
          )}
        </SectionFrame>
      </div>

      {/* Helpful empty-state hint for brand new student without batch */}
      {!query.data?.batch && (
        <Card>
          <div className="flex items-start gap-3 text-sm text-muted">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>You are not enrolled in an active batch yet. Once your administrator enrolls you, classes, tests, and syllabus progress will show here automatically.</span>
          </div>
        </Card>
      )}
    </div>
  );
}
