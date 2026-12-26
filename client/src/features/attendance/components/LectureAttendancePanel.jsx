import { useEffect, useState } from 'react';
import { Check, RefreshCw, Save, X } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import {
  useLectureAttendanceQuery,
  useSaveLectureAttendanceMutation,
} from '../api/useAttendance.js';

export function LectureAttendancePanel({ lectureId }) {
  const { toast } = useToast();
  const query = useLectureAttendanceQuery(lectureId);
  const saveMutation = useSaveLectureAttendanceMutation(lectureId);

  const [draft, setDraft] = useState({});
  const [conflict, setConflict] = useState(false);

  const data = query.data;
  const students = data?.students || [];
  const isAlreadyMarked = Boolean(data?.lecture?.attendanceMarked);

  useEffect(() => {
    if (!data) return;
    const next = {};
    for (const s of data.students || []) {
      if (isAlreadyMarked) {
        // NEVER overwrite saved values with "all present" defaults when editing!
        next[s.studentId] = s.savedStatus ?? null;
      } else if (s.suggestedStatus) {
        // Pre-fill live suggestion for review; does NOT count until teacher clicks Save.
        next[s.studentId] = s.suggestedStatus;
      } else {
        // Unmarked class defaults everyone to present (teacher still clicks Save explicitly).
        next[s.studentId] = 'present';
      }
    }
    setDraft(next);
    setConflict(false);
  }, [data?.lecture?.attendanceRevision, data?.lecture?.id, isAlreadyMarked, data?.students?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (query.isPending) return <Skeleton lines={5} />;
  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const missingCount = students.filter((s) => draft[s.studentId] !== 'present' && draft[s.studentId] !== 'absent').length;
  const presentCount = students.filter((s) => draft[s.studentId] === 'present').length;
  const absentCount = students.filter((s) => draft[s.studentId] === 'absent').length;

  const handleSave = async () => {
    if (missingCount > 0) {
      toast({
        tone: 'error',
        title: 'Mark all students first',
        message: `${missingCount} newly added student(s) still need Present or Absent selected.`,
      });
      return;
    }
    try {
      await saveMutation.mutateAsync({
        expectedRevision: data.lecture.attendanceRevision,
        records: students.map((s) => ({
          studentId: s.studentId,
          status: draft[s.studentId],
        })),
      });
      setConflict(false);
      toast({
        tone: 'success',
        title: 'Attendance saved',
        message: `${presentCount} present, ${absentCount} absent.`,
      });
    } catch (err) {
      if (err?.code === 'REVISION_CONFLICT') {
        setConflict(true);
        toast({
          tone: 'warning',
          title: 'Updated by someone else',
          message: 'Refresh to load the latest saved list before saving again.',
        });
        return;
      }
      toast({ tone: 'error', title: 'Could not save attendance', message: err?.message });
    }
  };

  return (
    <Card
      title="Attendance"
      description={
        isAlreadyMarked
          ? `Showing saved attendance (Rev ${data.lecture.attendanceRevision}). Tap to edit, then save.`
          : 'All students default to Present. Tap Absent for anyone missing, then click Save.'
      }
      actions={
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="success">Present: {presentCount}</Badge>
          <Badge variant="danger">Absent: {absentCount}</Badge>
          {missingCount > 0 && <Badge variant="accent">Unmarked: {missingCount}</Badge>}
        </div>
      }
    >
      <div className="space-y-4">
        {data.lecture.liveSuggestionsIncomplete && (
          <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-xs text-text">
            This class switched to YouTube backup, so live join suggestions are incomplete. No one is suggested as absent — please review and mark manually.
          </div>
        )}
        {conflict && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-accent/40 bg-accent/10 p-3 text-xs">
            <span className="text-text font-medium">
              Attendance changed in another session. Refresh to avoid overwriting edits.
            </span>
            <Button size="sm" variant="secondary" leftIcon={RefreshCw} onClick={() => query.refetch()}>
              Refresh
            </Button>
          </div>
        )}

        {!data.canEdit && (
          <div className="rounded-input border border-border bg-bg/60 p-3 text-xs text-muted">
            {data.lecture.status === 'cancelled'
              ? 'This class is cancelled; attendance cannot be marked.'
              : !data.started
                ? 'Attendance opens once the class start time is reached.'
                : 'The 48-hour teacher edit window has closed. Contact an admin to make changes.'}
          </div>
        )}

        {students.length === 0 ? (
          <EmptyState
            title="No eligible students"
            description="No students were enrolled in this batch for this subject on the class date."
          />
        ) : (
          <ul className="space-y-2.5">
            {students.map((s) => {
              const status = draft[s.studentId] || null;
              return (
                <li
                  key={s.studentId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-border bg-bg/50 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-sm text-text">{s.name}</span>
                      {s.suggestedStatus && !isAlreadyMarked && (
                        <Badge variant="primary">
                          Suggested ({s.suggestedStatus}
                          {data.lecture.liveDurationSec > 0
                            ? ` · ${Math.min(100, Math.round(((s.joinedSec || 0) / data.lecture.liveDurationSec) * 100))}%`
                            : ''}
                          )
                        </Badge>
                      )}
                      {s.backdatedAdded && <Badge variant="accent">Added later — unmarked</Badge>}
                      {s.retainedHistory && <Badge variant="neutral">Transferred/Left later</Badge>}
                    </div>
                    <p className="text-xs text-muted">{s.admissionNo || s.username}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!data.canEdit}
                      onClick={() => setDraft((p) => ({ ...p, [s.studentId]: 'present' }))}
                      className={`inline-flex h-11 min-w-[92px] items-center justify-center gap-1.5 rounded-input border px-3 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        status === 'present'
                          ? 'border-success bg-success/15 text-success'
                          : 'border-border bg-surface text-muted hover:border-success/50'
                      }`}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>Present</span>
                    </button>
                    <button
                      type="button"
                      disabled={!data.canEdit}
                      onClick={() => setDraft((p) => ({ ...p, [s.studentId]: 'absent' }))}
                      className={`inline-flex h-11 min-w-[92px] items-center justify-center gap-1.5 rounded-input border px-3 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        status === 'absent'
                          ? 'border-danger bg-danger/15 text-danger'
                          : 'border-border bg-surface text-muted hover:border-danger/50'
                      }`}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>Absent</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {data.canEdit && students.length > 0 && (
          <div className="sticky bottom-3 z-10 flex justify-end pt-2">
            <Button
              size="lg"
              leftIcon={Save}
              loading={saveMutation.isPending}
              disabled={missingCount > 0}
              onClick={handleSave}
              className="w-full sm:w-auto min-h-[48px]"
            >
              {isAlreadyMarked ? 'Save Attendance Changes' : 'Save Attendance'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
