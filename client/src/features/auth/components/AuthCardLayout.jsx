import { BookOpen } from 'lucide-react';
import { ThemeSwitch } from '../../../app/ThemeSwitch.jsx';

export function AuthCardLayout({ title, subtitle, children, footer }) {
  return (
    <div className="min-h-screen bg-bg text-text flex flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-input bg-primary text-on-primary">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-heading text-lg font-bold text-text">
            LearnNest
          </span>
        </div>
        <div className="hidden sm:block">
          <ThemeSwitch />
        </div>
        <div className="sm:hidden">
          <ThemeSwitch compact />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-10 pt-2">
        <div className="w-full max-w-md space-y-5">
          <section className="rounded-card border border-border bg-surface p-6 sm:p-7 ln-card-shadow">
            <div className="mb-6 space-y-1">
              <h1 className="font-heading text-2xl font-bold tracking-tight text-text">
                {title}
              </h1>
              {subtitle && (
                <p className="text-sm text-muted">{subtitle}</p>
              )}
            </div>
            {children}
          </section>
          {footer && (
            <div className="text-center text-sm text-muted">{footer}</div>
          )}
        </div>
      </main>
    </div>
  );
}
