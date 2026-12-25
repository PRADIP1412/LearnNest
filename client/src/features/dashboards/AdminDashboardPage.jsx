import { Link } from 'react-router-dom';
import { History, Plus, Users } from 'lucide-react';
import { Badge, Card, PageHeader } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';

export default function AdminDashboardPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Admin'}`}
        description="Manage accounts, review audit activity, and configure upcoming institute modules."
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

      <div className="grid gap-4 sm:grid-cols-2">
        <Card title="User Management" description="Students, teachers, parents, and admins.">
          <Link
            to="/admin/users"
            className="inline-flex h-9 items-center gap-2 rounded-input border border-border bg-bg px-3.5 text-sm font-medium text-text hover:border-primary/60"
          >
            <Users className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Open Users</span>
          </Link>
        </Card>

        <Card title="Activity Logs" description="Read-only audit log of account changes.">
          <Link
            to="/admin/activity-logs"
            className="inline-flex h-9 items-center gap-2 rounded-input border border-border bg-bg px-3.5 text-sm font-medium text-text hover:border-primary/60"
          >
            <History className="h-4 w-4 text-accent" aria-hidden="true" />
            <span>View Logs</span>
          </Link>
        </Card>
      </div>
    </div>
  );
}
