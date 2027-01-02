import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Flame, Info, Sparkles, Swords, Trophy } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
  Tabs,
} from '../../../components/ui/index.js';
import { useMyGamificationQuery } from '../api/useGamification.js';
import { BadgesGrid } from '../components/BadgesGrid.jsx';
import { XpRulesPanel } from '../components/XpRulesPanel.jsx';

export default function StudentXpPage() {
  const [tab, setTab] = useState('overview');
  const query = useMyGamificationQuery();

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
        <Skeleton className="h-60 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const data = query.data;
  const lb = data.batchLeaderboard;

  return (
    <div className="space-y-6">
      <PageHeader
        title="XP & Badges"
        description="Track your all-time learning progress, badges, and XP in your current batch."
        badge={<Badge variant="success">Live</Badge>}
        actions={
          <Link
            to="/student/competitions"
            className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
          >
            <Swords className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Batch Competitions</span>
          </Link>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="All-Time XP"
          value={String(data.totalXp ?? 0)}
          hint="Across all your classes and exams"
          icon={Sparkles}
          tone="primary"
        />
        <StatCard
          label="Badges Earned"
          value={`${data.earnedBadgeCount ?? 0} / ${data.totalBadgeCount ?? 0}`}
          hint="Calculated automatically"
          icon={Award}
          tone="accent"
        />
        <StatCard
          label="XP in this batch"
          value={lb?.myEntry ? `${lb.myEntry.xp} XP` : '—'}
          hint={
            lb?.myEntry?.rank
              ? `Batch rank #${lb.myEntry.rank} of ${lb.totalActiveStudents}`
              : 'No active batch'
          }
          icon={Trophy}
          tone="success"
        />
      </div>

      <Tabs
        ariaLabel="XP and badges sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'overview', label: 'Badges & Breakdown', icon: Award },
          { value: 'leaderboard', label: 'XP in this batch', icon: Trophy },
          { value: 'rules', label: 'How it works', icon: Info },
        ]}
      />

      {tab === 'overview' && (
        <div className="space-y-6">
          <Card
            title="Your Badges"
            description="Every badge updates automatically after regrades, attendance edits, or resubmissions."
          >
            <BadgesGrid badges={data.badges || []} />
          </Card>

          <Card
            title="All-Time XP Breakdown"
            description="Separate from XP in this batch. Empty attempts, voided work, and revision quizzes earn 0 XP."
          >
            <ul className="divide-y divide-border">
              {(data.breakdown || []).map((item) => (
                <li
                  key={item.key}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-text">{item.label}</p>
                    <p className="text-xs text-muted tabular-nums">{item.count} counted</p>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums text-text">
                    {item.xp} XP
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-center gap-2 rounded-input border border-border bg-bg p-3 text-xs text-muted">
              <Flame className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                Daily quiz streak: <strong className="text-text">{data.streak?.currentStreak ?? 0} days</strong>{' '}
                (longest: <strong className="text-text">{data.streak?.longestStreak ?? 0} days</strong>).
              </span>
            </div>
          </Card>
        </div>
      )}

      {tab === 'leaderboard' && (
        <Card
          title="XP in this batch"
          description={
            lb?.note ||
            'Shows XP earned in this batch only (from your joining date), separate from all-time XP.'
          }
          actions={
            lb?.batch ? <Badge variant="primary">{lb.batch.name}</Badge> : null
          }
        >
          {!lb ? (
            <EmptyState
              icon={Trophy}
              title="No active batch"
              description="Join an active batch to see your XP in this batch leaderboard."
            />
          ) : lb.top.length === 0 ? (
            <EmptyState
              icon={Trophy}
              title="No classmates yet"
              description="Once students are enrolled, rankings will appear here."
            />
          ) : (
            <div className="space-y-4">
              <div className="rounded-input border border-border bg-bg p-3 text-xs text-muted">
                This board ranks <strong className="text-text">XP in this batch</strong> only (separate from your all-time XP of{' '}
                <strong className="text-text">{data.totalXp} XP</strong>). Only names and XP are shown.
              </div>

              <ul className="divide-y divide-border">
                {lb.top.map((row, idx) => (
                  <li
                    key={`${row.rank}-${row.name}-${idx}`}
                    className={`flex items-center justify-between gap-3 rounded-input px-3 py-2.5 text-sm ${
                      row.isMe ? 'bg-primary/10 font-semibold' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-xs font-bold tabular-nums text-text">
                        #{row.rank}
                      </span>
                      <span className="truncate text-text">
                        {row.name}
                        {row.isMe ? ' (You)' : ''}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-text">
                      {row.xp} XP
                    </span>
                  </li>
                ))}
              </ul>

              {lb.tiedMoreCount > 0 && (
                <p className="text-xs text-muted px-3">
                  +{lb.tiedMoreCount} more {lb.tiedMoreCount === 1 ? 'student' : 'students'} tied in the top 10.
                </p>
              )}

              {lb.myEntry && !lb.top.some((r) => r.isMe) && (
                <div className="rounded-input border border-primary/40 bg-primary/8 px-3 py-2.5 flex items-center justify-between gap-3 text-sm font-semibold">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold tabular-nums text-on-primary">
                      #{lb.myEntry.rank}
                    </span>
                    <span className="truncate text-text">{lb.myEntry.name} (You)</span>
                  </div>
                  <span className="shrink-0 tabular-nums text-text">{lb.myEntry.xp} XP</span>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {tab === 'rules' && <XpRulesPanel rules={data.rules} />}
    </div>
  );
}
