import { BookOpen, Layers } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../../components/ui/index.js';
import { useBatchesQuery, useBatchQuery } from '../api/useAcademics.js';

export default function StudentBatchPage() {
  const batchesQuery = useBatchesQuery({ limit: 5 });
  const firstBatchId = batchesQuery.data?.batches?.[0]?.id || '';
  const detailQuery = useBatchQuery(firstBatchId, { enabled: Boolean(firstBatchId) });

  if (batchesQuery.isPending || (firstBatchId && detailQuery.isPending)) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (batchesQuery.isError) {
    return <ErrorState message={batchesQuery.error?.message} onRetry={() => batchesQuery.refetch()} />;
  }

  const batch = detailQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Batch"
        description="Your active enrollment, subjects, and assigned teachers."
        badge={<Badge variant="success">Student</Badge>}
      />

      {!batch ? (
        <Card>
          <EmptyState
            icon={Layers}
            title="Not enrolled yet"
            description="Once your administrator enrolls you into a batch, your subjects and teachers will appear here."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          <Card
            title={batch.name}
            description={`${batch.course?.name || ''}${batch.course?.stream ? ` · ${batch.course.stream}` : ''} · Academic Year ${batch.academicYear}`}
          >
            <p className="text-sm text-muted">
              Enrolled since: <strong className="text-text">{batch.myEnrollment?.from || '—'}</strong>
            </p>
          </Card>

          <Card title="My Subjects & Teachers">
            {(batch.myEnrollment?.subjects || []).length === 0 ? (
              <EmptyState icon={BookOpen} title="No subjects assigned yet" />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {batch.myEnrollment.subjects.map((subj) => {
                  const teacher = (batch.teaching || []).find(
                    (t) => t.subjectId === subj.id
                  );
                  return (
                    <li
                      key={subj.id}
                      className="rounded-input border border-border bg-bg p-3.5 text-sm space-y-1"
                    >
                      <p className="font-semibold text-text">{subj.name}</p>
                      <p className="text-xs text-muted">
                        Teacher: {teacher?.teacherName || 'To be assigned'}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
