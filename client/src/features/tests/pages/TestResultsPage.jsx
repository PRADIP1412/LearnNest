import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Save, Send } from 'lucide-react';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { PageHeader } from '../../../components/ui/PageHeader.jsx';
import { Card } from '../../../components/ui/Card.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { Input } from '../../../components/ui/Input.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../../components/ui/ErrorState.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import {
  usePublishTest,
  useRegradeTest,
  useSaveOfflineResults,
  useTest,
  useTestResults,
} from '../api/useTests.js';

const STATUS_LABEL = {
  submitted: { text: 'Submitted', variant: 'success' },
  auto_submitted: { text: 'Auto-submitted', variant: 'primary' },
  in_progress: { text: 'In progress', variant: 'accent' },
  absent: { text: 'Absent', variant: 'danger' },
  optional: { text: 'Optional', variant: 'neutral' },
  missed: { text: 'Missed', variant: 'danger' },
  not_started: { text: 'Not started', variant: 'neutral' },
};

export default function TestResultsPage() {
  const { id: testId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const resultsQ = useTestResults(testId);
  const testQ = useTest(testId);
  const regradeMut = useRegradeTest();
  const saveOfflineMut = useSaveOfflineResults();
  const publishMut = usePublishTest();

  const [regradeItem, setRegradeItem] = useState(null);
  const [action, setAction] = useState('correct_key');
  const [selectedCorrect, setSelectedCorrect] = useState([]);
  const [reason, setReason] = useState('');
  const [alsoUpdateBank, setAlsoUpdateBank] = useState(true);

  // Offline marks state
  const [offlineRows, setOfflineRows] = useState({});
  const [offlineMaxMarks, setOfflineMaxMarks] = useState('');

  useEffect(() => {
    if (resultsQ.data?.kind === 'offline') {
      const init = {};
      for (const r of resultsQ.data.rows || []) {
        init[r.studentId] = {
          absent: r.status === 'absent',
          score: r.score != null ? String(r.score) : '',
        };
      }
      setOfflineRows(init);
      setOfflineMaxMarks(String(resultsQ.data.maxMarks || ''));
    }
  }, [resultsQ.data]);

  const openRegrade = (qStat) => {
    const fullItem = (testQ.data?.items || []).find((i) => i.questionId === qStat.questionId);
    setRegradeItem({ ...qStat, question: fullItem?.question, correctedCorrect: fullItem?.correctedCorrect });
    setAction(qStat.voided ? 'unvoid' : 'correct_key');
    setSelectedCorrect(
      fullItem?.correctedCorrect?.length
        ? fullItem.correctedCorrect
        : fullItem?.question?.correct || []
    );
    setReason(qStat.voidReason || '');
    setAlsoUpdateBank(true);
  };

  const handleRegrade = async () => {
    if (!regradeItem) return;
    try {
      const res = await regradeMut.mutateAsync({
        id: testId,
        body: {
          action,
          questionId: regradeItem.questionId,
          correctedCorrect: action === 'correct_key' ? selectedCorrect : undefined,
          reason,
          alsoUpdateBank: action === 'correct_key' ? alsoUpdateBank : false,
        },
      });
      toast({
        tone: 'success',
        message: `Regraded ${res.data.regradedAttempts} attempt(s); ${res.data.changedScores} score(s) updated.`,
      });
      setRegradeItem(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not regrade test.' });
    }
  };

  const handleSaveOffline = async () => {
    const entries = Object.entries(offlineRows)
      .filter(([, v]) => v.absent || v.score !== '')
      .map(([studentId, v]) => ({
        studentId,
        absent: Boolean(v.absent),
        score: v.absent ? null : Number(v.score),
      }));
    try {
      const res = await saveOfflineMut.mutateAsync({
        id: testId,
        body: {
          maxMarks: offlineMaxMarks ? Number(offlineMaxMarks) : undefined,
          entries,
        },
      });
      toast({
        tone: 'success',
        message: res.data.notifiedCount > 0
          ? `Saved ${res.data.savedCount} row(s); notified ${res.data.notifiedCount} affected student(s).`
          : `Saved ${res.data.savedCount} row(s) as draft.`,
      });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not save marks.' });
    }
  };

  const handlePublishOffline = async () => {
    try {
      await publishMut.mutateAsync(testId);
      toast({ tone: 'success', message: 'Offline exam results published.' });
      resultsQ.refetch();
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not publish results.' });
    }
  };

  if (resultsQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 rounded-card" />
      </div>
    );
  }
  if (resultsQ.isError) {
    return <ErrorState message="Could not load test results." onRetry={resultsQ.refetch} />;
  }

  const { title, kind, published, isClosed, summary, rows = [], questionStats = [], topicAccuracy = [] } = resultsQ.data;
  const isOffline = kind === 'offline';

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Results: ${title}`}
        description={
          isOffline
            ? `Offline exam (${published ? 'Published' : 'Draft'}) — enter marks or Absent for every student before publishing.`
            : 'Student attempts, ranks (after close), topic accuracy, and answer key regrading.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {isOffline && (
              <>
                <Button variant="secondary" disabled={saveOfflineMut.isPending} onClick={handleSaveOffline}>
                  <Save className="h-4 w-4" /> Save Marks
                </Button>
                {!published && (
                  <Button disabled={publishMut.isPending} onClick={handlePublishOffline}>
                    <Send className="h-4 w-4" /> Publish Results
                  </Button>
                )}
              </>
            )}
            <Button variant="secondary" onClick={() => navigate(`/${user.role}/tests`)}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted">Recorded</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">
            {summary.submittedCount} / {summary.totalStudents}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Max Marks</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">
            {summary.notScored ? 'Not scored' : summary.effectiveMaxMarks}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Average</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">
            {summary.avgScore != null ? summary.avgScore : '—'}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Highest</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">
            {summary.highestScore != null ? summary.highestScore : '—'}
          </p>
        </Card>
      </div>

      {isOffline && (
        <Card className="max-w-xs p-4">
          <Input
            label="Maximum Marks"
            type="number"
            step="0.01"
            min="0.01"
            value={offlineMaxMarks}
            onChange={(e) => setOfflineMaxMarks(e.target.value)}
          />
        </Card>
      )}

      {/* Students Table / Cards */}
      <Card className="space-y-3">
        <h2 className="font-heading text-lg font-semibold text-text">
          {isOffline ? 'Student Marks Entry' : 'Student Attempts'}
        </h2>
        <div className="space-y-2 sm:hidden">
          {rows.map((r) => {
            const st = STATUS_LABEL[r.status] || { text: r.status, variant: 'neutral' };
            const off = offlineRows[r.studentId] || { absent: false, score: '' };
            return (
              <div key={r.studentId} className="space-y-2 rounded-input border border-border bg-bg p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-text">{r.name}</span>
                  <div className="flex gap-1.5">
                    {isClosed && r.rank != null && <Badge variant="accent">#{r.rank}</Badge>}
                    <Badge variant={st.variant}>{st.text}</Badge>
                  </div>
                </div>
                <p className="text-xs text-muted">
                  {r.admissionNo} · {r.batchName}
                </p>
                {isOffline ? (
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={off.absent}
                      className="h-9 w-24 rounded-input border border-border bg-surface px-2 text-sm text-text"
                      value={off.absent ? '' : off.score}
                      placeholder="Marks"
                      onChange={(e) =>
                        setOfflineRows((prev) => ({
                          ...prev,
                          [r.studentId]: { ...off, score: e.target.value },
                        }))
                      }
                    />
                    <label className="flex items-center gap-1.5 text-xs text-text">
                      <input
                        type="checkbox"
                        checked={off.absent}
                        onChange={(e) =>
                          setOfflineRows((prev) => ({
                            ...prev,
                            [r.studentId]: { absent: e.target.checked, score: '' },
                          }))
                        }
                      />
                      Absent
                    </label>
                  </div>
                ) : (
                  <p className="font-medium text-text">
                    Score:{' '}
                    {r.notScored
                      ? 'Not scored'
                      : r.score != null
                        ? `${r.score} / ${summary.effectiveMaxMarks}`
                        : '—'}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted">
                {isClosed && <th className="py-2 pr-3 font-medium">Rank</th>}
                <th className="py-2 pr-3 font-medium">Student</th>
                <th className="py-2 pr-3 font-medium">Batch</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">{isOffline ? 'Marks / Absent' : 'Score'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = STATUS_LABEL[r.status] || { text: r.status, variant: 'neutral' };
                const off = offlineRows[r.studentId] || { absent: false, score: '' };
                return (
                  <tr key={r.studentId} className="border-b border-border last:border-0">
                    {isClosed && (
                      <td className="py-2.5 pr-3">
                        {r.rank != null ? <Badge variant="accent">#{r.rank}</Badge> : <span className="text-xs text-muted">—</span>}
                      </td>
                    )}
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-text">{r.name}</p>
                      <p className="text-xs text-muted">{r.admissionNo}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-text">{r.batchName}</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={st.variant}>{st.text}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-text">
                      {isOffline ? (
                        <div className="flex items-center gap-3">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            disabled={off.absent}
                            className="h-9 w-24 rounded-input border border-border bg-bg px-2 text-sm text-text"
                            value={off.absent ? '' : off.score}
                            placeholder="Marks"
                            onChange={(e) =>
                              setOfflineRows((prev) => ({
                                ...prev,
                                [r.studentId]: { ...off, score: e.target.value },
                              }))
                            }
                          />
                          <label className="flex items-center gap-1.5 text-xs text-text">
                            <input
                              type="checkbox"
                              checked={off.absent}
                              onChange={(e) =>
                                setOfflineRows((prev) => ({
                                  ...prev,
                                  [r.studentId]: { absent: e.target.checked, score: '' },
                                }))
                              }
                            />
                            Absent
                          </label>
                        </div>
                      ) : r.notScored ? (
                        'Not scored'
                      ) : r.score != null ? (
                        `${r.score} / ${summary.effectiveMaxMarks}`
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Topic Accuracy (online tests only, voided excluded) */}
      {!isOffline && topicAccuracy.length > 0 && (
        <Card className="space-y-3">
          <h2 className="font-heading text-lg font-semibold text-text">
            Topic Accuracy (voided excluded)
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {topicAccuracy.map((tp) => (
              <div key={tp.topicId} className="flex items-center justify-between gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm">
                <span className="truncate font-medium text-text">{tp.topicName}</span>
                <Badge variant={tp.accuracyPercent >= 75 ? 'success' : tp.accuracyPercent >= 50 ? 'accent' : 'danger'}>
                  {tp.accuracyPercent}% ({tp.correct}/{tp.attempted})
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Question-wise accuracy & regrade */}
      {!isOffline && (
        <Card className="space-y-3">
          <h2 className="font-heading text-lg font-semibold text-text">
            Questions & Answer Key Corrections
          </h2>
          <div className="space-y-3">
            {questionStats.map((qs, idx) => (
              <div
                key={qs.questionId}
                className="flex flex-col gap-3 rounded-input border border-border bg-bg p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="neutral">Q{idx + 1}</Badge>
                    <Badge variant="neutral">{qs.marks} marks</Badge>
                    {qs.voided ? (
                      <Badge variant="danger">Voided</Badge>
                    ) : (
                      <Badge variant="primary">
                        {qs.accuracyPercent != null ? `${qs.accuracyPercent}% correct` : 'No attempts'}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-text">{qs.text}</p>
                  <p className="text-xs text-muted">
                    Attempted: {qs.attempted} · Correct: {qs.correct} · Wrong: {qs.wrong}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => openRegrade(qs)}>
                  <RefreshCw className="h-4 w-4" /> Fix Key / Void
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(regradeItem)}
        onClose={() => setRegradeItem(null)}
        title="Correct Answer Key or Void Question"
      >
        {regradeItem && (
          <div className="space-y-4">
            <p className="text-sm text-text">{regradeItem.text}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={action === 'correct_key' ? 'primary' : 'secondary'}
                onClick={() => setAction('correct_key')}
              >
                Correct Answer Key
              </Button>
              <Button
                size="sm"
                variant={action === 'void' ? 'danger' : 'secondary'}
                onClick={() => setAction('void')}
              >
                Void Question
              </Button>
              {regradeItem.voided && (
                <Button
                  size="sm"
                  variant={action === 'unvoid' ? 'primary' : 'secondary'}
                  onClick={() => setAction('unvoid')}
                >
                  Restore Question
                </Button>
              )}
            </div>

            {action === 'correct_key' && regradeItem.question && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted">Select corrected option(s):</p>
                {regradeItem.question.options.map((o) => {
                  const checked = selectedCorrect.includes(o.id);
                  return (
                    <label
                      key={o.id}
                      className="flex cursor-pointer items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text"
                    >
                      <input
                        type={regradeItem.question.type === 'multiple' ? 'checkbox' : 'radio'}
                        checked={checked}
                        onChange={() => {
                          if (regradeItem.question.type === 'multiple') {
                            setSelectedCorrect((prev) =>
                              prev.includes(o.id) ? prev.filter((x) => x !== o.id) : [...prev, o.id]
                            );
                          } else {
                            setSelectedCorrect([o.id]);
                          }
                        }}
                      />
                      <span>{o.text}</span>
                    </label>
                  );
                })}
                <label className="flex items-center gap-2 pt-1 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={alsoUpdateBank}
                    onChange={(e) => setAlsoUpdateBank(e.target.checked)}
                  />
                  <span>Also update question bank (retire old & create corrected copy)</span>
                </label>
              </div>
            )}

            {action === 'void' && (
              <p className="rounded-input border border-border bg-bg p-3 text-xs text-muted">
                Voiding excludes this question from grading and reduces max marks. If all questions
                are voided, attempts show as &quot;Not scored&quot;. Students whose scores change
                will be notified automatically.
              </p>
            )}

            <Input
              label="Reason / note"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain the correction or void reason"
            />

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRegradeItem(null)}>
                Cancel
              </Button>
              <Button disabled={regradeMut.isPending} onClick={handleRegrade}>
                {regradeMut.isPending ? 'Regrading…' : 'Apply & Regrade'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
