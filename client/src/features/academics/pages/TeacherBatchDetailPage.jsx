import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, MessageSquarePlus, Users } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Table,
} from '../../../components/ui/index.js';
import { useBatchQuery } from '../api/useAcademics.js';
import { TimetableListCompact } from '../../schedule/components/TimetableListCompact.jsx';
import { BatchProgressPanel } from '../../schedule/components/BatchProgressPanel.jsx';

export default function TeacherBatchDetailPage() {
  const { id } = useParams();
  const query = useBatchQuery(id);

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return <ErrorState message={query.error?.message || 'Batch not found.'} onRetry={() => query.refetch()} />;
  }

  const batch = query.data;
  const students = batch.students || [];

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
          to={`/teacher/students/${s.studentId}`}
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
        title={batch.name}
        description={`${batch.course?.name || ''}${batch.course?.stream ? ` · ${batch.course.stream}` : ''} · ${batch.academicYear}`}
        badge={<Badge variant="primary">{students.length} students</Badge>}
        actions={
          <Link
            to="/teacher/batches"
            className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>My Batches</span>
          </Link>
        }
      />

      <Card title="Teaching Assignments">
        <div className="flex flex-wrap gap-2">
          {(batch.teaching || []).map((t) => (
            <Link
              key={`${t.subjectId}-${t.teacherId}`}
              to={`/syllabus/${t.subjectId}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-3 py-1 text-xs font-medium text-text hover:border-primary/50 hover:text-primary transition-colors"
            >
              <span>{t.subjectName}: {t.teacherName}</span>
              <span className="text-primary">· Syllabus</span>
            </Link>
          ))}
        </div>
      </Card>

      <Card
        title="Enrolled Students"
        description="Private contact details, documents, consent, and fee concession data are restricted."
      >
        {students.length === 0 ? (
          <EmptyState icon={Users} title="No students enrolled yet" />
        ) : (
          <Table caption="Batch students" columns={columns} rows={students} rowKey={(s) => s.studentId} />
        )}
      </Card>

      <TimetableListCompact slots={batch.slots || []} title="My Weekly Timetable (this batch)" />

      <div className="space-y-3">
        <h2 className="font-heading text-lg font-semibold text-text">Syllabus Progress &amp; Forecast</h2>
        <BatchProgressPanel batchId={batch.id} isStaff />
      </div>
    </div>
  );
}
