import { Inbox } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export function EmptyState({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  description = 'Items will appear here once they are added.',
  action,
  className,
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-card border border-dashed border-border bg-bg/40 px-6 py-10 text-center',
        className
      )}
    >
      <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-surface border border-border text-muted">
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h3 className="text-base font-bold text-text">{title}</h3>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
