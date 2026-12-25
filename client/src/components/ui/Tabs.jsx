import { cn } from '../../lib/cn.js';

export function Tabs({
  items = [],
  value,
  onChange,
  ariaLabel = 'Sections',
  className,
}) {
  const handleKeyDown = (e, index) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    let nextIndex = index;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    if (e.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    if (e.key === 'Home') nextIndex = 0;
    if (e.key === 'End') nextIndex = items.length - 1;
    const nextItem = items[nextIndex];
    if (nextItem) onChange?.(nextItem.value);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'ln-no-scrollbar flex gap-1 overflow-x-auto border-b border-border',
        className
      )}
    >
      {items.map((item, idx) => {
        const active = item.value === value;
        const Icon = item.icon;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange?.(item.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer',
              active
                ? 'border-primary text-primary'
                : 'border-transparent text-muted hover:text-text hover:border-border'
            )}
          >
            {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-xs font-semibold',
                  active ? 'bg-primary/15 text-primary' : 'bg-bg text-muted'
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
