import { useState } from 'react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Skeleton,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  useTeacherPerformanceDetailQuery,
  useTeachersPerformanceQuery,
} from '../api/useTeacherPerformance.js';

function defaultRange() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
}

function TeacherMetricsCard({ m }) {
  const attPct = m.attendance?.onTimePercent;
  const topPct = m.topics?.onTimePercent;
  const doubtMedian = m.doubts?.medianMinutes;
  const markingPending = m.marking?.pendingCount;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-lg font-semibold text-text">{m.teacherName}</h2>
          <Badge variant={m.teacherStatus === 'active' ? 'success' : 'neutral'}>
            {m.teacherStatus === 'active' ? 'Active' : 'Inactive'}
          </Badge>
        </div>
        <span className="text-xs text-muted">
          {m.range?.fromDate} to {m.range?.toDate}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-input border border-border bg-bg p-3">
          <p className="text-xs font-medium text-muted">Classes Held</p>
          <p className="mt-1 font-heading text-xl font-bold text-text tabular-nums">
            {m.classes?.held != null ? m.classes.held : 'No data'}
          </p>
          <div className="mt-1 space-y-0.5 text-xs text-muted">
            {m.classes?.substituteDutyCount > 0 && (
              <p>As substitute: {m.classes.substituteDutyCount}</p>
            )}
            {m.classes?.coveredBySubstituteCount > 0 && (
              <p>Covered by sub: {m.classes.coveredBySubstituteCount}</p>
            )}
            {m.classes?.onLeaveExcludedCount > 0 && (
              <p>On approved leave: {m.classes.onLeaveExcludedCount} excluded</p>
            )}
            {m.classes?.approvedLeaveDays > 0 && (
              <p>Leave days: {m.classes.approvedLeaveDays}</p>
            )}
          </div>
        </div>

        <div className="rounded-input border border-border bg-bg p-3">
          <p className="text-xs font-medium text-muted">Attendance On Time (48h)</p>
          <p className="mt-1 font-heading text-xl font-bold text-text tabular-nums">
            {attPct != null ? `${attPct}%` : 'No data'}
          </p>
          <div className="mt-1 space-y-0.5 text-xs text-muted">
            <p>
              {m.attendance?.onTimeCount || 0} / {m.attendance?.eligibleCount || 0} eligible
            </p>
            {(m.attendance?.lateCount > 0 || m.attendance?.unmarkedCount > 0) && (
              <p>
                Late: {m.attendance.lateCount} · Unmarked: {m.attendance.unmarkedCount}
              </p>
            )}
            {m.attendance?.inWindowPendingCount > 0 && (
              <p>Within 48h window: {m.attendance.inWindowPendingCount}</p>
            )}
            {m.attendance?.adminMarkedCount > 0 && (
              <p>Marked by admin (excl.): {m.attendance.adminMarkedCount}</p>
            )}
          </div>
        </div>

        <div className="rounded-input border border-border bg-bg p-3">
          <p className="text-xs font-medium text-muted">Topics On Time (48h)</p>
          <p className="mt-1 font-heading text-xl font-bold text-text tabular-nums">
            {topPct != null ? `${topPct}%` : 'No data'}
          </p>
          <div className="mt-1 space-y-0.5 text-xs text-muted">
            <p>
              {m.topics?.onTimeCount || 0} / {m.topics?.eligibleCount || 0} eligible
            </p>
            {(m.topics?.lateCount > 0 || m.topics?.unloggedCount > 0) && (
              <p>
                Late: {m.topics.lateCount} · Unlogged: {m.topics.unloggedCount}
              </p>
            )}
            {m.topics?.inWindowPendingCount > 0 && (
              <p>Within 48h window: {m.topics.inWindowPendingCount}</p>
            )}
            {m.topics?.adminLoggedCount > 0 && (
              <p>Logged by admin (excl.): {m.topics.adminLoggedCount}</p>
            )}
          </div>
        </div>

        <div className="rounded-input border border-border bg-bg p-3">
          <p className="text-xs font-medium text-muted">Doubt Response Median</p>
          <p className="mt-1 font-heading text-xl font-bold text-text">
            {doubtMedian != null ? m.doubts.medianDisplay : 'No data'}
          </p>
          <div className="mt-1 space-y-0.5 text-xs text-muted">
            <p>Replied: {m.doubts?.repliedCount || 0}</p>
            <p>Unanswered: {m.doubts?.unansweredCount || 0}</p>
          </div>
        </div>

        <div className="rounded-input border border-border bg-bg p-3">
          <p className="text-xs font-medium text-muted">Marking Pending</p>
          <p className="mt-1 font-heading text-xl font-bold text-text tabular-nums">
            {markingPending != null ? markingPending : 'No data'}
          </p>
          <p className="mt-1 text-xs text-muted">
            {m.marking?.hasDescriptiveTests
              ? 'Closed descriptive attempts awaiting marks'
              : 'No descriptive tests'}
          </p>
        </div>
      </div>
    </Card>
  );
}

export default function TeacherPerformancePage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const def = defaultRange();

  const [fromDate, setFromDate] = useState(def.fromDate);
  const [toDate, setToDate] = useState(def.toDate);
  const [page, setPage] = useState(1);

  const listQ = useTeachersPerformanceQuery(
    { fromDate, toDate, page, limit: 20 },
    { enabled: isAdmin }
  );
  const ownQ = useTeacherPerformanceDetailQuery(
    user?.id || user?._id,
    { fromDate, toDate },
    { enabled: !isAdmin }
  );

  const isLoading = isAdmin ? listQ.isLoading : ownQ.isLoading;
  const isError = isAdmin ? listQ.isError : ownQ.isError;
  const refetch = isAdmin ? listQ.refetch : ownQ.refetch;
  const items = isAdmin ? listQ.data?.teachers || [] : ownQ.data ? [ownQ.data] : [];
  const meta = isAdmin ? listQ.data?.meta : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAdmin ? 'Teacher Activity Summary' : 'My Teaching Activity'}
        description="Calculated live from classes, attendance, topic logs, doubt replies, and marking queues. No rankings, no overall score, and not linked to salary."
      />

      <Card className="grid gap-3 sm:grid-cols-2 lg:max-w-lg">
        <Input
          label="From date"
          type="date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
        />
        <Input
          label="To date"
          type="date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
        />
      </Card>

      <p className="text-xs text-muted">
        A class enters on-time figures after its 48-hour logging window ends (or once logged on time).
        Later edits never turn an on-time log late. Admin-marked entries, approved leave (even without
        a substitute), and classes covered by substitutes are excluded from your denominator.
      </p>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-44 rounded-card" />
          <Skeleton className="h-44 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState message="Could not load activity metrics." onRetry={refetch} />
      ) : items.length === 0 ? (
        <EmptyState title="No teachers found" description="Try adjusting the date range." />
      ) : (
        <div className="space-y-4">
          {items.map((m) => (
            <TeacherMetricsCard key={m.teacherId} m={m} />
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}
    </div>
  );
}
