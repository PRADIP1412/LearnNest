import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookOpen,
  CheckCircle2,
  IndianRupee,
  MessageSquare,
  Users,
} from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';
import { useDashboardQuery } from './api/useDashboard.js';
import { SectionFrame, formatPaiseToINR } from './components/SectionFrame.jsx';

export default function ParentDashboardPage() {
  const { user } = useAuth();
  const [selectedChildId, setSelectedChildId] = useState('');
  const query = useDashboardQuery({ childId: selectedChildId });

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-52 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const children = query.data?.children || [];
  const activeChildId = query.data?.selectedChildId || '';
  const s = query.data?.sections || {};
  const attendance = s.attendance?.data;
  const performance = s.performance?.data;
  const fees = s.fees?.data;
  const upcoming = s.upcomingWork?.data || { assignments: [], tests: [] };
  const feedback = s.feedback?.data?.items || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Parent'}`}
        description="Track your child's attendance, results, fees, and teacher feedback."
        badge={<Badge variant="neutral">Parent</Badge>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {children.length > 1 && (
              <Select
                aria-label="Select child"
                value={activeChildId}
                onChange={(e) => setSelectedChildId(e.target.value)}
                options={children.map((c) => ({
                  value: c.id,
                  label: `${c.name}${c.admissionNo ? ` (${c.admissionNo})` : ''}`,
                }))}
              />
            )}
            {activeChildId && (
              <Link
                to={`/parent/history?childId=${activeChildId}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
              >
                <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Academic History</span>
              </Link>
            )}
          </div>
        }
      />

      {children.length === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No linked students yet"
            description="Once the institute links a student account to your profile, their attendance, performance, fees, and remarks will appear here."
          />
        </Card>
      ) : (
        <>
          {/* Summary strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Link to="/parent/attendance" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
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
                    : 'No marked classes yet'}
              </p>
            </Link>

            <Link to="/parent/performance" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">Quiz Streak</span>
                <Award className="h-4 w-4 text-accent" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
                {s.performance?.ok === false ? '—' : `${performance?.currentStreak ?? 0} days`}
              </p>
              <p className="text-xs text-muted">
                {performance?.assessmentRank ? `Batch rank: #${performance.assessmentRank}` : 'View full performance'}
              </p>
            </Link>

            <Link to="/parent/fees" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">Fee Dues</span>
                <IndianRupee className={`h-4 w-4 ${fees?.overdueCount > 0 ? 'text-danger' : 'text-primary'}`} aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
                {s.fees?.ok === false ? '—' : formatPaiseToINR(fees?.totalDue || 0)}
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

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionFrame
              title="Recent Closed Results"
              description="Closed tests and published offline exams only."
              linkTo="/parent/performance"
              linkLabel="Performance"
              section={s.performance}
              onRetry={() => query.refetch()}
            >
              {(performance?.recentResults || []).length === 0 ? (
                <p className="text-sm text-muted py-4">No closed results available yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {performance.recentResults.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-text truncate">{r.title}</p>
                        <p className="text-xs text-muted">{r.subjectName} · {r.kind}</p>
                      </div>
                      {r.status === 'marking_pending' ? (
                        <Badge variant="accent">Marking pending</Badge>
                      ) : r.status === 'not_scored' ? (
                        <Badge variant="neutral">Not scored</Badge>
                      ) : r.score !== null && r.score !== undefined ? (
                        <Badge variant="success">{r.score} marks</Badge>
                      ) : (
                        <Badge variant="neutral">{r.status}</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </SectionFrame>

            <SectionFrame
              title="Upcoming Work"
              description="Upcoming assignments and published tests."
              linkTo="/parent/assignments"
              linkLabel="Assignments"
              section={s.upcomingWork}
              onRetry={() => query.refetch()}
            >
              {upcoming.assignments.length === 0 && upcoming.tests.length === 0 ? (
                <p className="text-sm text-muted py-4">No upcoming assignments or tests.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {upcoming.assignments.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-text truncate">{a.title}</p>
                        <p className="text-xs text-muted">{a.subjectName} · Due {a.dueDate}</p>
                      </div>
                      <Badge variant="neutral">Assignment</Badge>
                    </li>
                  ))}
                  {upcoming.tests.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-text truncate">{t.title}</p>
                        <p className="text-xs text-muted">
                          {t.subjectName} · {new Date(t.opensAt).toLocaleDateString('en-IN')}
                        </p>
                      </div>
                      <Badge variant="accent">Test</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </SectionFrame>
          </div>

          <SectionFrame
            title="Teacher Feedback"
            description="Remarks shared with parents."
            linkTo="/parent/children"
            linkLabel="Child profile"
            section={s.feedback}
            onRetry={() => query.refetch()}
          >
            {feedback.length === 0 ? (
              <p className="text-sm text-muted py-4">No teacher remarks shared yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {feedback.map((item, idx) => (
                  <li key={item.id || idx} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0 text-sm">
                    <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-text">{item.text}</p>
                      <p className="text-xs text-muted">
                        {item.byName}
                        {item.at ? ` · ${new Date(item.at).toLocaleDateString('en-IN')}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionFrame>
        </>
      )}
    </div>
  );
}
