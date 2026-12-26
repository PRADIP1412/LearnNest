import { useState } from 'react';
import { Award, Download, Flame, Trophy } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import { downloadReportCardPdf, usePerformance } from '../api/useTests.js';

function LeaderboardCard({ title, description, board, showStreak = false }) {
  const top = board?.top || [];
  const myEntry = board?.myEntry;
  const inTop = myEntry && top.some((r) => r.isMe);

  return (
    <Card className="space-y-3">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-text">
          <Trophy className="h-5 w-5 text-accent" />
          {title}
        </h2>
        <p className="text-xs text-muted">{description}</p>
      </div>

      {top.length === 0 ? (
        <p className="rounded-input border border-border bg-bg p-3 text-sm text-muted">
          No ranked results yet. Only closed, required work counts.
        </p>
      ) : (
        <div className="space-y-1.5">
          {top.map((r, idx) => (
            <div
              key={`${r.rank}-${r.name}-${idx}`}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-input border px-3 py-2 text-sm ${
                r.isMe ? 'border-primary bg-primary/10 font-semibold text-text' : 'border-border bg-bg text-text'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Badge variant={r.rank <= 3 ? 'accent' : 'neutral'}>#{r.rank}</Badge>
                <span className="truncate">{r.name}{r.isMe ? ' (You)' : ''}</span>
              </div>
              <div className="flex items-center gap-2">
                {showStreak && r.streak > 0 && (
                  <Badge variant="primary">
                    <Flame className="mr-1 h-3 w-3" /> {r.streak}d
                  </Badge>
                )}
                <span className="font-semibold">{r.percentage}%</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {myEntry && !inTop && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-primary bg-primary/10 px-3 py-2 text-sm font-semibold text-text">
          <div className="flex items-center gap-2">
            <Badge variant="primary">
              {myEntry.rank != null ? `#${myEntry.rank}` : 'Unranked'}
            </Badge>
            <span>{myEntry.name} (You)</span>
          </div>
          <span>{myEntry.percentage != null ? `${myEntry.percentage}%` : 'No eligible work yet'}</span>
        </div>
      )}
    </Card>
  );
}

export default function PerformancePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isStaff = user?.role === 'admin' || user?.role === 'teacher';
  const [batchId, setBatchId] = useState('');
  const [downloading, setDownloading] = useState(false);

  const batchesQ = useBatchesQuery({ status: 'active', limit: 100 }, { enabled: isStaff });
  const batches = batchesQ.data?.batches || [];

  const perfQ = usePerformance({
    batchId: batchId || undefined,
  });

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadReportCardPdf();
      toast({ tone: 'success', message: 'Report card downloaded.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not download report card.' });
    } finally {
      setDownloading(false);
    }
  };

  if (perfQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }
  if (perfQ.isError) {
    return <ErrorState message="Could not load performance data." onRetry={perfQ.refetch} />;
  }

  const data = perfQ.data;
  if (data?.empty) {
    return (
      <div className="space-y-6">
        <PageHeader title="Performance" description="Streaks, leaderboards, topic accuracy, and report cards." />
        <EmptyState title="No active batch data yet" description="Performance appears once enrolled in an active batch." />
      </div>
    );
  }

  const subjects = data?.accuracy?.subjects || [];
  const topics = data?.accuracy?.topics || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Performance & Leaderboards"
        description={data?.batch?.name ? `${data.batch.name} (${data.batch.academicYear})` : 'Track streaks, scores, and topic accuracy.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isStaff && batches.length > 0 && (
              <select
                className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={batchId || data?.batch?.id || ''}
                onChange={(e) => setBatchId(e.target.value)}
              >
                {batches.map((b) => (
                  <option key={b.id || b._id} value={b.id || b._id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            {(user?.role === 'student' || user?.role === 'parent') && (
              <Button disabled={downloading} onClick={handleDownloadPdf}>
                <Download className="h-4 w-4" />
                {downloading ? 'Preparing…' : 'Report Card PDF'}
              </Button>
            )}
          </div>
        }
      />

      {/* Streak card for student / parent */}
      {data?.streak && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-xs text-muted">Current Quiz Streak</p>
            <p className="mt-1 flex items-center gap-2 font-heading text-2xl font-bold text-text">
              <Flame className="h-6 w-6 text-accent" />
              {data.streak.currentStreak} day{data.streak.currentStreak === 1 ? '' : 's'}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted">Longest Streak</p>
            <p className="mt-1 font-heading text-2xl font-bold text-text">
              {data.streak.longestStreak} day{data.streak.longestStreak === 1 ? '' : 's'}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted">Quiz Days Attempted</p>
            <p className="mt-1 font-heading text-2xl font-bold text-text">
              {data.streak.attemptedDays}
            </p>
          </Card>
        </div>
      )}

      {/* Separate leaderboards */}
      <div className="grid gap-4 lg:grid-cols-2">
        <LeaderboardCard
          title="Assessment Leaderboard"
          description="Closed tests & published offline exams (missed = 0, optional excluded, ties at 10th included)."
          board={data?.assessmentBoard}
        />
        <LeaderboardCard
          title="Daily Quiz Leaderboard"
          description="Separate board for closed required daily quizzes & current streak."
          board={data?.quizBoard}
          showStreak
        />
      </div>

      {/* Subject & Topic Accuracy */}
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Award className="h-5 w-5 text-primary" />
          <h2 className="font-heading text-lg font-semibold text-text">
            Subject & Topic Accuracy
          </h2>
        </div>
        <p className="text-xs text-muted">
          Based on closed tests, quizzes, and DPPs. Voided and unanswered questions are excluded.
        </p>

        {subjects.length === 0 ? (
          <p className="text-sm text-muted">No closed question attempts yet.</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {subjects.map((s) => (
                <div key={s.subjectId} className="rounded-input border border-border bg-bg p-3 text-sm">
                  <p className="font-semibold text-text">{s.name}</p>
                  <p className="text-xs text-muted">
                    {s.correct}/{s.attempted} correct
                  </p>
                  <Badge variant={s.accuracyPercent >= 75 ? 'success' : s.accuracyPercent >= 50 ? 'accent' : 'danger'} className="mt-2">
                    {s.accuracyPercent}% accuracy
                  </Badge>
                </div>
              ))}
            </div>

            {topics.length > 0 && (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-sm font-semibold text-text">By Topic</h3>
                <div className="space-y-1.5">
                  {topics.map((tp) => (
                    <div
                      key={`${tp.subjectId}-${tp.topicId}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-text">{tp.topicName}</span>
                        <span className="ml-2 text-xs text-muted">{tp.subjectName}</span>
                      </div>
                      <Badge variant={tp.accuracyPercent >= 75 ? 'success' : tp.accuracyPercent >= 50 ? 'accent' : 'danger'}>
                        {tp.accuracyPercent}% ({tp.correct}/{tp.attempted})
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
