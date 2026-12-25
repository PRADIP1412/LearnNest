import { useId } from 'react';
import { cn } from '../../lib/cn.js';

export function Textarea({
  label,
  hint,
  error,
  id,
  required,
  rows = 3,
  className,
  textareaClassName,
  ...props
}) {
  const autoId = useId();
  const textareaId = id || autoId;
  const hintId = hint ? `${textareaId}-hint` : undefined;
  const errorId = error ? `${textareaId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('w-full space-y-1.5', className)}>
      {label && (
        <label
          htmlFor={textareaId}
          className="block text-sm font-medium text-text"
        >
          {label}
          {required && (
            <span className="ml-0.5 text-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      <textarea
        id={textareaId}
        rows={rows}
        required={required}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={cn(
          'w-full rounded-input border bg-surface px-3 py-2.5 text-sm text-text placeholder:text-muted/80 transition-colors resize-y disabled:opacity-60 disabled:cursor-not-allowed',
          error ? 'border-danger' : 'border-border hover:border-muted/60',
          textareaClassName
        )}
        {...props}
      />
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
      {!error && hint && (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
