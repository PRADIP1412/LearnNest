import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarOff,
  CheckCircle2,
  Inbox,
  IndianRupee,
  Plus,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Badge, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';
import { useDashboardQuery } from './api/useDashboard.js';
import { SectionFrame, formatPaiseToINR } from './components/SectionFrame.jsx';

// Lazy-load Chart.js ONLY for the admin dashboard (Project Rules §5).
const AdminChartsPanel = lazy(() => import('./components/AdminChartsPanel.jsx'));

export default function AdminDashboardPage() {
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
        <Skeleton className="h-72 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const s = query.data?.sections || {};
  const students = s.students?.data || {};
  const fees = s.collectionsAndDues?.data || {};
  const att = s.attendance?.data || {};
  const admissions = s.pendingAdmissions?.data || {};
  const tickets = s.tickets?.data || {};
  const leaves = s.leaves?.data || {};
  const cover = s.needsCover?.data || {};
  const unbilled = s.unbilledStudents?.data || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Admin'}`}
        description="Operational snapshot and items needing your attention today."
        badge={<Badge variant="accent">Admin</Badge>}
        actions={
          <Link
            to="/admin/users/new"
            className="inline-flex h-10 items-center gap-2 rounded-input bg-primary px-4 text-sm font-medium text-on-primary transition-opacity hover:opacity-90 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add User</span>
          </Link>
        }
      />

      {/* Needs my attention strip first */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/admin/tickets" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Pending Admissions</span>
            <UserPlus className={`h-4 w-4 ${admissions.count > 0 ? 'text-accent' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.pendingAdmissions?.ok === false ? '—' : admissions.count ?? 0}
          </p>
          <p className="text-xs text-muted">Review &amp; approve requests</p>
        </Link>

        <Link to="/admin/tickets" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Open Tickets</span>
            <Inbox className={`h-4 w-4 ${tickets.openTotal > 0 ? 'text-accent' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.tickets?.ok === false ? '—' : tickets.openTotal ?? 0}
          </p>
          <p className="text-xs text-muted">
            {tickets.byKind?.complaint ?? 0} complaints · {tickets.byKind?.inquiry ?? 0} inquiries
          </p>
        </Link>

        <Link to="/admin/leaves" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Leaves &amp; Cover</span>
            <CalendarOff className={`h-4 w-4 ${(leaves.pendingCount > 0 || cover.count > 0) ? 'text-danger' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.leaves?.ok === false || s.needsCover?.ok === false
              ? '—'
              : `${leaves.pendingCount ?? 0} / ${cover.count ?? 0}`}
          </p>
          <p className="text-xs text-muted">Pending leaves / classes needing cover</p>
        </Link>

        <Link to="/admin/fees" className="block rounded-card border border-border bg-surface p-4 hover:border-primary/50 transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">Unbilled Students</span>
            <AlertCircle className={`h-4 w-4 ${unbilled.count > 0 ? 'text-accent' : 'text-muted'}`} aria-hidden="true" />
          </div>
          <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-text">
            {s.unbilledStudents?.ok === false ? '—' : unbilled.count ?? 0}
          </p>
          <p className="text-xs text-muted">Active enrollments without fee plan</p>
        </Link>
      </div>

      {/* Core KPIs */}
      <div className="grid gap-4 lg:grid-cols-3">
        <SectionFrame
          title="Students & Staff"
          linkTo="/admin/users"
          linkLabel="Users"
          section={s.students}
          onRetry={() => query.refetch()}
        >
          <div className="flex items-center gap-3">
            <Users className="h-7 w-7 text-primary shrink-0" aria-hidden="true" />
            <div>
              <p className="font-heading text-2xl font-bold tabular-nums text-text">{students.active ?? 0}</p>
              <p className="text-xs text-muted">
                Active students ({students.inactive ?? 0} inactive) · {students.activeBatches ?? 0} batches · {students.activeTeachers ?? 0} teachers
              </p>
            </div>
          </div>
        </SectionFrame>

        <SectionFrame
          title="Collections & Dues"
          description={fees.fy ? `Financial year ${fees.fy}` : ''}
          linkTo="/admin/fees"
          linkLabel="Fee desk"
          section={s.collectionsAndDues}
          onRetry={() => query.refetch()}
        >
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted flex items-center gap-1.5"><IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />Today</span>
              <span className="font-semibold tabular-nums text-text">{formatPaiseToINR(fees.collectedToday)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">This month</span>
              <span className="font-semibold tabular-nums text-text">{formatPaiseToINR(fees.collectedThisMonth)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">FY net collected</span>
              <span className="font-semibold tabular-nums text-success">{formatPaiseToINR(fees.collectedThisFy)}</span>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-2">
              <span className="text-muted">Total due ({fees.overdueInvoices ?? 0} overdue)</span>
              <span className="font-bold tabular-nums text-danger">{formatPaiseToINR(fees.totalDue)}</span>
            </div>
            {fees.unallocatedPendingCount > 0 && (
              <Badge variant="accent">{fees.unallocatedPendingCount} unallocated payment(s) to review</Badge>
            )}
          </div>
        </SectionFrame>

        <SectionFrame
          title="Attendance (30 Days)"
          linkTo="/admin/attendance"
          linkLabel="Attendance"
          section={s.attendance}
          onRetry={() => query.refetch()}
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-7 w-7 text-success shrink-0" aria-hidden="true" />
            <div>
              <p className="font-heading text-2xl font-bold tabular-nums text-text">
                {att.percentage !== null && att.percentage !== undefined ? `${att.percentage}%` : 'No classes yet'}
              </p>
              <p className="text-xs text-muted">
                {att.present ?? 0} present · {att.absent ?? 0} absent
              </p>
              <p className="mt-1 text-xs font-medium text-danger">
                {att.lowAttendanceStudents ?? 0} student(s) below {att.threshold ?? 75}% threshold
              </p>
            </div>
          </div>
        </SectionFrame>
      </div>

      {/* Lazy-loaded Chart.js panel */}
      {s.charts?.ok === false ? (
        <SectionFrame title="Analytics" section={s.charts} onRetry={() => query.refetch()} />
      ) : (
        <Suspense
          fallback={
            <Card>
              <Skeleton className="h-64 w-full rounded-card" />
            </Card>
          }
        >
          <AdminChartsPanel charts={s.charts?.data} />
        </Suspense>
      )}

      {/* Quick jump links */}
      <Card title="Quick Actions">
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/academics" className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-bg px-3 text-sm font-medium text-text hover:border-primary/50">
            Academics
          </Link>
          <Link to="/admin/batches" className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-bg px-3 text-sm font-medium text-text hover:border-primary/50">
            Batches
          </Link>
          <Link to="/admin/leaves" className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-bg px-3 text-sm font-medium text-text hover:border-primary/50">
            <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Cover Queue
          </Link>
          <Link to="/admin/activity-logs" className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-bg px-3 text-sm font-medium text-text hover:border-primary/50">
            Activity Logs
          </Link>
        </div>
      </Card>
    </div>
  );
}
