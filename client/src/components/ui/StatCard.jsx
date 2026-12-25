import { cn } from '../../lib/cn.js';

const TONE_CLASSES = {
  primary: 'bg-primary/12 text-primary',
  accent: 'bg-accent/12 text-accent',
  success: 'bg-success/12 text-success',
  danger: 'bg-danger/12 text-danger',
  neutral: 'bg-bg text-muted border border-border',
};

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'primary',
  className,
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-4 rounded-card border border-border bg-surface p-5 ln-card-shadow',
        className
      )}
    >
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium text-muted truncate">{label}</p>
        <p className="font-heading text-2xl font-bold tracking-tight text-text">
          {value}
        </p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {Icon && (
        <span
          className={cn(
            'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-input',
            TONE_CLASSES[tone] || TONE_CLASSES.primary
          )}
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" />
        </span>
      )}
    </div>
  );
}
