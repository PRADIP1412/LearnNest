import { Info } from 'lucide-react';
import { Badge, Card } from '../../../components/ui/index.js';

export function XpRulesPanel({ rules }) {
  if (!rules) return null;

  return (
    <Card
      title="How XP Is Earned"
      description="XP is calculated live from verified records and never stored permanently."
    >
      <div className="space-y-4">
        <ul className="divide-y divide-border">
          {(rules.xpRules || []).map((rule) => (
            <li
              key={rule.key}
              className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold text-text">{rule.label}</p>
                <p className="text-xs text-muted leading-relaxed">{rule.description}</p>
              </div>
              <div className="shrink-0">
                <Badge variant="primary">+{rule.xp} XP</Badge>
              </div>
            </li>
          ))}
        </ul>

        {(rules.notes || []).length > 0 && (
          <div className="rounded-input border border-border bg-bg p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-text">
              <Info className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Important Rules</span>
            </div>
            <ul className="list-disc pl-5 space-y-1 text-xs text-muted">
              {rules.notes.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
