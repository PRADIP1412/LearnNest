import { Link } from 'react-router-dom';
import { BookOpen, Eye, Users } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Table,
} from '../../../components/ui/index.js';
import { useBatchesQuery } from '../api/useAcademics.js';

export default function TeacherBatchesPage() {
  const query = useBatchesQuery({ limit: 500 });
  const batches = query.data?.batches || [];

  const columns = [
    {
      key: 'name',
      label: 'Batch',
      render: (b) => (
        <div>
          <p className="font-semibold text-text">{b.name}</p>
          <p className="text-xs text-muted">
            {b.course ? `${b.course.name}${b.course.stream ? ` · ${b.course.stream}` : ''}` : '—'}
          </p>
        </div>
      ),
    },
    { key: 'academicYear', label: 'Year' },
    {
      key: 'students',
      label: 'Students',
      render: (b) => (
        <span className="inline-flex items-center gap-1.5 text-sm">
          <Users className="h-4 w-4 text-muted" aria-hidden="true" />
          {b.activeCount}
        </span>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (b) => (
        <Link
          to={`/teacher/batches/${b.id}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Students</span>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Batches"
        description="Active batches where you are assigned to teach."
        badge={<Badge variant="primary">Teacher</Badge>}
      />

      <Card>
        {query.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-14 rounded-card" />
            <Skeleton className="h-14 rounded-card" />
          </div>
        ) : query.isError ? (
          <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
        ) : batches.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No assigned batches"
            description="Ask your administrator to assign your subjects to an active batch."
          />
        ) : (
          <Table caption="My batches" columns={columns} rows={batches} />
        )}
      </Card>
    </div>
  );
}
