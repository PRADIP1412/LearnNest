import { BookmarkX, CheckCircle2, Lock } from 'lucide-react';
import { PageHeader } from '../../../components/ui/PageHeader.jsx';
import { Card } from '../../../components/ui/Card.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { EmptyState } from '../../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../../components/ui/ErrorState.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import { useRemoveSavedQuestion, useSavedQuestions } from '../api/useTests.js';

export default function SavedQuestionsPage() {
  const { toast } = useToast();
  const { data: items = [], isLoading, isError, refetch } = useSavedQuestions();
  const removeMut = useRemoveSavedQuestion();

  const handleRemove = async (id) => {
    try {
      await removeMut.mutateAsync(id);
      toast({ tone: 'success', message: 'Removed from saved questions.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not remove saved question.' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Saved Questions"
        description="Your private collection of questions bookmarked from reviewed tests."
      />

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState message="Could not load saved questions." onRetry={refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No saved questions yet"
          description="Open a closed test review to bookmark important questions for revision."
        />
      ) : (
        <div className="space-y-4">
          {items.map((b) => {
            const q = b.question;
            if (!q) {
              return (
                <Card key={b.id} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted">Question is no longer available.</span>
                  <Button variant="ghost" size="sm" onClick={() => handleRemove(b.id)}>
                    <BookmarkX className="h-4 w-4" /> Remove
                  </Button>
                </Card>
              );
            }
            const correctSet = new Set(q.correct || []);
            return (
              <Card key={b.id} className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="neutral">{q.subjectName || 'Subject'}</Badge>
                    {q.topicName && <Badge variant="primary">{q.topicName}</Badge>}
                    <Badge variant="neutral">
                      {q.type === 'numerical'
                        ? 'Numerical'
                        : q.type === 'fillblank'
                          ? 'Fill in the blank'
                          : q.type === 'descriptive'
                            ? 'Descriptive'
                            : q.type === 'multiple'
                              ? 'Multiple'
                              : q.type === 'truefalse'
                                ? 'True/False'
                                : 'Single'}
                    </Badge>
                    <Badge variant="neutral">{q.difficulty}</Badge>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={removeMut.isPending}
                    onClick={() => handleRemove(b.id)}
                  >
                    <BookmarkX className="h-4 w-4" /> Remove
                  </Button>
                </div>

                <p className="whitespace-pre-wrap text-base font-medium text-text">{q.text}</p>

                {(q.options || []).length > 0 && (
                  <ul className="space-y-1.5">
                    {(q.options || []).map((o) => {
                      const isCorrect = !q.answerWithheldReason && correctSet.has(o.id);
                      return (
                        <li
                          key={o.id}
                          className={`flex items-center gap-2 rounded-input border px-3 py-2 text-sm ${
                            isCorrect
                              ? 'border-success bg-success/10 text-text'
                              : 'border-border bg-bg text-text'
                          }`}
                        >
                          {isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
                          <span>{o.text}</span>
                          {isCorrect && (
                            <Badge variant="success" className="ml-auto">
                              Correct
                            </Badge>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {!q.answerWithheldReason && q.type === 'numerical' && (
                  <div className="rounded-input border border-success bg-success/10 px-3 py-2 text-sm text-text">
                    <span className="font-semibold">Correct value: </span>
                    {q.numericalAnswer}
                    {q.numericalTolerance && q.numericalTolerance !== '0'
                      ? ` (± ${q.numericalTolerance})`
                      : ''}
                  </div>
                )}

                {!q.answerWithheldReason && q.type === 'fillblank' && (
                  <div className="rounded-input border border-success bg-success/10 px-3 py-2 text-sm text-text">
                    <span className="font-semibold">Accepted answer(s): </span>
                    {(q.acceptedAnswers || []).join(', ')}
                    {q.caseSensitive ? ' (case-sensitive)' : ''}
                  </div>
                )}

                {!q.answerWithheldReason && q.type === 'descriptive' && q.modelAnswer && (
                  <div className="rounded-input border border-border bg-bg p-3 text-sm text-text">
                    <span className="font-semibold">Model answer: </span>
                    <span className="whitespace-pre-wrap">{q.modelAnswer}</span>
                  </div>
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
      )}
    </div>
  );
}
