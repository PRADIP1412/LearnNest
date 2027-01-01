import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  FileText,
  Layers,
  RefreshCw,
  Video,
} from 'lucide-react';
import { apiClient } from '../../../lib/axios.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../../components/ui/index.js';

const STEP_BADGE = {
  completed: { label: 'Done', variant: 'success' },
  in_progress: { label: 'In progress', variant: 'primary' },
  due: { label: 'Due now', variant: 'accent' },
  not_started: { label: 'Not started', variant: 'neutral' },
};

export default function LearningPathPage() {
  const { id: subjectId } = useParams();
  const navigate = useNavigate();

  const query = useQuery({
    queryKey: ['learning-path', subjectId],
    enabled: Boolean(subjectId),
    queryFn: async () => {
      const res = await apiClient.get(`/subjects/${subjectId}/learning-path`);
      return res.data;
    },
  });

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-24 rounded-card" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        title="Learning path unavailable"
        message={query.error?.message || 'Could not load the learning path for this subject.'}
        onRetry={() => query.refetch()}
      />
    );
  }

  const lp = query.data;
  const chapters = lp.chapters || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${lp.subjectName} — Learning Path`}
        description={`${lp.batchName} (${lp.academicYear}) · Chapters open in any order — no locking.`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to={`/syllabus/${subjectId}`}>
              <Button size="sm" variant="secondary">
                <BookOpen className="h-4 w-4" aria-hidden="true" /> Syllabus
              </Button>
            </Link>
            <Button size="sm" variant="ghost" onClick={() => navigate(-1)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
            </Button>
          </div>
        }
      />

      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted">Overall Tracked Progress</p>
          <p className="font-heading text-2xl font-bold tabular-nums text-text">
            {lp.progressPercent !== null ? `${lp.progressPercent}%` : 'No tracked content yet'}
          </p>
          <p className="text-xs text-muted">
            {lp.totalSteps > 0
              ? `${lp.completedSteps} of ${lp.totalSteps} tracked steps completed (notes are not counted in progress).`
              : 'Steps appear automatically once class coverage, recordings, practice tests, or revision items exist.'}
          </p>
        </div>
        {lp.progressPercent !== null && (
          <div className="h-3 w-full max-w-xs overflow-hidden rounded-full bg-border">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${Math.min(100, Math.max(0, lp.progressPercent))}%` }}
            />
          </div>
        )}
      </Card>

      {chapters.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No chapters published yet"
          description="Active syllabus units will appear here as your chapter-wise learning path."
        />
      ) : (
        <div className="space-y-4">
          {chapters.map((ch, idx) => {
            const cov = ch.classCoverage;
            const rec = ch.recordings;
            const prac = ch.practice;
            const rev = ch.revision;
            const hasNotes = ch.notes?.hasUnitPdf || (ch.notes?.items || []).length > 0;

            return (
              <Card
                key={ch.unitId}
                title={`Chapter ${idx + 1}: ${ch.title}`}
                description={
                  ch.progressPercent !== null
                    ? `${ch.completedSteps} / ${ch.totalSteps} tracked steps complete (${ch.progressPercent}%)`
                    : 'No tracked content yet'
                }
                actions={
                  ch.progressPercent !== null ? (
                    <Badge variant={ch.progressPercent === 100 ? 'success' : 'primary'}>
                      {ch.progressPercent}%
                    </Badge>
                  ) : (
                    <Badge variant="neutral">No content</Badge>
                  )
                }
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  {/* 1. Class coverage (NOT student attendance) */}
                  {cov && (
                    <div className="rounded-input border border-border bg-bg/50 p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                          <CheckCircle2 className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                          Class coverage
                        </span>
                        <Badge variant={(STEP_BADGE[cov.status] || STEP_BADGE.not_started).variant}>
                          {(STEP_BADGE[cov.status] || STEP_BADGE.not_started).label}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted">
                        {cov.completedCount} of {cov.totalCount} topics covered in class
                        {cov.partialCount > 0 ? ` (${cov.partialCount} partial)` : ''}. Not attendance.
                      </p>
                    </div>
                  )}

                  {/* 2. Recordings */}
                  {rec && (
                    <div className="rounded-input border border-border bg-bg/50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                          <Video className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                          Recordings
                        </span>
                        <Badge variant={(STEP_BADGE[rec.status] || STEP_BADGE.not_started).variant}>
                          {rec.completedCount}/{rec.totalCount} watched
                        </Badge>
                      </div>
                      <ul className="space-y-1 text-xs">
                        {rec.items.map((r) => (
                          <li key={r.id}>
                            <Link
                              to={`/recordings/${r.id}`}
                              className="inline-flex items-center gap-1.5 text-primary hover:underline"
                            >
                              <span className="truncate">{r.title}</span>
                              {r.watched && <Badge variant="success">Watched</Badge>}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 3. Practice tests (online only, non-voided, open or submitted) */}
                  {prac && (
                    <div className="rounded-input border border-border bg-bg/50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                          <ClipboardList className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                          Practice tests
                        </span>
                        <Badge variant={(STEP_BADGE[prac.status] || STEP_BADGE.not_started).variant}>
                          {prac.status === 'completed' ? 'Done' : 'Open'}
                        </Badge>
                      </div>
                      <ul className="space-y-1 text-xs">
                        {prac.items.map((t) => (
                          <li key={t.id}>
                            <Link
                              to={t.submitted ? `/tests/${t.id}/review` : `/tests/${t.id}/take`}
                              className="inline-flex items-center gap-1.5 text-primary hover:underline"
                            >
                              <span className="truncate">{t.title}</span>
                              <Badge variant={t.submitted ? 'success' : 'accent'}>
                                {t.submitted ? 'Submitted' : 'Start'}
                              </Badge>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 4. Revision status */}
                  {rev && (
                    <div className="rounded-input border border-border bg-bg/50 p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                          <RefreshCw className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                          Revision status
                        </span>
                        <Badge variant={(STEP_BADGE[rev.status] || STEP_BADGE.in_progress).variant}>
                          {(STEP_BADGE[rev.status] || STEP_BADGE.in_progress).label}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted">
                        {rev.masteredCount}/{rev.totalCount} mastered
                        {rev.dueCount > 0 ? ` · ${rev.dueCount} due now` : ''}.{' '}
                        <Link to="/student/revision" className="text-primary hover:underline">
                          Open Revision Loop
                        </Link>
                      </p>
                    </div>
                  )}
                </div>

                {/* Notes & materials (informational ONLY, never counted in progress %) */}
                {hasNotes && (
                  <div className="mt-3 rounded-input border border-border bg-surface p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                        <FileText className="h-4 w-4 text-muted shrink-0" aria-hidden="true" />
                        Notes &amp; materials
                      </span>
                      <span className="text-xs text-muted">Not tracked in progress</span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      {ch.notes.hasUnitPdf && (
                        <Link
                          to={`/syllabus/${subjectId}`}
                          className="inline-flex items-center gap-1 rounded-input border border-border bg-bg px-2.5 py-1 text-text hover:border-primary/50"
                        >
                          Unit PDF
                        </Link>
                      )}
                      {ch.notes.items.map((m) => (
                        <Link
                          key={m.id}
                          to="/student/materials"
                          className="inline-flex items-center gap-1 rounded-input border border-border bg-bg px-2.5 py-1 text-text hover:border-primary/50"
                        >
                          <span className="truncate max-w-[180px]">{m.title}</span>
                          <Badge variant="neutral">{m.kind}</Badge>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

                {!cov && !rec && !prac && !rev && !hasNotes && (
                  <p className="text-xs text-muted">No content has been added for this chapter yet.</p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
