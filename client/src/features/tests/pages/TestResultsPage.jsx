import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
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
import { useRegradeTest, useTest, useTestResults } from '../api/useTests.js';

const STATUS_LABEL = {
  submitted: { text: 'Submitted', variant: 'success' },
  auto_submitted: { text: 'Auto-submitted', variant: 'primary' },
  in_progress: { text: 'In progress', variant: 'accent' },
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

  const [regradeItem, setRegradeItem] = useState(null);
  const [action, setAction] = useState('correct_key');
  const [selectedCorrect, setSelectedCorrect] = useState([]);
  const [reason, setReason] = useState('');
  const [alsoUpdateBank, setAlsoUpdateBank] = useState(true);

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

  const { title, summary, rows = [], questionStats = [] } = resultsQ.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Results: ${title}`}
        description="Student attempts, question accuracy, and answer key regrading."
        actions={
          <Button variant="secondary" onClick={() => navigate(`/${user.role}/tests`)}>
            <ArrowLeft className="h-4 w-4" /> Back to Tests
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted">Submitted</p>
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

      {/* Students Table / Cards */}
      <Card className="space-y-3">
        <h2 className="font-heading text-lg font-semibold text-text">Student Attempts</h2>
        <div className="space-y-2 sm:hidden">
          {rows.map((r) => {
            const st = STATUS_LABEL[r.status] || { text: r.status, variant: 'neutral' };
            return (
              <div key={r.studentId} className="rounded-input border border-border bg-bg p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-text">{r.name}</span>
                  <Badge variant={st.variant}>{st.text}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {r.admissionNo} · {r.batchName}
                </p>
                <p className="mt-1 font-medium text-text">
                  Score:{' '}
                  {r.notScored
                    ? 'Not scored'
                    : r.score != null
                      ? `${r.score} / ${summary.effectiveMaxMarks}`
                      : '—'}
                </p>
              </div>
            );
          })}
        </div>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted">
                <th className="py-2 pr-3 font-medium">Student</th>
                <th className="py-2 pr-3 font-medium">Batch</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = STATUS_LABEL[r.status] || { text: r.status, variant: 'neutral' };
                return (
                  <tr key={r.studentId} className="border-b border-border last:border-0">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-text">{r.name}</p>
                      <p className="text-xs text-muted">{r.admissionNo}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-text">{r.batchName}</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={st.variant}>{st.text}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-text">
                      {r.notScored
                        ? 'Not scored'
                        : r.score != null
                          ? `${r.score} / ${summary.effectiveMaxMarks}`
                          : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Question-wise accuracy & regrade */}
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
