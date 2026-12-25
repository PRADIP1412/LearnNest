import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

const ToastContext = createContext(null);

const TONE_META = {
  success: { icon: CheckCircle2, border: 'border-success/40', iconClass: 'text-success' },
  error: { icon: XCircle, border: 'border-danger/40', iconClass: 'text-danger' },
  warning: { icon: AlertTriangle, border: 'border-accent/40', iconClass: 'text-accent' },
  info: { icon: Info, border: 'border-primary/40', iconClass: 'text-primary' },
};

export function Toast({
  title,
  message,
  tone = 'info',
  onClose,
  className,
}) {
  const meta = TONE_META[tone] || TONE_META.info;
  const Icon = meta.icon;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex w-full max-w-sm items-start gap-3 rounded-card border bg-surface p-3.5 text-text ln-pop-shadow',
        meta.border,
        className
      )}
    >
      <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', meta.iconClass)} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="text-sm font-semibold text-text">{title}</p>}
        {message && <p className="text-sm text-muted">{message}</p>}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss notification"
          className="rounded p-1 text-muted hover:bg-bg hover:text-text cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

let toastIdSeq = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    ({ title, message, tone = 'info', durationMs = 4000 }) => {
      toastIdSeq += 1;
      const id = toastIdSeq;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, tone }]);
      if (durationMs > 0) {
        setTimeout(() => dismiss(id), durationMs);
      }
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-20 right-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 md:bottom-5 md:right-5"
      >
        {toasts.map((item) => (
          <div key={item.id} className="pointer-events-auto">
            <Toast
              title={item.title}
              message={item.message}
              tone={item.tone}
              onClose={() => dismiss(item.id)}
            />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
