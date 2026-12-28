import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card } from '../../../components/ui/index.js';

/**
 * Wraps each independent dashboard section so a single failed widget
 * shows a calm generic error + retry button without blanking the page.
 */
export function SectionFrame({
  title,
  description,
  linkTo,
  linkLabel = 'View all',
  section,
  onRetry,
  className = '',
  children,
}) {
  const isError = section && section.ok === false;

  return (
    <Card
      title={title}
      description={description}
      className={`min-w-0 overflow-hidden ${className}`}
      actions={
        linkTo ? (
          <Link
            to={linkTo}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline whitespace-nowrap"
          >
            <span>{linkLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : null
      }
    >
      {isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-danger/30 bg-danger/8 p-3.5 text-sm text-danger"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{section.error || 'Unable to load this section right now. Please try again.'}</span>
          </div>
          {onRetry && (
            <Button size="sm" variant="secondary" leftIcon={RefreshCw} onClick={onRetry}>
              Retry
            </Button>
          )}
        </div>
      ) : (
        children
      )}
    </Card>
  );
}

export function formatMinutes12h(minutes = 0) {
  const clamped = Math.max(0, Math.min(1440, Number(minutes) || 0));
  const h24 = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatPaiseToINR(paise = 0) {
  const rupees = (Number(paise) || 0) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}
