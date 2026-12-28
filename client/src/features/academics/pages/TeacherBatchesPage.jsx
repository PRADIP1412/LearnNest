import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Eye, Search, Users } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Table,
} from '../../../components/ui/index.js';
import { formatCourseLabel, useBatchesQuery } from '../api/useAcademics.js';

export default function TeacherBatchesPage() {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [mediumFilter, setMediumFilter] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const query = useBatchesQuery({
    limit: 500,
    search: debouncedSearch || undefined,
    medium: mediumFilter || undefined,
  });
  const batches = query.data?.batches || [];

  const columns = [
    {
      key: 'name',
      label: 'Batch',
      render: (b) => (
        <div>
          <p className="font-semibold text-text">{b.name}</p>
          <p className="text-xs text-muted">{formatCourseLabel(b.course)}</p>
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

      <Card padding="none">
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-[1fr_180px] sm:px-5">
          <Input
            aria-label="Search my batches"
            placeholder="Search batch name..."
            leftIcon={Search}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <Select
            aria-label="Filter by medium"
            value={mediumFilter}
            onChange={(e) => setMediumFilter(e.target.value)}
            options={[
              { value: '', label: 'All mediums' },
              { value: 'English', label: 'English' },
              { value: 'Gujarati', label: 'Gujarati' },
            ]}
          />
        </div>
        <div className="p-4 sm:p-5">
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
              description="Try clearing your search or ask your administrator to assign your subjects to an active batch."
            />
          ) : (
            <Table caption="My batches" columns={columns} rows={batches} />
          )}
        </div>
      </Card>
    </div>
  );
}
