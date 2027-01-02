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
  useManualGradingQueue,
  usePublishTest,
  useRegradeTest,
  useSaveOfflineResults,
  useSubmitManualGrades,
  useTest,
  useTestResults,
} from '../api/useTests.js';

const STATUS_LABEL = {
  submitted: { text: 'Submitted', variant: 'success' },
  auto_submitted: { text: 'Auto-submitted', variant: 'primary' },
  in_progress: { text: 'In progress', variant: 'accent' },
  marking_pending: { text: 'Marking pending', variant: 'accent' },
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
  const manualGradeMut = useSubmitManualGrades();

  const hasDescriptive = (resultsQ.data?.questionStats || []).some((q) => q.type === 'descriptive');
  const canLoadManualQueue =
    Boolean(resultsQ.data) &&
    resultsQ.data.kind !== 'offline' &&
    resultsQ.data.isClosed &&
    hasDescriptive;
  const manualQ = useManualGradingQueue(testId, { enabled: canLoadManualQueue });

  const [regradeItem, setRegradeItem] = useState(null);
  const [action, setAction] = useState('correct_key');
  const [selectedCorrect, setSelectedCorrect] = useState([]);
  const [corrNumAns, setCorrNumAns] = useState('');
  const [corrNumTol, setCorrNumTol] = useState('0');
  const [corrAccepted, setCorrAccepted] = useState('');
  const [corrCaseSensitive, setCorrCaseSensitive] = useState(false);
  const [reason, setReason] = useState('');
  const [alsoUpdateBank, setAlsoUpdateBank] = useState(true);

  // Manual marking drafts: { attemptId: { qid: { marks, feedback } } }
  const [gradeDrafts, setGradeDrafts] = useState({});

  useEffect(() => {
    if (!manualQ.data?.attempts) return;
    const init = {};
    for (const att of manualQ.data.attempts) {
      init[att.attemptId] = {};
      for (const d of att.descriptiveAnswers || []) {
        init[att.attemptId][d.questionId] = {
          marks: d.marks != null ? String(d.marks) : '',
          feedback: d.manualFeedback || '',
        };
      }
    }
    setGradeDrafts(init);
  }, [manualQ.data]);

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
    const qType = fullItem?.question?.type || qStat.type;
    setAction(qStat.voided ? 'unvoid' : qType === 'descriptive' ? 'void' : 'correct_key');
    setSelectedCorrect(
      fullItem?.correctedCorrect?.length
        ? fullItem.correctedCorrect
        : fullItem?.question?.correct || []
    );
    setCorrNumAns(fullItem?.correctedNumericalAnswer || fullItem?.question?.numericalAnswer || '');
    setCorrNumTol(fullItem?.correctedTolerance || fullItem?.question?.numericalTolerance || '0');
    setCorrAccepted(
      (fullItem?.correctedAcceptedAnswers?.length
        ? fullItem.correctedAcceptedAnswers
        : fullItem?.question?.acceptedAnswers || []
      ).join('\n')
    );
    setCorrCaseSensitive(
      fullItem?.correctedCaseSensitive !== undefined
        ? Boolean(fullItem.correctedCaseSensitive)
        : Boolean(fullItem?.question?.caseSensitive)
    );
    setReason(qStat.voidReason || '');
    setAlsoUpdateBank(true);
  };

  const handleRegrade = async () => {
    if (!regradeItem) return;
    const qType = regradeItem.question?.type || regradeItem.type;
    const body = {
      action,
      questionId: regradeItem.questionId,
      reason,
      alsoUpdateBank: action === 'correct_key' ? alsoUpdateBank : false,
    };
    if (action === 'correct_key') {
      if (qType === 'numerical') {
        body.correctedNumericalAnswer = corrNumAns.trim();
        body.correctedTolerance = corrNumTol.trim() || '0';
      } else if (qType === 'fillblank') {
        body.correctedAcceptedAnswers = corrAccepted
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        body.correctedCaseSensitive = corrCaseSensitive;
      } else {
        body.correctedCorrect = selectedCorrect;
      }
    }
    try {
      const res = await regradeMut.mutateAsync({ id: testId, body });
      toast({
        tone: 'success',
        message: `Regraded ${res.data.regradedAttempts} attempt(s); ${res.data.changedScores} score(s) updated.`,
      });
      setRegradeItem(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not regrade test.' });
    }
  };

  const handleSaveManualMarks = async (att) => {
    const draft = gradeDrafts[att.attemptId] || {};
    const grades = [];
    for (const d of att.descriptiveAnswers || []) {
      if (d.voided || d.isBlank) continue;
      const entry = draft[d.questionId];
      if (!entry || entry.marks === '') continue;
      grades.push({
        questionId: d.questionId,
        marks: Number(entry.marks),
        feedback: entry.feedback || '',
      });
    }
    if (!grades.length) {
      toast({ tone: 'warning', message: 'Enter marks for at least one descriptive answer.' });
      return;
    }
    try {
      const res = await manualGradeMut.mutateAsync({
        testId,
        attemptId: att.attemptId,
        expectedGradingRevision: att.gradingRevision,
        grades,
      });
      toast({
        tone: 'success',
        message:
          res.data.gradingStatus === 'complete'
            ? `Marks saved. Final score: ${res.data.score}.`
            : `Marks saved (${res.data.pendingManualCount} remaining).`,
      });
    } catch (err) {
      if (err?.code === 'GRADING_REVISION_CONFLICT') {
        toast({
          tone: 'error',
          message: 'Someone else just updated this attempt. Reloaded latest values.',
        });
        manualQ.refetch();
        resultsQ.refetch();
      } else {
        toast({ tone: 'error', message: err?.message || 'Could not save marks.' });
      }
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

  const {
    title,
    kind,
    published,
    isClosed,
    hasPendingMarking,
    sections = [],
    summary,
    rows = [],
    questionStats = [],
    topicAccuracy = [],
  } = resultsQ.data;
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
            {hasPendingMarking
              ? 'Marking pending'
              : summary.avgScore != null
                ? summary.avgScore
                : '—'}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Highest</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">
            {hasPendingMarking
              ? 'Marking pending'
              : summary.highestScore != null
                ? summary.highestScore
                : '—'}
          </p>
        </Card>
      </div>

      {hasPendingMarking && (
        <Card className="border-accent bg-accent/10 p-3 text-sm text-text">
          <Badge variant="accent" className="mr-2">Marking pending</Badge>
          {summary.pendingMarkingCount} attempt(s) still need manual marking. Ranks, averages,
          and leaderboards are held until all descriptive answers are marked.
        </Card>
      )}

      {sections.length > 0 && (
        <Card className="flex flex-wrap gap-2 p-3">
          {sections.map((s) => (
            <Badge key={s.id} variant="neutral">
              {s.title}: {s.maxMarks} marks ({s.questionCount}Q)
            </Badge>
          ))}
        </Card>
      )}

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
                    {isClosed && !hasPendingMarking && r.rank != null && <Badge variant="accent">#{r.rank}</Badge>}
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
                    {r.gradingStatus === 'pending' ? (
                      <Badge variant="accent">Marking pending</Badge>
                    ) : r.notScored ? (
                      'Not scored'
                    ) : r.score != null ? (
                      `${r.score} / ${summary.effectiveMaxMarks}`
                    ) : (
                      '—'
                    )}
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
                {isClosed && !hasPendingMarking && <th className="py-2 pr-3 font-medium">Rank</th>}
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
                    {isClosed && !hasPendingMarking && (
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
                      ) : r.gradingStatus === 'pending' ? (
                        <Badge variant="accent">Marking pending</Badge>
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

      {/* Manual Marking Panel for Descriptive Questions */}
      {!isOffline && hasDescriptive && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-heading text-lg font-semibold text-text">Manual Marking</h2>
              <p className="text-xs text-muted">
                {isClosed
                  ? 'Mark descriptive answers (negative marks never apply; blank answers auto-score 0).'
                  : 'Manual marking opens after the test closes.'}
              </p>
            </div>
            {hasPendingMarking && (
              <Badge variant="accent">{summary.pendingMarkingCount} pending</Badge>
            )}
          </div>

          {!isClosed ? (
            <p className="rounded-input border border-border bg-bg p-3 text-sm text-muted">
              This test is still open. Once it closes, descriptive answers will appear here for marking.
            </p>
          ) : manualQ.isLoading ? (
            <Skeleton className="h-28 rounded-card" />
          ) : manualQ.isError ? (
            <ErrorState message="Could not load manual marking queue." onRetry={manualQ.refetch} />
          ) : (manualQ.data?.attempts || []).length === 0 ? (
            <p className="text-sm text-muted">No submitted attempts yet.</p>
          ) : (
            <div className="space-y-4">
              {(manualQ.data.attempts || []).map((att) => (
                <div key={att.attemptId} className="space-y-3 rounded-input border border-border bg-bg p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-text">
                        {att.studentName}{' '}
                        <span className="text-xs font-normal text-muted">{att.admissionNo}</span>
                      </p>
                      <p className="text-xs text-muted">
                        {att.gradingStatus === 'pending'
                          ? `Marking pending (${att.pendingCount} left)`
                          : `Score: ${att.score} / ${summary.effectiveMaxMarks}`}
                      </p>
                    </div>
                    <Badge variant={att.gradingStatus === 'pending' ? 'accent' : 'success'}>
                      {att.gradingStatus === 'pending' ? 'Marking pending' : 'Marked'}
                    </Badge>
                  </div>

                  <div className="space-y-3">
                    {(att.descriptiveAnswers || []).map((d) => {
                      const entry = gradeDrafts[att.attemptId]?.[d.questionId] || { marks: '', feedback: '' };
                      return (
                        <div key={d.questionId} className="space-y-2 rounded border border-border bg-surface p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-medium text-text">{d.text}</p>
                            <Badge variant={d.voided ? 'danger' : d.isBlank ? 'neutral' : d.needsManualGrading ? 'accent' : 'success'}>
                              {d.voided
                                ? 'Voided'
                                : d.isBlank
                                  ? 'Blank — 0'
                                  : `Max ${d.maxMarks}`}
                            </Badge>
                          </div>

                          <div className="rounded border border-border bg-bg p-2.5 text-sm text-text">
                            <p className="mb-1 text-xs font-semibold text-muted">Student answer</p>
                            {d.isBlank ? (
                              <span className="text-muted">No answer written (auto-scored 0).</span>
                            ) : (
                              <p className="whitespace-pre-wrap">{d.textAnswer}</p>
                            )}
                          </div>

                          {d.modelAnswer && (
                            <div className="rounded border border-border bg-bg p-2.5 text-xs text-text">
                              <p className="mb-0.5 font-semibold text-muted">Model answer</p>
                              <p className="whitespace-pre-wrap">{d.modelAnswer}</p>
                            </div>
                          )}

                          {!d.voided && !d.isBlank && (
                            <div className="grid gap-2 sm:grid-cols-[120px_1fr]">
                              <Input
                                label={`Marks (0–${d.maxMarks})`}
                                type="number"
                                step="0.01"
                                min={0}
                                max={d.maxMarks}
                                value={entry.marks}
                                onChange={(e) =>
                                  setGradeDrafts((prev) => ({
                                    ...prev,
                                    [att.attemptId]: {
                                      ...prev[att.attemptId],
                                      [d.questionId]: { ...entry, marks: e.target.value },
                                    },
                                  }))
                                }
                              />
                              <Input
                                label="Feedback (optional)"
                                value={entry.feedback}
                                maxLength={1000}
                                placeholder="Short note for the student"
                                onChange={(e) =>
                                  setGradeDrafts((prev) => ({
                                    ...prev,
                                    [att.attemptId]: {
                                      ...prev[att.attemptId],
                                      [d.questionId]: { ...entry, feedback: e.target.value },
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {(att.descriptiveAnswers || []).some((d) => !d.voided && !d.isBlank) && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        disabled={manualGradeMut.isPending}
                        onClick={() => handleSaveManualMarks(att)}
                      >
                        <Save className="h-4 w-4" /> Save Marks
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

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
                    Attempted: {qs.attempted}
                    {qs.pendingMarking > 0 && qs.correct === 0 && qs.wrong === 0
                      ? ` · Marking pending (${qs.pendingMarking})`
                      : ` · Correct: ${qs.correct} · Wrong: ${qs.wrong}${qs.pendingMarking > 0 ? ` · Pending: ${qs.pendingMarking}` : ''}`}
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
              {(regradeItem.question?.type || regradeItem.type) !== 'descriptive' && (
                <Button
                  size="sm"
                  variant={action === 'correct_key' ? 'primary' : 'secondary'}
                  onClick={() => setAction('correct_key')}
                >
                  Correct Answer Key
                </Button>
              )}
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
              regradeItem.question.type === 'numerical' ? (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="Corrected Numerical Answer"
                      maxLength={20}
                      value={corrNumAns}
                      onChange={(e) => setCorrNumAns(e.target.value)}
                    />
                    <Input
                      label="Allowed Tolerance (±)"
                      maxLength={20}
                      value={corrNumTol}
                      onChange={(e) => setCorrNumTol(e.target.value)}
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-1 text-sm text-text">
                    <input
                      type="checkbox"
                      checked={alsoUpdateBank}
                      onChange={(e) => setAlsoUpdateBank(e.target.checked)}
                    />
                    <span>Also update question bank (retire old & create corrected copy)</span>
                  </label>
                </div>
              ) : regradeItem.question.type === 'fillblank' ? (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-muted">
                    Accepted answers (one per line)
                  </label>
                  <textarea
                    rows={3}
                    className="w-full rounded-input border border-border bg-bg p-2.5 text-sm text-text"
                    value={corrAccepted}
                    onChange={(e) => setCorrAccepted(e.target.value)}
                  />
                  <label className="flex items-center gap-2 text-sm text-text">
                    <input
                      type="checkbox"
                      checked={corrCaseSensitive}
                      onChange={(e) => setCorrCaseSensitive(e.target.checked)}
                    />
                    <span>Case-sensitive matching</span>
                  </label>
                  <label className="flex items-center gap-2 pt-1 text-sm text-text">
                    <input
                      type="checkbox"
                      checked={alsoUpdateBank}
                      onChange={(e) => setAlsoUpdateBank(e.target.checked)}
                    />
                    <span>Also update question bank (retire old & create corrected copy)</span>
                  </label>
                </div>
              ) : (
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
              )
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
