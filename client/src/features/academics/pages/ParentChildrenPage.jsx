import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Layers, Users } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../../components/ui/index.js';
import { useBatchesQuery, useBatchQuery } from '../api/useAcademics.js';
import { useUserQuery } from '../../users/api/useUsers.js';
import {
  TimetableListCompact,
  UpcomingEventsCompact,
} from '../../schedule/components/TimetableListCompact.jsx';
import { UpcomingClassesCompact } from '../../schedule/components/UpcomingClassesCompact.jsx';
import { BatchProgressPanel } from '../../schedule/components/BatchProgressPanel.jsx';
import { ChildXpCard } from '../../gamification/components/ChildXpCard.jsx';

export default function ParentChildrenPage() {
  const batchesQuery = useBatchesQuery({ limit: 500 });
  const [selectedChildId, setSelectedChildId] = useState('');

  // Extract unique linked children from active batch summaries? Better: useBatchQuery isn't needed if parent queries batches first.
  const batches = batchesQuery.data?.batches || [];
  const firstBatchId = batches[0]?.id || '';

  return (
    <ParentChildrenInner
      batchesQuery={batchesQuery}
      batches={batches}
      firstBatchId={firstBatchId}
      selectedChildId={selectedChildId}
      setSelectedChildId={setSelectedChildId}
    />
  );
}

function ChildRemarksPanel({ childId }) {
  const query = useUserQuery(childId, { enabled: Boolean(childId) });

  if (query.isPending) return <Skeleton lines={3} />;
  if (query.isError) return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;

  const remarks = query.data?.studentProfile?.remarks || [];
  if (remarks.length === 0) {
    return (
      <EmptyState
        icon={Eye}
        title="No teacher remarks shared"
        description="Only remarks marked visible to parents appear here."
      />
    );
  }

  return (
    <ul className="space-y-3">
      {remarks.map((r, idx) => (
        <li key={idx} className="rounded-input border border-border bg-bg p-3.5 text-sm space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-text">{r.teacherName || 'Teacher'}</span>
            <Badge variant="success" icon={Eye}>Visible</Badge>
          </div>
          <p className="text-text">{r.text}</p>
          <p className="text-xs text-muted">
            {new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
          </p>
        </li>
      ))}
    </ul>
  );
}

function ParentChildrenInner({
  batchesQuery,
  batches,
  selectedChildId,
  setSelectedChildId,
}) {
  // Fetch batch details for all active child batches in parallel using a single hook per batch via helper component.
  const [discoveredChildren, setDiscoveredChildren] = useState([]);

  const handleDiscover = useCallback((list) => {
    setDiscoveredChildren((prev) => {
      const map = new Map(prev.map((c) => [c.studentId, c]));
      let changed = false;
      for (const item of list) {
        if (!map.has(item.studentId)) {
          map.set(item.studentId, item);
          changed = true;
        }
      }
      return changed ? [...map.values()] : prev;
    });
  }, []);

  const activeChildId = selectedChildId || discoveredChildren[0]?.studentId || '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Children"
        description="Switch between your linked children to view their active batch and teacher feedback."
        badge={<Badge variant="neutral">Parent</Badge>}
      />

      {batchesQuery.isPending ? (
        <Skeleton className="h-44 rounded-card" />
      ) : batchesQuery.isError ? (
        <ErrorState message={batchesQuery.error?.message} onRetry={() => batchesQuery.refetch()} />
      ) : batches.length === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No enrolled children found"
            description="Once your child is linked and enrolled in an active batch, details will appear here."
          />
        </Card>
      ) : (
        <>
          <div className="grid gap-4">
            {batches.map((b) => (
              <ParentBatchCard
                key={b.id}
                batchSummary={b}
                onSelectChild={(child) => setSelectedChildId(child.studentId)}
                selectedChildId={activeChildId}
                onDiscover={handleDiscover}
              />
            ))}
          </div>

          {discoveredChildren.length > 0 && (
            <>
              <ChildXpCard childId={activeChildId} />
              <Card
                title="Teacher Feedback"
                description="Showing remarks shared with parents only."
                actions={
                  discoveredChildren.length > 1 && (
                    <div className="w-56">
                      <Select
                        aria-label="Select child"
                        value={activeChildId}
                        onChange={(e) => setSelectedChildId(e.target.value)}
                        options={discoveredChildren.map((c) => ({
                          value: c.studentId,
                          label: `${c.name} (${c.admissionNo || c.username})`,
                        }))}
                      />
                    </div>
                  )
                }
              >
                <ChildRemarksPanel childId={activeChildId} />
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}

function ParentBatchCard({ batchSummary, onDiscover, onSelectChild, selectedChildId }) {
  const detailQuery = useBatchQuery(batchSummary.id);
  const children = detailQuery.data?.children || [];

  useEffect(() => {
    if (children.length > 0) {
      onDiscover(children);
    }
  }, [children, onDiscover]);

  return (
    <Card
      title={batchSummary.name}
      description={`${batchSummary.course?.name || ''}${batchSummary.course?.stream ? ` · ${batchSummary.course.stream}` : ''} · ${batchSummary.academicYear}`}
      actions={<Badge variant="primary" icon={Layers}>Active</Badge>}
    >
      <div className="space-y-3">
        {detailQuery.isPending ? (
          <Skeleton lines={2} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {children.map((c) => (
                <button
                  key={c.studentId}
                  type="button"
                  onClick={() => onSelectChild(c)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    selectedChildId === c.studentId
                      ? 'border-primary bg-primary/12 text-primary'
                      : 'border-border bg-bg text-text hover:border-primary/50'
                  }`}
                >
                  {c.name} ({c.admissionNo || c.username})
                </button>
              ))}
            </div>
            {(batchSummary.teaching || []).length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {batchSummary.teaching.map((t) => (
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
            )}
            {(detailQuery.data?.slots || []).length > 0 && (
              <div className="pt-2">
                <TimetableListCompact slots={detailQuery.data.slots} title="Weekly Timetable" />
              </div>
            )}
            <div className="pt-2">
              <UpcomingClassesCompact batchId={batchSummary.id} />
            </div>
            <div className="pt-2 space-y-2">
              <p className="text-xs font-semibold uppercase text-muted">Syllabus Progress &amp; Forecast</p>
              <BatchProgressPanel batchId={batchSummary.id} isStaff={false} />
            </div>
            <UpcomingEventsCompact />
          </>
        )}
      </div>
    </Card>
  );
}
