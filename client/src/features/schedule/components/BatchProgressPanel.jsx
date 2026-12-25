import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  History,
  Save,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import {
  useBatchProgressQuery,
  useSavePreviouslyCoveredMutation,
  useSaveSubjectTargetsMutation,
} from '../api/useSchedule.js';
import {
  forecastBadgeVariant,
  topicStatusBadgeVariant,
  topicStatusLabel,
} from '../utils/time.js';

export function BatchProgressPanel({ batchId, batch = null, isAdmin = false, isStaff = false }) {
  const { toast } = useToast();
  const progressQuery = useBatchProgressQuery(batchId);
  const saveTargets = useSaveSubjectTargetsMutation(batchId);
  const savePreviouslyCovered = useSavePreviouslyCoveredMutation(batchId);

  const [targetDraft, setTargetDraft] = useState(null); // { subjectId, subjectName, targetDate }
  const [backfillModal, setBackfillModal] = useState(null); // { subject, selectedIds: Set }

  if (progressQuery.isPending) {
    return <Skeleton className="h-48 rounded-card" />;
  }
  if (progressQuery.isError) {
    return <ErrorState message={progressQuery.error?.message} onRetry={() => progressQuery.refetch()} />;
  }

  const subjects = progressQuery.data?.subjects || [];
  if (subjects.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Clock}
          title="No subjects assigned yet"
          description="Once subjects and syllabi are configured, syllabus progress and forecast will appear here."
        />
      </Card>
    );
  }

  const openBackfill = (subject) => {
    const existing = (batch?.previouslyCovered || [])
      .filter((pc) => pc.subjectId === subject.subjectId)
      .map((pc) => pc.topicId);
    setBackfillModal({
      subject,
      selected: new Set(existing),
    });
  };

  const handleSaveTarget = async () => {
    if (!targetDraft) return;
    try {
      const currentTargets = (batch?.subjectTargets || []).filter(
        (t) => t.subjectId !== targetDraft.subjectId
      );
      const nextTargets = [
        ...currentTargets,
        ...(targetDraft.targetDate
          ? [{ subjectId: targetDraft.subjectId, targetDate: targetDraft.targetDate }]
          : []),
      ];
      await saveTargets.mutateAsync({ targets: nextTargets });
      setTargetDraft(null);
      toast({ tone: 'success', title: 'Target date updated' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleSaveBackfill = async () => {
    if (!backfillModal) return;
    try {
      const others = (batch?.previouslyCovered || [])
        .filter((pc) => pc.subjectId !== backfillModal.subject.subjectId)
        .map((pc) => ({
          subjectId: pc.subjectId,
          topicId: pc.topicId,
          coveredBefore: pc.coveredBefore || '',
          note: pc.note || '',
        }));
      const mine = [...backfillModal.selected].map((topicId) => ({
        subjectId: backfillModal.subject.subjectId,
        topicId,
        coveredBefore: '',
        note: 'Previously covered before LearnNest',
      }));
      await savePreviouslyCovered.mutateAsync({ items: [...others, ...mine] });
      setBackfillModal(null);
      toast({ tone: 'success', title: 'Previously covered topics saved' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  return (
    <div className="space-y-4">
      {subjects.map((subj) => {
        const fc = subj.forecast;
        return (
          <Card
            key={subj.subjectId}
            title={subj.subjectName}
            description={`${subj.completedTopicCount}/${subj.activeTopicCount} topics completed (${subj.progressPercent}%) · ${subj.remainingClasses} est. classes left`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={forecastBadgeVariant(fc.status)} icon={fc.status === 'on_track' || fc.status === 'completed' ? CheckCircle2 : fc.status === 'at_risk' ? AlertTriangle : Calendar}>
                  {fc.label}
                </Badge>
                <Link
                  to={`/syllabus/${subj.subjectId}`}
                  className="text-xs font-medium text-primary hover:underline whitespace-nowrap"
                >
                  Full Syllabus
                </Link>
              </div>
            }
          >
            <div className="space-y-4">
              {/* Progress bar + accessible text */}
              <div className="space-y-1.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-bg border border-border">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${subj.progressPercent}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span>
                    Target: <strong className="text-text">{fc.targetDate || 'No target'}</strong>
                    {fc.targetSource === 'batch_end' && ' (batch end date)'}
                    {fc.projectedFinishDate && fc.status === 'on_track' && ` · Projected finish: ${fc.projectedFinishDate}`}
                  </span>
                  {fc.targetDate && (
                    <span>
                      {fc.availableSlots} scheduled slots left before target
                      {fc.needsCoverCount > 0 && (
                        <strong className="ml-1.5 text-accent">
                          · {fc.needsCoverCount} need{fc.needsCoverCount === 1 ? 's' : ''} cover
                        </strong>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={Calendar}
                    onClick={() =>
                      setTargetDraft({
                        subjectId: subj.subjectId,
                        subjectName: subj.subjectName,
                        targetDate: fc.targetSource === 'subject' ? fc.targetDate || '' : '',
                      })
                    }
                  >
                    Set Target Date
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={History}
                    onClick={() => openBackfill(subj)}
                  >
                    Previously Covered
                  </Button>
                </div>
              )}

              {/* Unlogged past lectures reminder (staff only) */}
              {isStaff && subj.notLoggedCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-text">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
                    {subj.notLoggedCount} past {subj.notLoggedCount === 1 ? 'class is' : 'classes are'} not logged yet.
                  </span>
                  {subj.unloggedLectures[0] && (
                    <Link
                      to={`/teacher/lectures/${subj.unloggedLectures[0].id}/log`}
                      className="font-semibold text-primary hover:underline"
                    >
                      Log oldest ({subj.unloggedLectures[0].date})
                    </Link>
                  )}
                </div>
              )}

              {/* Units & topic statuses (in words, not colour only) */}
              {subj.units.length > 0 && (
                <div className="space-y-2.5">
                  {subj.units.map((unit) => (
                    <div key={unit._id} className="rounded-input border border-border bg-bg/50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-text">{unit.title}</p>
                        <span className="text-xs text-muted">
                          {unit.completedTopics}/{unit.totalTopics} completed
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {unit.topics.map((t) => (
                          <li key={t._id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-text break-words">
                              {t.name}
                              {t.previouslyCovered && (
                                <span className="ml-1.5 text-muted">(previously covered)</span>
                              )}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-muted">{t.estimatedClasses}c</span>
                              <Badge variant={topicStatusBadgeVariant(t.status)}>
                                {topicStatusLabel(t.status)}
                              </Badge>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              {subj.retiredCovered?.length > 0 && (
                <div className="text-xs text-muted">
                  <strong className="text-text">History (retired topics):</strong>{' '}
                  {subj.retiredCovered.map((r) => `${r.name} (${topicStatusLabel(r.status)})`).join(', ')}
                </div>
              )}
            </div>
          </Card>
        );
      })}

      {/* Set Target Date Modal */}
      <Modal
        open={Boolean(targetDraft)}
        onClose={() => setTargetDraft(null)}
        title={`Target date — ${targetDraft?.subjectName || ''}`}
        description="Leave blank to fall back to the batch end date (or No target)."
        footer={
          <>
            <Button variant="secondary" onClick={() => setTargetDraft(null)}>Cancel</Button>
            <Button leftIcon={Save} loading={saveTargets.isPending} onClick={handleSaveTarget}>Save</Button>
          </>
        }
      >
        <Input
          label="Target completion date (IST)"
          type="date"
          value={targetDraft?.targetDate || ''}
          onChange={(e) => setTargetDraft((p) => ({ ...p, targetDate: e.target.value }))}
        />
      </Modal>

      {/* Previously Covered Backfill Modal */}
      <Modal
        open={Boolean(backfillModal)}
        onClose={() => setBackfillModal(null)}
        title={`Previously covered — ${backfillModal?.subject.subjectName || ''}`}
        description="Mark topics already taught before LearnNest adoption. They count as Completed in progress and forecasts."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBackfillModal(null)}>Cancel</Button>
            <Button leftIcon={Save} loading={savePreviouslyCovered.isPending} onClick={handleSaveBackfill}>Save</Button>
          </>
        }
      >
        <div className="max-h-80 overflow-y-auto space-y-3 pr-1">
          {backfillModal?.subject.units.map((unit) => (
            <div key={unit._id} className="space-y-1.5">
              <p className="text-xs font-semibold text-muted uppercase">{unit.title}</p>
              {unit.topics.map((t) => {
                const checked = backfillModal.selected.has(t._id);
                return (
                  <label key={t._id} className="flex items-center gap-2 text-sm text-text cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setBackfillModal((prev) => {
                          const next = new Set(prev.selected);
                          if (e.target.checked) next.add(t._id);
                          else next.delete(t._id);
                          return { ...prev, selected: next };
                        });
                      }}
                    />
                    <span>{t.name}</span>
                  </label>
                );
              })}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
