import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, CheckCircle2, Clock, FilePlus2, Play, RefreshCw, Video } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  useCreateDppFromWeakMutation,
  useCreateRevisionQuizMutation,
  useRevisionQuery,
} from '../api/useAiAndRevision.js';

function formatDueDate(ts) {
  if (!ts) return 'Mastered';
  return new Date(ts).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export default function RevisionPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const isStudent = user?.role === 'student';

  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [fallbackResources, setFallbackResources] = useState(null);

  const { data, isLoading, isError, error, refetch } = useRevisionQuery({
    batchId: !isStudent ? selectedBatchId : '',
  });
  const quizMut = useCreateRevisionQuizMutation();
  const dppMut = useCreateDppFromWeakMutation();

  const handleStartQuiz = async () => {
    try {
      const res = await quizMut.mutateAsync({});
      if (res.created && res.testId) {
        navigate(`/tests/${res.testId}/take`);
        return;
      }
      if (res.reason === 'TOO_FEW_QUESTIONS') {
        setFallbackResources(res.resources || { materials: [], recordings: [] });
        toast({ tone: 'info', title: 'Review resources shown', message: res.message });
      } else {
        toast({ tone: 'info', message: res.message || 'No topics are due yet.' });
      }
    } catch (err) {
      if (err?.code === 'REVISION_QUIZ_OPEN' && err?.fields?.testId) {
        navigate(`/tests/${err.fields.testId}/take`);
        return;
      }
      toast({ tone: 'error', message: err?.message || 'Could not start revision quiz.' });
    }
  };

  const handleCreateDpp = async (item) => {
    try {
      const res = await dppMut.mutateAsync({
        batchId: data?.batchId || selectedBatchId,
        subjectId: item.subjectId,
        topicIds: [item.topicId],
        count: 5,
      });
      toast({
        tone: 'success',
        title: 'DPP created',
        message: `${res.title} (${res.questionCount} questions).`,
      });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not create DPP.' });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }
  if (isError) {
    return <ErrorState title="Could not load revision loop" message={error?.message} onRetry={refetch} />;
  }

  // Student View
  if (isStudent) {
    const summary = data?.summary || { total: 0, dueCount: 0, upcomingCount: 0, masteredCount: 0 };
    const items = data?.items || [];
    const openQuiz = data?.openQuiz;
    const resources = fallbackResources || data?.resources;

    return (
      <div className="space-y-6">
        <PageHeader
          title="Revision Loop"
          description="Spaced practice from your weak topics (due after 2, 4, 7, and 15 days). Not counted in ranks, leaderboards, or streaks."
          actions={
            openQuiz ? (
              <Button leftIcon={Play} onClick={() => navigate(`/tests/${openQuiz.testId}/take`)}>
                Resume Revision Quiz
              </Button>
            ) : (
              <Button
                leftIcon={RefreshCw}
                loading={quizMut.isPending}
                disabled={summary.dueCount === 0}
                onClick={handleStartQuiz}
              >
                Start Due Revision Quiz
              </Button>
            )
          }
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Due Now" value={summary.dueCount} icon={Clock} />
          <StatCard label="Upcoming" value={summary.upcomingCount} icon={RefreshCw} />
          <StatCard label="Mastered" value={summary.masteredCount} icon={CheckCircle2} />
        </div>

        {items.length === 0 ? (
          <Card>
            <EmptyState
              icon={RefreshCw}
              title="No weak topics yet"
              description="Wrong answers from closed tests and topic doubts appear here for spaced revision (first due after 2 days)."
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {items.map((item, idx) => (
              <Card key={item.id || `${item.subjectId}-${item.topicId}-${idx}`} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-heading text-base font-semibold text-text truncate">
                      {item.topicName}
                    </h3>
                    <Badge variant="neutral">{item.subjectName}</Badge>
                    {item.mastered ? (
                      <Badge variant="success">Mastered</Badge>
                    ) : item.isDue ? (
                      <Badge variant="accent">Due now</Badge>
                    ) : (
                      <Badge variant="primary">Due {formatDueDate(item.nextRevisionAt)}</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted">
                    Wrong in closed tests: {item.wrongCount} · Doubts: {item.doubtCount} · Step:{' '}
                    {item.mastered ? 'Complete' : `${item.nextIntervalDays}-day interval`}
                  </p>
                </div>
              </Card>
            ))}
          </div>
        )}

        {(resources?.materials?.length > 0 || resources?.recordings?.length > 0) && (
          <Card className="space-y-3">
            <h2 className="font-heading text-base font-semibold text-text">
              Notes & Recordings for Weak Topics
            </h2>
            {resources.materials?.length > 0 && (
              <div className="space-y-1.5">
                {resources.materials.map((m, idx) => (
                  <Link
                    key={m.id || `${m.link}-${idx}`}
                    to={m.link}
                    className="flex items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text hover:border-primary/50"
                  >
                    <BookOpen className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                    <span className="truncate">{m.title}</span>
                    <Badge variant="neutral" className="ml-auto shrink-0">{m.kind}</Badge>
                  </Link>
                ))}
              </div>
            )}
            {resources.recordings?.length > 0 && (
              <div className="space-y-1.5">
                {resources.recordings.map((r, idx) => (
                  <Link
                    key={r.id || `${r.link}-${idx}`}
                    to={r.link}
                    className="flex items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text hover:border-primary/50"
                  >
                    <Video className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                    <span className="truncate">{r.title}</span>
                    <span className="ml-auto text-xs text-muted shrink-0">{r.date}</span>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>
    );
  }

  // Teacher / Admin View
  const batches = data?.batches || [];
  const items = data?.items || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Weak Topics & Revision"
        description="See topics where students struggle most in each batch and create a targeted DPP."
      />

      {batches.length > 0 && (
        <div className="max-w-xs">
          <Select
            label="Batch"
            value={data?.batchId || selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            options={batches.map((b) => ({ value: b.id, label: b.name }))}
          />
        </div>
      )}

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={RefreshCw}
            title="No weak topics recorded for this batch"
            description="Topics appear automatically from closed test wrong answers and topic doubts."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card
              key={`${item.subjectId}-${item.topicId}`}
              className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-heading text-base font-semibold text-text">
                    {item.topicName}
                  </h3>
                  <Badge variant="neutral">{item.subjectName}</Badge>
                </div>
                <p className="text-xs text-muted">
                  {item.studentCount} student{item.studentCount === 1 ? '' : 's'} · {item.wrongCount} wrong ·{' '}
                  {item.doubtCount} doubt{item.doubtCount === 1 ? '' : 's'}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={FilePlus2}
                loading={dppMut.isPending}
                onClick={() => handleCreateDpp(item)}
              >
                Create DPP
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
