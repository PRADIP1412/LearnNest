import { useEffect, useId } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export function Drawer({
  open,
  onClose,
  title,
  side = 'right',
  footer,
  className,
  children,
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      <div
        className="absolute inset-0 bg-text/45"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={cn(
          'relative z-10 flex h-full w-full max-w-xs flex-col bg-surface text-text ln-pop-shadow',
          side === 'left'
            ? 'mr-auto border-r border-border'
            : 'ml-auto border-l border-border',
          className
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3.5">
          {title ? (
            <h2 id={titleId} className="text-base font-bold text-text">
              {title}
            </h2>
          ) : (
            <span />
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="rounded-input p-1.5 text-muted hover:bg-bg hover:text-text cursor-pointer"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="border-t border-border bg-bg/60 px-4 py-3">{footer}</div>
        )}
      </aside>
    </div>
  );
}
