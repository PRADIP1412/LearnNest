import { AlertCircle, RotateCw } from 'lucide-react';
import { Button } from './Button.jsx';
import { cn } from '../../lib/cn.js';

export function ErrorState({
  title = 'Could not load data',
  message = 'Something went wrong while fetching this view. Please try again.',
  onRetry,
  retryLabel = 'Try again',
  className,
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-card border border-danger/35 bg-danger/5 px-6 py-8 text-center',
        className
      )}
    >
      <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-danger/12 text-danger">
        <AlertCircle className="h-6 w-6" aria-hidden="true" />
      </span>
      <h3 className="text-base font-bold text-text">{title}</h3>
      {message && (
        <p className="mt-1 max-w-md text-sm text-muted">{message}</p>
      )}
      {onRetry && (
        <Button
          variant="secondary"
          size="sm"
          leftIcon={RotateCw}
          onClick={onRetry}
          className="mt-4"
        >
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
