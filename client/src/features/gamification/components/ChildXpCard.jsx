import { Award, Flame, Sparkles } from 'lucide-react';
import { Card, ErrorState, Skeleton, StatCard } from '../../../components/ui/index.js';
import { useStudentGamificationQuery } from '../api/useGamification.js';
import { BadgesGrid } from './BadgesGrid.jsx';

export function ChildXpCard({ childId }) {
  const query = useStudentGamificationQuery(childId, { enabled: Boolean(childId) });

  if (!childId) return null;
  if (query.isPending) return <Skeleton className="h-44 rounded-card" />;
  if (query.isError) {
    return (
      <Card title="XP & Badges">
        <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
      </Card>
    );
  }

  const data = query.data;
  return (
    <Card
      title="XP & Badges"
      description="Your child’s all-time XP and badges calculated live from verified records."
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            label="All-Time XP"
            value={String(data.totalXp ?? 0)}
            icon={Sparkles}
            tone="primary"
          />
          <StatCard
            label="Badges Earned"
            value={`${data.earnedBadgeCount ?? 0} / ${data.totalBadgeCount ?? 0}`}
            icon={Award}
            tone="accent"
          />
          <StatCard
            label="Quiz Streak"
            value={`${data.streak?.currentStreak ?? 0} days`}
            hint={`Longest: ${data.streak?.longestStreak ?? 0} days`}
            icon={Flame}
            tone="success"
          />
        </div>
        <BadgesGrid badges={data.badges || []} />
      </div>
    </Card>
  );
}
