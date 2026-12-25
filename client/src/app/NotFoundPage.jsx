import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';

export default function NotFoundPage() {
  return (
    <section className="mx-auto flex max-w-lg flex-col items-center justify-center rounded-card border border-border bg-surface px-6 py-14 text-center ln-card-shadow">
      <span className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-full bg-accent/12 text-accent">
        <Compass className="h-7 w-7" aria-hidden="true" />
      </span>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">
        Error 404
      </p>
      <h1 className="mt-1 font-heading text-2xl font-bold text-text">
        Page not found
      </h1>
      <p className="mt-2 text-sm text-muted">
        The page you are looking for does not exist or has been moved.
      </p>
      <Link to="/" className="mt-6">
        <Button variant="primary" leftIcon={ArrowLeft}>
          Back to Overview
        </Button>
      </Link>
    </section>
  );
}
