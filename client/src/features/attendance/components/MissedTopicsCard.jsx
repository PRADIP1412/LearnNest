import { AlertTriangle, BookOpenCheck, HelpCircle } from 'lucide-react';
import { Badge, Card, EmptyState, Skeleton } from '../../../components/ui/index.js';
import { useMissedTopicsQuery } from '../api/useAttendance.js';

export function MissedTopicsCard({ studentId }) {
  const query = useMissedTopicsQuery({ studentId }, { enabled: Boolean(studentId) });

  if (query.isPending) return <Skeleton lines={4} />;
  if (query.isError) return null;

  const { missed = [], unknown = [], previouslyCovered = [] } = query.data || {};
  const hasAny = missed.length > 0 || unknown.length > 0 || previouslyCovered.length > 0;

  return (
    <Card
      title="Missed Topics & Catch-Up"
      description="Only subjects you take are listed. Unmarked classes show as Unknown (never counted as missed)."
    >
      {!hasAny ? (
        <EmptyState
          icon={BookOpenCheck}
          title="All caught up"
          description="No missed or unmarked topics found."
        />
      ) : (
        <div className="space-y-4 text-sm">
          {missed.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold text-danger inline-flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                Missed ({missed.length})
              </p>
              <ul className="space-y-2">
                {missed.map((m, idx) => (
                  <li key={`${m.topicId}-${m.classDate}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-danger/35 bg-danger/5 p-3">
                    <div>
                      <p className="font-semibold text-text">{m.topicName}</p>
                      <p className="text-xs text-muted">
                        {m.subjectName} · {m.unitTitle} · Class date: {m.classDate}
                      </p>
                    </div>
                    <Badge variant="danger">
                      {m.reason === 'joined_later' ? 'Before joining' : 'Absent'}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {unknown.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold text-accent inline-flex items-center gap-1.5">
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
                Unknown — Unmarked Classes ({unknown.length})
              </p>
              <ul className="space-y-2">
                {unknown.map((u, idx) => (
                  <li key={`${u.topicId}-${u.classDate}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-accent/35 bg-accent/10 p-3">
                    <div>
                      <p className="font-semibold text-text">{u.topicName}</p>
                      <p className="text-xs text-muted">
                        {u.subjectName} · {u.unitTitle} · Class date: {u.classDate}
                      </p>
                    </div>
                    <Badge variant="accent">Unmarked</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {previouslyCovered.length > 0 && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="font-semibold text-muted">
                Previously Covered ({previouslyCovered.length})
              </p>
              <ul className="space-y-1.5">
                {previouslyCovered.map((pc, idx) => (
                  <li key={`${pc.topicId}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 px-3 py-2 text-xs">
                    <span className="text-text font-medium">{pc.topicName} ({pc.subjectName})</span>
                    <Badge variant="neutral">Previously covered</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
