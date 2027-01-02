import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Eye,
  Plus,
  Search,
  UserX,
  Users,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  Tabs,
} from '../../../components/ui/index.js';
import { useUsersQuery } from '../api/useUsers.js';

const ROLE_TABS = [
  { value: '', label: 'All' },
  { value: 'student', label: 'Students' },
  { value: 'teacher', label: 'Teachers' },
  { value: 'parent', label: 'Parents' },
  { value: 'accountant', label: 'Accountants' },
  { value: 'admin', label: 'Admins' },
];

const ROLE_BADGE_VARIANT = {
  admin: 'accent',
  teacher: 'primary',
  student: 'success',
  parent: 'neutral',
  accountant: 'neutral',
};

export default function UsersListPage() {
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const query = useUsersQuery({
    page,
    limit: 20,
    role: role || undefined,
    status: status || undefined,
    search: debouncedSearch || undefined,
  });

  const users = query.data?.users || [];
  const meta = query.data?.meta;

  const columns = [
    {
      key: 'name',
      label: 'User',
      render: (u) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar name={u.name} src={u.avatar?.url} size="sm" />
          <div className="min-w-0 flex-1 text-left">
            <p className="font-semibold text-text truncate">{u.name}</p>
            <p className="text-xs text-muted break-words sm:truncate">
              @{u.username}
              {u.admissionNo && u.admissionNo.toLowerCase() !== u.username ? ` · ${u.admissionNo}` : ''}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      label: 'Role',
      render: (u) => (
        <Badge variant={ROLE_BADGE_VARIANT[u.role] || 'neutral'}>
          {u.role.charAt(0).toUpperCase() + u.role.slice(1)}
        </Badge>
      ),
    },
    {
      key: 'contact',
      label: 'Contact',
      render: (u) => (
        <div className="text-sm">
          <p className="text-text">{u.email || '—'}</p>
          <p className="text-xs text-muted">{u.phone || ''}</p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (u) => (
        <Badge
          variant={u.status === 'active' ? 'success' : 'danger'}
          icon={u.status === 'active' ? CheckCircle2 : UserX}
        >
          {u.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (u) => (
        <Link
          to={`/admin/users/${u.id}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>View</span>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description="Manage students, teachers, parents, and administrator accounts."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/admin/users/import"
              className="inline-flex h-10 items-center gap-2 rounded-input border border-border bg-surface px-4 text-sm font-medium text-text hover:border-primary/50 whitespace-nowrap"
            >
              <span>Import CSV</span>
            </Link>
            <Link
              to="/admin/users/new"
              className="inline-flex h-10 items-center gap-2 rounded-input bg-primary px-4 text-sm font-medium text-on-primary transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add User</span>
            </Link>
          </div>
        }
      />

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            items={ROLE_TABS}
            value={role}
            onChange={(next) => {
              setRole(next);
              setPage(1);
            }}
            ariaLabel="Filter users by role"
          />
        </div>

        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-[1fr_180px] sm:px-5">
          <Input
            aria-label="Search users"
            placeholder="Search by name, username, student ID, email, or phone..."
            leftIcon={Search}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {query.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-14 rounded-card" />
              <Skeleton className="h-14 rounded-card" />
              <Skeleton className="h-14 rounded-card" />
            </div>
          ) : query.isError ? (
            <ErrorState
              title="Could not load users"
              message={query.error?.message}
              onRetry={() => query.refetch()}
            />
          ) : users.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No matching users"
              description={
                debouncedSearch || role || status
                  ? 'Try adjusting your search or filter criteria.'
                  : 'Create your first student, teacher, or parent account.'
              }
              action={
                <Link
                  to="/admin/users/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-input bg-primary px-3.5 text-sm font-medium text-on-primary hover:opacity-90"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add User</span>
                </Link>
              }
            />
          ) : (
            <>
              <Table caption="LearnNest users list" columns={columns} rows={users} />
              {meta && (
                <Pagination
                  page={meta.page}
                  totalPages={meta.totalPages}
                  total={meta.total}
                  onPageChange={setPage}
                />
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
