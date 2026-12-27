import { useNavigate, useParams } from 'react-router-dom';
import { Bookmark, BookmarkCheck, CheckCircle2, Lock, XCircle } from 'lucide-react';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { PageHeader } from '../../../components/ui/PageHeader.jsx';
import { Card } from '../../../components/ui/Card.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../../components/ui/ErrorState.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import {
  useAttempt,
  useRemoveSavedQuestion,
  useSavedQuestions,
  useSaveQuestion,
  useTest,
} from '../api/useTests.js';
import { QuestionImage } from '../components/QuestionImage.jsx';

export default function TestReviewPage() {
  const { id: testId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const testQ = useTest(testId);
  const attemptId = testQ.data?.attempt?.id;
  const attemptQ = useAttempt(attemptId, { enabled: Boolean(attemptId) });
  const savedQ = useSavedQuestions({ enabled: user?.role === 'student' });
  const saveMut = useSaveQuestion();
  const removeMut = useRemoveSavedQuestion();

  const savedMap = new Map(
    (savedQ.data || []).map((b) => [String(b.refId), b.id])
  );

  const toggleSave = async (questionId) => {
    const existingId = savedMap.get(questionId);
    try {
      if (existingId) {
        await removeMut.mutateAsync(existingId);
        toast({ tone: 'success', message: 'Removed from saved questions.' });
      } else {
        await saveMut.mutateAsync({ questionId });
        toast({ tone: 'success', message: 'Question saved privately.' });
      }
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update bookmark.' });
    }
  };

  if (testQ.isLoading || (attemptId && attemptQ.isLoading)) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 rounded-card" />
      </div>
    );
  }
  if (testQ.isError || attemptQ.isError) {
    return <ErrorState message="Could not load test review." onRetry={() => testQ.refetch()} />;
  }

  const att = attemptQ.data;
  if (!att || !att.reviewUnlocked) {
    return (
      <Card className="space-y-3 text-center">
        <Lock className="mx-auto h-10 w-10 text-muted" />
        <p className="text-base font-medium text-text">
          Review is available only after the test closes.
        </p>
        <Button variant="secondary" onClick={() => navigate(-1)}>
          Go Back
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Review: ${att.testTitle}`}
        description={
          att.notScored
            ? 'Not scored (all questions voided)'
            : `Score: ${att.score} / ${att.effectiveMaxMarks}`
        }
        actions={
          <Button variant="secondary" onClick={() => navigate(`/${user.role}/tests`)}>
            Back to Tests
          </Button>
        }
      />

      <div className="space-y-4">
        {(att.questions || []).map((q, idx) => {
          const isSaved = savedMap.has(q.questionId);
          const correctSet = new Set(q.correct || []);
          const selectedSet = new Set(q.selected || []);
          return (
            <Card key={q.questionId} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral">Q{idx + 1}</Badge>
                  {q.voided ? (
                    <Badge variant="neutral">Voided</Badge>
                  ) : q.answerWithheldReason ? (
                    <Badge variant="neutral">Solution withheld</Badge>
                  ) : q.isCorrect === true ? (
                    <Badge variant="success">Correct ({q.earnedMarks})</Badge>
                  ) : q.isCorrect === false ? (
                    <Badge variant="danger">Incorrect ({q.earnedMarks})</Badge>
                  ) : (
                    <Badge variant="neutral">Unanswered (0)</Badge>
                  )}
                </div>

                {user?.role === 'student' && !q.answerWithheldReason && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        navigate(
                          `/student/doubts?ask=1&subjectId=${encodeURIComponent(testQ.data?.subjectId || '')}&title=${encodeURIComponent(`Doubt: Q${idx + 1} in ${att.testTitle}`)}&sourceKind=test_question&sourceRefId=${encodeURIComponent(q.questionId)}&sourceLabel=${encodeURIComponent(`${att.testTitle} · Q${idx + 1}`)}`
                        )
                      }
                    >
                      Ask about this
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={saveMut.isPending || removeMut.isPending}
                      onClick={() => toggleSave(q.questionId)}
                    >
                      {isSaved ? (
                        <>
                          <BookmarkCheck className="h-4 w-4 text-primary" /> Saved
                        </>
                      ) : (
                        <>
                          <Bookmark className="h-4 w-4" /> Save
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>

              <p className="whitespace-pre-wrap text-base font-medium text-text">{q.text}</p>
              {q.hasImage && <QuestionImage testId={testId} questionId={q.questionId} />}

              <ul className="space-y-1.5">
                {q.options.map((o) => {
                  const chosen = selectedSet.has(o.id);
                  const isRight = !q.answerWithheldReason && correctSet.has(o.id);
                  let cls = 'border-border bg-bg';
                  if (isRight) cls = 'border-success bg-success/10';
                  else if (chosen && !q.answerWithheldReason && q.isCorrect === false) {
                    cls = 'border-danger bg-danger/10';
                  }
                  return (
                    <li
                      key={o.id}
                      className={`flex flex-wrap items-center gap-2 rounded-input border px-3 py-2 text-sm text-text ${cls}`}
                    >
                      {isRight && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
                      {chosen && !isRight && !q.answerWithheldReason && (
                        <XCircle className="h-4 w-4 shrink-0 text-danger" />
                      )}
                      <span className="flex-1">{o.text}</span>
                      {chosen && <Badge variant="neutral">Your answer</Badge>}
                      {isRight && <Badge variant="success">Correct</Badge>}
                    </li>
                  );
                })}
              </ul>

              {q.voided && q.voidReason && (
                <p className="text-sm text-muted">Void reason: {q.voidReason}</p>
              )}
              {q.answerWithheldReason ? (
                <div className="flex items-start gap-2 rounded-input border border-border bg-bg p-3 text-sm text-muted">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{q.answerWithheldReason}</span>
                </div>
              ) : (
                q.explanation && (
                  <div className="rounded-input border border-border bg-bg p-3 text-sm text-text">
                    <span className="font-semibold">Explanation: </span>
                    {q.explanation}
                  </div>
                )
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
