import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  Info,
  Plus,
  Swords,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery, useCoursesQuery } from '../../academics/api/useAcademics.js';
import {
  useCompetitionsQuery,
  useCreateCompetitionMutation,
} from '../api/useGamification.js';

function statusBadge(status) {
  if (status === 'finalised') {
    return <Badge variant="success" icon={CheckCircle2}>Finalised</Badge>;
  }
  if (status === 'cancelled') {
    return <Badge variant="danger" icon={Ban}>Cancelled</Badge>;
  }
  return <Badge variant="accent" icon={Clock}>Provisional</Badge>;
}

function getTodayISTLocal() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function CompetitionsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const basePath = `/${user?.role || 'student'}/competitions`;

  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const compsQuery = useCompetitionsQuery({
    status: statusFilter || undefined,
    limit: 50,
  });

  const coursesQuery = useCoursesQuery({ limit: 500, status: 'active' }, { enabled: isAdmin && createOpen });
  const batchesQuery = useBatchesQuery({ limit: 500, status: 'active' }, { enabled: isAdmin && createOpen });
  const createMut = useCreateCompetitionMutation();

  const [title, setTitle] = useState('');
  const [courseId, setCourseId] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [selectedBatchIds, setSelectedBatchIds] = useState([]);
  const [startDate, setStartDate] = useState(getTodayISTLocal());
  const [endDate, setEndDate] = useState(getTodayISTLocal());
  const [formError, setFormError] = useState('');

  const courses = coursesQuery.data?.courses || [];
  const allBatches = batchesQuery.data?.batches || [];

  const matchingYearBatches = useMemo(() => {
    return allBatches.filter((b) => {
      if (b.status !== 'active') return false;
      if (courseId && b.course?.id !== courseId && b.courseId !== courseId) return false;
      if (academicYear && b.academicYear !== academicYear) return false;
      return true;
    });
  }, [allBatches, courseId, academicYear]);

  const availableYears = useMemo(() => {
    const yrs = new Set(
      allBatches
        .filter((b) => !courseId || b.course?.id === courseId || b.courseId === courseId)
        .map((b) => b.academicYear)
        .filter(Boolean)
    );
    return [...yrs].sort().reverse();
  }, [allBatches, courseId]);

  const toggleBatch = (id) => {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const resetForm = () => {
    setTitle('');
    setCourseId('');
    setAcademicYear('');
    setSelectedBatchIds([]);
    setStartDate(getTodayISTLocal());
    setEndDate(getTodayISTLocal());
    setFormError('');
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    if (selectedBatchIds.length < 2) {
      setFormError('Select at least 2 batches from the same course and academic year.');
      return;
    }
    try {
      await createMut.mutateAsync({
        title: title.trim(),
        courseId,
        batchIds: selectedBatchIds,
        startDate,
        endDate,
      });
      toast({ title: 'Competition created', tone: 'success' });
      setCreateOpen(false);
      resetForm();
    } catch (err) {
      setFormError(err?.response?.data?.error?.message || err?.message || 'Failed to create competition.');
    }
  };

  const items = compsQuery.data?.items || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batch Competitions"
        description="Friendly XP competitions between batches of the same course and academic year."
        badge={<Badge variant="primary" icon={Swords}>Average XP</Badge>}
        actions={
          isAdmin ? (
            <Button
              onClick={() => {
                resetForm();
                setCreateOpen(true);
              }}
              icon={Plus}
            >
              New Competition
            </Button>
          ) : null
        }
      />

      <div className="flex items-start gap-2 rounded-input border border-border bg-surface p-3.5 text-xs text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>
          Batches are ranked by <strong className="text-text">average XP per eligible student</strong>{' '}
          (enrolled for at least half of the competition days). Please note: batches with more classes
          or assigned work can earn more XP.
        </p>
      </div>

      <div className="max-w-xs">
        <Select
          label="Status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          options={[
            { value: '', label: 'All statuses' },
            { value: 'active', label: 'Provisional (active)' },
            { value: 'finalised', label: 'Finalised' },
            { value: 'cancelled', label: 'Cancelled' },
          ]}
        />
      </div>

      {compsQuery.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : compsQuery.isError ? (
        <ErrorState message={compsQuery.error?.message} onRetry={() => compsQuery.refetch()} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Swords}
            title="No competitions yet"
            description={
              isAdmin
                ? 'Create a competition between two or more active batches in the same course and academic year.'
                : 'No batch competitions involve your batch right now.'
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((comp) => (
            <Link
              key={comp.id}
              to={`${basePath}/${comp.id}`}
              className="block rounded-card border border-border bg-surface p-5 hover:border-primary/50 transition-colors ln-card-shadow space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <h3 className="font-heading text-base font-bold text-text truncate">
                    {comp.title}
                  </h3>
                  <p className="text-xs text-muted">
                    {comp.course
                      ? `${comp.course.name}${comp.course.stream ? ` · ${comp.course.stream}` : ''} (${comp.course.medium})`
                      : ''}{' '}
                    · {comp.academicYear}
                  </p>
                </div>
                {statusBadge(comp.status)}
              </div>

              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="tabular-nums">
                  {comp.startDate} to {comp.endDate} (IST)
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(comp.batches || []).map((b) => (
                  <span
                    key={b.id}
                    className="rounded-full border border-border bg-bg px-2.5 py-0.5 text-xs font-medium text-text"
                  >
                    {b.name}
                  </span>
                ))}
              </div>
            </Link>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Batch Competition"
        description="Pick 2 or more active batches from the same course and academic year."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} loading={createMut.isPending}>
              Create Competition
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="rounded-input border border-danger/40 bg-danger/10 p-3 text-xs font-medium text-danger">
              {formError}
            </div>
          )}

          <Input
            label="Competition Title"
            placeholder="e.g. January Consistency Challenge"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />

          <Select
            label="Course"
            value={courseId}
            onChange={(e) => {
              setCourseId(e.target.value);
              setAcademicYear('');
              setSelectedBatchIds([]);
            }}
            options={[
              { value: '', label: 'Select a course...' },
              ...courses.map((c) => ({
                value: c.id,
                label: `${c.name}${c.stream ? ` · ${c.stream}` : ''} (${c.medium})`,
              })),
            ]}
          />

          <Select
            label="Academic Year"
            value={academicYear}
            onChange={(e) => {
              setAcademicYear(e.target.value);
              setSelectedBatchIds([]);
            }}
            options={[
              { value: '', label: courseId ? 'Select academic year...' : 'Select a course first' },
              ...availableYears.map((y) => ({ value: y, label: y })),
            ]}
            disabled={!courseId}
          />

          {courseId && academicYear && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-text">
                Batches ({selectedBatchIds.length} selected)
              </p>
              {matchingYearBatches.length < 2 ? (
                <p className="text-xs text-muted">
                  Need at least 2 active batches in this course and academic year.
                </p>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto rounded-input border border-border bg-bg p-2.5">
                  {matchingYearBatches.map((b) => {
                    const checked = selectedBatchIds.includes(b.id);
                    return (
                      <label
                        key={b.id}
                        className="flex items-center gap-2.5 text-sm text-text cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBatch(b.id)}
                          className="h-4 w-4 accent-primary"
                        />
                        <span>{b.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Start Date (IST)"
              type="date"
              min={getTodayISTLocal()}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
            <Input
              label="End Date (IST)"
              type="date"
              min={startDate || getTodayISTLocal()}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
