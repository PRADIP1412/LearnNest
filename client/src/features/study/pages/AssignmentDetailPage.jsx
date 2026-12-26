import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Archive, ArrowLeft, Download, RotateCcw } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  openExpiringFile,
  useAssignmentDetail,
  useAssignmentSubmissions,
  useGradeSubmission,
  useReturnSubmission,
  useSubmitAssignment,
  useUpdateAssignment,
} from '../api/useStudy.js';
import { StudyFileUploader } from '../components/StudyFileUploader.jsx';

const STATUS_BADGE = {
  graded: { variant: 'success', label: 'Graded' },
  submitted: { variant: 'primary', label: 'Submitted' },
  late: { variant: 'accent', label: 'Late' },
  missing: { variant: 'danger', label: 'Missing' },
  optional: { variant: 'neutral', label: 'Optional' },
  returned: { variant: 'accent', label: 'Returned' },
};

function fmtTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AssignmentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  const isStudent = user?.role === 'student';

  const [subFilter, setSubFilter] = useState('');
  const [myFiles, setMyFiles] = useState([]);
  const [gradeDrafts, setGradeDrafts] = useState({}); // subId -> { marks, feedback }

  const detailQuery = useAssignmentDetail(id);
  const subsQuery = useAssignmentSubmissions(id, subFilter, { enabled: isStaff });
  const submitMut = useSubmitAssignment(id);
  const gradeMut = useGradeSubmission(id);
  const returnMut = useReturnSubmission(id);
  const updateMut = useUpdateAssignment();

  if (detailQuery.isPending) return <Skeleton lines={6} />;
  if (detailQuery.isError) {
    return <ErrorState message={detailQuery.error?.message} onRetry={() => detailQuery.refetch()} />;
  }

  const a = detailQuery.data;
  const sb = a.studentStatus ? STATUS_BADGE[a.studentStatus] : null;
  const rows = subsQuery.data?.rows || [];

  const handleSubmit = async () => {
    if (!myFiles.length) {
      toast({ tone: 'error', title: 'Attach at least one file first' });
      return;
    }
    try {
      const res = await submitMut.mutateAsync(myFiles.map((f) => ({ publicId: f.publicId, name: f.name })));
      setMyFiles([]);
      toast({
        tone: 'success',
        title: res.submission?.isLate ? 'Submitted (Late)' : 'Submitted',
        message: 'Your submission has been saved.',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not submit', message: err?.message });
    }
  };

  const handleGrade = async (row) => {
    const sub = row.submission;
    const draft = gradeDrafts[sub.id] || {
      marks: sub.marks ?? '',
      feedback: sub.feedback ?? '',
    };
    try {
      await gradeMut.mutateAsync({
        submissionId: sub.id,
        marks: Number(draft.marks),
        feedback: draft.feedback || '',
        expectedRevision: sub.revision,
      });
      toast({ tone: 'success', title: 'Grade saved', message: `${row.studentName}: ${draft.marks}/${a.maxMarks}` });
    } catch (err) {
      toast({
        tone: err?.code === 'REVISION_CONFLICT' ? 'warning' : 'error',
        title: err?.code === 'REVISION_CONFLICT' ? 'Submission changed' : 'Could not grade',
        message: err?.message,
      });
      if (err?.code === 'REVISION_CONFLICT') subsQuery.refetch();
    }
  };

  const handleReturn = async (sub) => {
    try {
      await returnMut.mutateAsync({
        submissionId: sub.id,
        note: 'Please revise and resubmit.',
        expectedRevision: sub.revision,
      });
      toast({ tone: 'success', title: 'Returned for resubmission' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not return submission', message: err?.message });
    }
  };

  const handleArchiveToggle = async () => {
    const next = a.status === 'archived' ? 'active' : 'archived';
    try {
      await updateMut.mutateAsync({ id: a.id, status: next });
      toast({ tone: 'success', title: next === 'archived' ? 'Assignment archived' : 'Assignment restored' });
    } catch (err) {
      toast({ tone: 'error', title: 'Update failed', message: err?.message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        {isStaff && (
          <Button size="sm" variant="outline" onClick={handleArchiveToggle}>
            <Archive className="h-4 w-4" /> {a.status === 'archived' ? 'Restore' : 'Archive'}
          </Button>
        )}
      </div>

      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-heading text-xl font-semibold text-text">{a.title}</h1>
            <p className="text-sm text-muted">
              {a.subjectName} · {a.batchName} · Max {a.maxMarks} marks · Due {fmtTime(a.dueAt)}
            </p>
          </div>
          {sb ? <Badge variant={sb.variant}>{sb.label}</Badge> : <Badge variant="primary">{a.status}</Badge>}
        </div>

        {a.instructions && <p className="whitespace-pre-line text-sm text-text">{a.instructions}</p>}

        {a.files?.length > 0 && (
          <div className="space-y-1.5 pt-2">
            <span className="text-xs font-medium text-muted">Attachments</span>
            <div className="flex flex-wrap gap-2">
              {a.files.map((f) => (
                <button
                  key={f.index}
                  type="button"
                  onClick={() => openExpiringFile(`/assignments/${a.id}/files/${f.index}`)}
                  className="inline-flex items-center gap-1.5 rounded-input border border-border bg-bg px-3 py-1.5 text-xs text-text hover:border-primary cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-primary" /> {f.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Student & Parent submission status */}
      {!isStaff && (
        <Card title={isStudent ? 'My Submission' : "Child's Submission"}>
          {a.submission ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">Submitted: {fmtTime(a.submission.submittedAt)}</span>
                {a.submission.isLate && <Badge variant="accent">Late</Badge>}
                {a.submission.gradedAt && (
                  <Badge variant="success">
                    Graded: {a.submission.marks}/{a.maxMarks}
                  </Badge>
                )}
              </div>
              {a.submission.feedback && (
                <div className="rounded-input border border-border bg-bg p-3">
                  <p className="text-xs font-semibold text-muted">Teacher Feedback</p>
                  <p className="text-text">{a.submission.feedback}</p>
                </div>
              )}
              {a.submission.returnedNote && (
                <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-text">
                  <strong>Returned for resubmission:</strong> {a.submission.returnedNote}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {a.submission.files.map((f) => (
                  <button
                    key={f.index}
                    type="button"
                    onClick={() => openExpiringFile(`/submissions/${a.submission.id}/files/${f.index}`)}
                    className="inline-flex items-center gap-1.5 rounded-input border border-border bg-bg px-3 py-1.5 text-xs text-text hover:border-primary cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-primary" /> {f.name}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">
              {a.studentStatus === 'optional'
                ? 'Optional assignment (created before joining this batch).'
                : 'No submission uploaded yet.'}
            </p>
          )}

          {isStudent && a.canSubmit && (
            <div className="mt-4 space-y-3 border-t border-border pt-4">
              <StudyFileUploader purpose="submission_file" value={myFiles} onChange={setMyFiles} />
              <Button loading={submitMut.isPending} disabled={!myFiles.length} onClick={handleSubmit}>
                {a.submission ? 'Replace Submission' : 'Submit Assignment'}
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Teacher / Admin Submissions & Quick Grading */}
      {isStaff && (
        <Card title="Submissions & Quick Grading" className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {[
              { val: '', label: 'All' },
              { val: 'submitted', label: 'Submitted' },
              { val: 'late', label: 'Late' },
              { val: 'missing', label: 'Missing' },
              { val: 'graded', label: 'Graded' },
            ].map((chip) => (
              <Button
                key={chip.label}
                size="sm"
                variant={subFilter === chip.val ? 'primary' : 'outline'}
                onClick={() => setSubFilter(chip.val)}
              >
                {chip.label}
              </Button>
            ))}
          </div>

          {subsQuery.isPending ? (
            <Skeleton lines={4} />
          ) : rows.length === 0 ? (
            <EmptyState title="No submissions in this view" description="Try switching filter tabs." />
          ) : (
            <ul className="space-y-3">
              {rows.map((r) => {
                const badge = STATUS_BADGE[r.status] || { variant: 'neutral', label: r.status };
                const draft = gradeDrafts[r.submission?.id] || {
                  marks: r.submission?.marks ?? '',
                  feedback: r.submission?.feedback ?? '',
                };
                return (
                  <li key={r.studentId} className="space-y-3 rounded-card border border-border bg-bg p-3.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-text">{r.studentName}</p>
                        <p className="text-xs text-muted">{r.admissionNo}</p>
                      </div>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>

                    {r.submission && (
                      <>
                        <div className="flex flex-wrap gap-2">
                          {r.submission.files.map((f) => (
                            <button
                              key={f.index}
                              type="button"
                              onClick={() => openExpiringFile(`/submissions/${r.submission.id}/files/${f.index}`)}
                              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-surface px-2.5 py-1 text-xs text-text hover:border-primary cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5 text-primary" /> {f.name}
                            </button>
                          ))}
                        </div>
                        <div className="grid gap-2 sm:grid-cols-4">
                          <Input
                            label={`Marks / ${a.maxMarks}`}
                            type="number"
                            step="0.01"
                            min="0"
                            max={a.maxMarks}
                            value={draft.marks}
                            onChange={(e) =>
                              setGradeDrafts((p) => ({
                                ...p,
                                [r.submission.id]: { ...draft, marks: e.target.value },
                              }))
                            }
                          />
                          <div className="sm:col-span-2">
                            <Input
                              label="Feedback"
                              value={draft.feedback}
                              onChange={(e) =>
                                setGradeDrafts((p) => ({
                                  ...p,
                                  [r.submission.id]: { ...draft, feedback: e.target.value },
                                }))
                              }
                            />
                          </div>
                          <div className="flex items-end gap-1.5">
                            <Button size="sm" loading={gradeMut.isPending} onClick={() => handleGrade(r)}>
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label="Return for resubmission"
                              onClick={() => handleReturn(r.submission)}
                            >
                              <RotateCcw className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
