import { cn } from '../../lib/cn.js';

export function Skeleton({ className, lines, rounded = 'rounded-input' }) {
  if (lines && lines > 0) {
    return (
      <div className={cn('space-y-2', className)} aria-hidden="true">
        {Array.from({ length: lines }).map((_, idx) => (
          <div
            key={idx}
            className={cn(
              'h-3.5 animate-pulse bg-border/70',
              rounded,
              idx === lines - 1 ? 'w-2/3' : 'w-full'
            )}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={cn('h-4 w-full animate-pulse bg-border/70', rounded, className)}
    />
  );
}
