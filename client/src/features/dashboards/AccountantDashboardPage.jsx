import { Link } from 'react-router-dom';
import { ArrowRight, IndianRupee, Wallet } from 'lucide-react';
import { Button, Card, PageHeader, StatCard } from '../../components/ui/index.js';
import { formatPaise } from '../../lib/formatters.js';
import { useDashboardQuery } from './api/useDashboard.js';
import { SectionFrame } from './components/SectionFrame.jsx';

export default function AccountantDashboardPage() {
  const query = useDashboardQuery();
  const s = query.data?.sections || {};
  const fees = s.fees?.data;
  const defaulters = s.defaulters?.data;
  const notBilled = s.notBilled?.data;
  const salaries = s.salaries?.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts Overview"
        description="Collections, pending fees, and teacher salary records."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/accountant/fees">
              <Button variant="secondary" size="sm" leftIcon={IndianRupee}>
                Fee Desk
              </Button>
            </Link>
            <Link to="/accountant/salaries">
              <Button size="sm" leftIcon={Wallet}>
                Salaries
              </Button>
            </Link>
          </div>
        }
      />

      <SectionFrame
        title="Fee Collections"
        description={fees ? `Financial year ${fees.fyCode}` : 'Today, this month, and overdue balance.'}
        linkTo="/accountant/fees"
        linkLabel="Open Fee Desk"
        section={s.fees}
        isLoading={query.isLoading}
        onRetry={() => query.refetch()}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Today Net" value={formatPaise(fees?.todayNet || 0)} />
          <StatCard label="This Month Net" value={formatPaise(fees?.monthNet || 0)} />
          <StatCard label={`${fees?.fyCode || 'FY'} Net`} value={formatPaise(fees?.fyNet || 0)} />
          <StatCard label="Overdue Dues" value={formatPaise(fees?.overdueTotal || 0)} tone="danger" />
        </div>
      </SectionFrame>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-muted">Defaulters</p>
            <p className="mt-1 font-heading text-3xl font-bold text-text tabular-nums">
              {defaulters ? defaulters.count : '—'}
            </p>
            <p className="mt-1 text-xs text-muted">Students with overdue dues or unpaid fines.</p>
          </div>
          <Link to="/accountant/fees" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            View defaulters <ArrowRight className="h-4 w-4" />
          </Link>
        </Card>

        <Card className="flex flex-col justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-muted">Not Billed</p>
            <p className="mt-1 font-heading text-3xl font-bold text-text tabular-nums">
              {notBilled ? notBilled.count : '—'}
            </p>
            <p className="mt-1 text-xs text-muted">Active enrollments without generated invoices.</p>
          </div>
          <Link to="/accountant/fees" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Generate invoices <ArrowRight className="h-4 w-4" />
          </Link>
        </Card>

        <Card className="flex flex-col justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-muted">Teacher Salaries</p>
            <p className="mt-1 font-heading text-3xl font-bold text-text tabular-nums">
              {salaries ? salaries.draftCount : '—'}
            </p>
            <p className="mt-1 text-xs text-muted">
              Draft(s) pending · {salaries ? salaries.paidThisMonthCount : 0} paid for {salaries?.month || 'this month'}
            </p>
          </div>
          <Link to="/accountant/salaries" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Manage salaries <ArrowRight className="h-4 w-4" />
          </Link>
        </Card>
      </div>
    </div>
  );
}
