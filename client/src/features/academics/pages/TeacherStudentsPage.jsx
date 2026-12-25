import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquarePlus, Search, Users } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Skeleton,
  Table,
} from '../../../components/ui/index.js';
import { useUsersQuery } from '../../users/api/useUsers.js';

export default function TeacherStudentsPage() {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const query = useUsersQuery({
    page,
    limit: 20,
    search: debouncedSearch || undefined,
  });

  const students = query.data?.users || [];
  const meta = query.data?.meta;

  const columns = [
    {
      key: 'name',
      label: 'Student',
      render: (s) => (
        <div>
          <p className="font-semibold text-text">{s.name}</p>
          <p className="text-xs text-muted">{s.admissionNo || s.username}</p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (s) => (
        <Badge variant={s.status === 'active' ? 'success' : 'danger'}>{s.status}</Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Remarks',
      align: 'right',
      render: (s) => (
        <Link
          to={`/teacher/students/${s.id}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-primary hover:bg-bg whitespace-nowrap"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Remarks</span>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Students"
        description="Students actively enrolled in your assigned batches."
        badge={<Badge variant="primary">Teacher</Badge>}
      />

      <Card padding="none">
        <div className="border-b border-border p-4 sm:px-5">
          <Input
            aria-label="Search students"
            placeholder="Search student name or ID..."
            leftIcon={Search}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {query.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-12 rounded-card" />
              <Skeleton className="h-12 rounded-card" />
            </div>
          ) : query.isError ? (
            <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
          ) : students.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No students found"
              description="Students appear here once enrolled in batches you teach."
            />
          ) : (
            <>
              <Table caption="My students" columns={columns} rows={students} />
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
