import { useState } from 'react';
import { CheckSquare } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
} from '../../../components/ui/index.js';
import { useBatchesQuery, useBatchQuery } from '../../academics/api/useAcademics.js';
import { useAttendanceReportQuery } from '../api/useAttendance.js';
import { MissedTopicsCard } from '../components/MissedTopicsCard.jsx';

export default function ParentAttendancePage() {
  const batchesQuery = useBatchesQuery({ limit: 500 });
  const firstBatchId = batchesQuery.data?.batches?.[0]?.id || '';
  const detailQuery = useBatchQuery(firstBatchId, { enabled: Boolean(firstBatchId) });
  const [selectedChildId, setSelectedChildId] = useState('');

  const children = detailQuery.data?.children || [];
  const activeChildId = selectedChildId || children[0]?.studentId || '';

  const reportQuery = useAttendanceReportQuery(
    activeChildId ? { studentId: activeChildId } : {},
    { enabled: Boolean(activeChildId) || (!firstBatchId && !batchesQuery.isPending) }
  );

  if (batchesQuery.isPending || reportQuery.isPending) return <Skeleton lines={5} />;
  if (reportQuery.isError) return <ErrorState message={reportQuery.error?.message} onRetry={() => reportQuery.refetch()} />;

  const { overall, bySubject = [], records = [], threshold = 75 } = reportQuery.data || {};
  const pctText = overall?.percentage === null || overall?.percentage === undefined
    ? 'No classes yet'
    : `${overall.percentage}%`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Child Attendance"
        description={`Marked, non-cancelled classes only. Alert threshold: below ${threshold}% after 5 classes.`}
        badge={<Badge variant="neutral">Parent</Badge>}
        actions={
          children.length > 1 && (
            <div className="w-56">
              <Select
                aria-label="Select child"
                value={activeChildId}
                onChange={(e) => setSelectedChildId(e.target.value)}
                options={children.map((c) => ({
                  value: c.studentId,
                  label: `${c.name} (${c.admissionNo || c.username})`,
                }))}
              />
            </div>
          )
        }
      />

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Overall" value={pctText} />
        <StatCard label="Present" value={overall?.present ?? 0} />
        <StatCard label="Absent" value={overall?.absent ?? 0} />
        <StatCard label="Total marked" value={overall?.total ?? 0} />
      </div>

      <Card title="By Subject">
        {bySubject.length === 0 ? (
          <EmptyState icon={CheckSquare} title="No classes yet" />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {bySubject.map((s) => (
              <li key={`${s.subjectId}:${s.academicYear}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">{s.subjectName}</p>
                  <p className="text-xs text-muted">{s.academicYear} · {s.present}/{s.total} present</p>
                </div>
                <Badge variant={s.percentage === null ? 'neutral' : s.isLow ? 'danger' : 'success'}>
                  {s.percentage === null ? 'No classes yet' : `${s.percentage}%${s.isLow ? ' — Low' : ''}`}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {activeChildId && <MissedTopicsCard studentId={activeChildId} />}

      <Card title="Recent Classes">
        {records.length === 0 ? (
          <EmptyState title="No classes yet" />
        ) : (
          <ul className="space-y-2 text-sm">
            {records.slice(0, 20).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                <div>
                  <p className="font-semibold text-text">{r.studentName} — {r.subjectName}</p>
                  <p className="text-xs text-muted">{r.batchName} · {r.date}</p>
                </div>
                <Badge variant={r.status === 'present' ? 'success' : 'danger'}>
                  {r.status === 'present' ? 'Present' : 'Absent'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
