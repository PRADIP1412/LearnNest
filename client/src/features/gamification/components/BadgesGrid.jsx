import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Flame,
  Lock,
  Sparkles,
  Star,
  Target,
  Trophy,
} from 'lucide-react';
import { Badge } from '../../../components/ui/index.js';

const BADGE_ICONS = {
  first_steps: Sparkles,
  regular_learner: CheckCircle2,
  attendance_star: Star,
  on_time_pro: ClipboardCheck,
  quiz_streak_7: Flame,
  sharp_scorer: Target,
  perfect_score: Trophy,
  xp_500: Award,
};

export function BadgesGrid({ badges = [] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {badges.map((b) => {
        const Icon = BADGE_ICONS[b.key] || Award;
        const pct = Math.min(100, Math.round((Math.min(b.current, b.target) / Math.max(1, b.target)) * 100));
        return (
          <div
            key={b.key}
            className={`rounded-card border p-4 space-y-2.5 transition-colors ${
              b.earned
                ? 'border-primary/40 bg-primary/5'
                : 'border-border bg-bg/60'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-input ${
                  b.earned ? 'bg-primary text-on-primary' : 'bg-surface border border-border text-muted'
                }`}
                aria-hidden="true"
              >
                <Icon className="h-4.5 w-4.5" />
              </span>
              {b.earned ? (
                <Badge variant="success" icon={CheckCircle2}>Earned</Badge>
              ) : (
                <Badge variant="neutral" icon={Lock}>Locked</Badge>
              )}
            </div>

            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-text">{b.name}</h3>
              <p className="text-xs text-muted leading-relaxed">{b.description}</p>
            </div>

            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Progress</span>
                <span className="font-medium tabular-nums text-text">
                  {Math.min(b.current, b.target)} / {b.target} {b.unit}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                <div
                  className={`h-full rounded-full ${b.earned ? 'bg-success' : 'bg-primary/60'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
