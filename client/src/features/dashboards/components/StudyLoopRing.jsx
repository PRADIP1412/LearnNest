/**
 * Calm Study Desk signature element: "Study Loop" progress ring for revision due.
 * Uses CSS token classes only, zero raw hex, accessible text summary, reduced-motion safe.
 */
export function StudyLoopRing({ dueCount = 0, activeCount = 0, masteredCount = 0, totalCount = 0 }) {
  const size = 128;
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  // Completion fraction: mastered / total, or 1 if everything tracked is caught up (dueCount === 0 & total > 0).
  const doneRatio =
    totalCount <= 0
      ? 0
      : Math.min(1, Math.max(0, masteredCount / totalCount));
  const dueRatio =
    totalCount <= 0
      ? 0
      : Math.min(1 - doneRatio, Math.max(0, dueCount / totalCount));

  const doneDash = doneRatio * circumference;
  const dueDash = dueRatio * circumference;

  const statusText =
    totalCount === 0
      ? 'No weak topics yet'
      : dueCount > 0
        ? `${dueCount} ${dueCount === 1 ? 'topic' : 'topics'} due now`
        : 'All caught up';

  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative h-32 w-32 shrink-0">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          role="img"
          aria-label={`Study loop: ${statusText}. ${masteredCount} mastered out of ${totalCount} tracked topics.`}
        >
          {/* Base track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-border"
          />
          {/* Mastered arc */}
          {doneDash > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${doneDash} ${circumference}`}
              className="text-primary transition-[stroke-dasharray] duration-500 motion-reduce:transition-none"
            />
          )}
          {/* Due-now arc */}
          {dueDash > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${dueDash} ${circumference}`}
              strokeDashoffset={-doneDash}
              className="text-accent transition-[stroke-dasharray] duration-500 motion-reduce:transition-none"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-heading text-2xl font-bold tabular-nums text-text">
            {dueCount}
          </span>
          <span className="text-[11px] font-medium text-muted">Due now</span>
        </div>
      </div>

      <div className="min-w-0 space-y-2 text-sm">
        <p className="font-semibold text-text">{statusText}</p>
        <ul className="space-y-1 text-xs text-muted">
          <li className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" aria-hidden="true" />
            <span>Due for revision: <strong className="text-text">{dueCount}</strong></span>
          </li>
          <li className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-border" aria-hidden="true" />
            <span>Active scheduled: <strong className="text-text">{activeCount}</strong></span>
          </li>
          <li className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-primary" aria-hidden="true" />
            <span>Mastered: <strong className="text-text">{masteredCount}</strong></span>
          </li>
        </ul>
      </div>
    </div>
  );
}
