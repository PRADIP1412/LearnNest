import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Archive,
  CheckCircle2,
  Eye,
  Layers,
  Plus,
  Search,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DatePicker,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  useToast,
} from '../../../components/ui/index.js';
import {
  formatCourseLabel,
  useBatchesQuery,
  useCoursesQuery,
  useCreateBatchMutation,
} from '../api/useAcademics.js';

const MEDIUM_OPTIONS = [
  { value: 'English', label: 'English' },
  { value: 'Gujarati', label: 'Gujarati' },
];

export default function BatchesListPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [mediumFilter, setMediumFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [courseId, setCourseId] = useState('');
  const [name, setName] = useState('');
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [capacity, setCapacity] = useState('30');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const coursesQuery = useCoursesQuery({ limit: 500 });
  const batchesQuery = useBatchesQuery({
    page,
    limit: 20,
    medium: courseFilter ? undefined : mediumFilter || undefined,
    courseId: courseFilter || undefined,
    status: statusFilter || undefined,
    search: debouncedSearch || undefined,
  });
  const createMutation = useCreateBatchMutation();

  const allCourses = coursesQuery.data?.courses || [];
  const filteredCourseOptions = allCourses.filter(
    (c) => !mediumFilter || (c.medium || 'English') === mediumFilter
  );
  const activeCourses = allCourses.filter((c) => c.status === 'active');
  const batches = batchesQuery.data?.batches || [];
  const meta = batchesQuery.data?.meta;

  const openCreateModal = () => {
    setCourseId(activeCourses[0]?.id || '');
    setName('');
    setAcademicYear('2026-27');
    setCapacity('30');
    setStartDate('');
    setEndDate('');
    setCreateOpen(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const batch = await createMutation.mutateAsync({
        courseId,
        name: name.trim(),
        academicYear: academicYear.trim(),
        capacity: Number(capacity),
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      setCreateOpen(false);
      toast({ tone: 'success', title: 'Batch created' });
      navigate(`/admin/batches/${batch.id}`);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not create batch', message: err?.message });
    }
  };

  const columns = [
    {
      key: 'name',
      label: 'Batch',
      render: (b) => (
        <div>
          <p className="font-semibold text-text">{b.name}</p>
          <p className="text-xs text-muted">
            {formatCourseLabel(b.course)}
          </p>
        </div>
      ),
    },
    { key: 'academicYear', label: 'Year' },
    {
      key: 'seats',
      label: 'Seats',
      render: (b) => (
        <span className="tabular-nums font-medium">
          {b.activeCount} / {b.capacity}
        </span>
      ),
    },
    {
      key: 'teaching',
      label: 'Subjects',
      render: (b) => <span className="text-muted">{b.teaching?.length || 0} assigned</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (b) => (
        <Badge
          variant={b.status === 'active' ? 'success' : 'neutral'}
          icon={b.status === 'active' ? CheckCircle2 : Archive}
        >
          {b.status === 'active' ? 'Active' : 'Archived'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (b) => (
        <Link
          to={`/admin/batches/${b.id}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Manage</span>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batches"
        description="Create batches, assign qualified teachers, and manage student enrollments."
        actions={
          <Button
            leftIcon={Plus}
            disabled={activeCourses.length === 0}
            onClick={openCreateModal}
          >
            Add Batch
          </Button>
        }
      />

      <Card padding="none">
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-[1fr_160px_220px_160px] sm:px-5">
          <Input
            aria-label="Search batches"
            placeholder="Search batch name..."
            leftIcon={Search}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <Select
            aria-label="Filter by medium"
            value={mediumFilter}
            onChange={(e) => {
              setMediumFilter(e.target.value);
              setCourseFilter('');
              setPage(1);
            }}
            options={[
              { value: '', label: 'All mediums' },
              ...MEDIUM_OPTIONS,
            ]}
          />
          <Select
            aria-label="Filter by course"
            value={courseFilter}
            onChange={(e) => {
              setCourseFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: `All courses (${filteredCourseOptions.length})` },
              ...filteredCourseOptions.map((c) => ({
                value: c.id,
                label: formatCourseLabel(c),
              })),
            ]}
          />
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'archived', label: 'Archived' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {batchesQuery.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-14 rounded-card" />
              <Skeleton className="h-14 rounded-card" />
            </div>
          ) : batchesQuery.isError ? (
            <ErrorState message={batchesQuery.error?.message} onRetry={() => batchesQuery.refetch()} />
          ) : batches.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No batches found"
              description={
                activeCourses.length === 0
                  ? 'Create a course in Academics first.'
                  : 'Create your first batch to assign teachers and enroll students.'
              }
              action={
                activeCourses.length > 0 && (
                  <Button size="sm" onClick={openCreateModal}>Add Batch</Button>
                )
              }
            />
          ) : (
            <>
              <Table caption="Batches list" columns={columns} rows={batches} />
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

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Batch"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-batch-form" loading={createMutation.isPending}>
              Create Batch
            </Button>
          </>
        }
      >
        <form id="create-batch-form" onSubmit={handleCreate} className="space-y-4">
          <Select
            label="Course"
            required
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            options={activeCourses.map((c) => ({
              value: c.id,
              label: formatCourseLabel(c),
            }))}
          />
          <Input
            label="Batch name"
            required
            placeholder="e.g. Morning Batch A"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Academic year"
              required
              placeholder="2026-27"
              hint="Format: YYYY-YY (e.g. 2026-27)"
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
            />
            <Input
              label="Capacity"
              type="number"
              min={1}
              required
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <DatePicker label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <DatePicker label="End date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </form>
      </Modal>
    </div>
  );
}
