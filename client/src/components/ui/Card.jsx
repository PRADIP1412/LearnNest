import { cn } from '../../lib/cn.js';

export function Card({
  title,
  description,
  actions,
  footer,
  padding = 'md',
  className,
  children,
}) {
  const padClass =
    padding === 'none' ? '' : padding === 'sm' ? 'p-4' : 'p-5';

  return (
    <section
      className={cn(
        'min-w-0 rounded-card border border-border bg-surface text-text ln-card-shadow',
        className
      )}
    >
      {(title || description || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="space-y-0.5 min-w-0">
            {title && (
              <h2 className="text-base font-bold text-text">{title}</h2>
            )}
            {description && (
              <p className="text-sm text-muted">{description}</p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={padClass}>{children}</div>
      {footer && (
        <footer className="border-t border-border bg-bg/50 px-5 py-3 rounded-b-card">
          {footer}
        </footer>
      )}
    </section>
  );
}
