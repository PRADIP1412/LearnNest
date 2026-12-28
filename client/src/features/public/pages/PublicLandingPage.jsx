import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Clock,
  LogIn,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  UserPlus,
} from 'lucide-react';
import { Badge, Card, Skeleton } from '../../../components/ui/index.js';
import { ThemeSwitch } from '../../../app/ThemeSwitch.jsx';
import { usePublicSiteQuery } from '../api/usePublicSite.js';

/**
 * Public Landing Page (K7) — logged-out `/`.
 * - Plain-text admin-editable institute info (NEVER dangerouslySetInnerHTML).
 * - Active courses grouped by medium (English / Gujarati).
 * - ZERO invented reviews, ratings, testimonials, or student counts.
 * - ZERO private data.
 */
export default function PublicLandingPage() {
  const { data, isPending } = usePublicSiteQuery();
  const inst = data?.institute || {
    name: 'LearnNest Tuition',
    logoUrl: '',
    address: '',
    contactPhone: '',
    contactEmail: '',
    academicYear: '',
    tagline: '',
    about: '',
    timings: '',
  };
  const coursesByMedium = data?.coursesByMedium || {};
  const mediums = Object.keys(coursesByMedium).sort();

  return (
    <div className="min-h-screen bg-bg text-text flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 min-w-0">
            {inst.logoUrl ? (
              <img
                src={inst.logoUrl}
                alt={inst.name}
                className="h-9 w-9 shrink-0 rounded-input object-contain border border-border bg-bg"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-input bg-primary text-on-primary">
                <BookOpen className="h-5 w-5" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 leading-tight">
              <p className="font-heading text-base font-bold text-text truncate">{inst.name}</p>
              {inst.academicYear && (
                <p className="text-[11px] text-muted truncate">Academic Year {inst.academicYear}</p>
              )}
            </div>
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <ThemeSwitch />
            </div>
            <Link
              to="/login"
              className="inline-flex h-9 items-center gap-1.5 rounded-input bg-primary px-3.5 text-sm font-medium text-on-primary hover:opacity-90 whitespace-nowrap"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign In</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-12 px-4 py-10 sm:px-6 sm:py-14">
        {/* Hero */}
        <section className="max-w-3xl space-y-5">
          {inst.academicYear && (
            <Badge variant="accent">Admissions Open · {inst.academicYear}</Badge>
          )}
          <h1 className="font-heading text-3xl font-bold tracking-tight text-text sm:text-5xl">
            {inst.name}
          </h1>
          <p className="text-base text-muted sm:text-lg leading-relaxed">
            {inst.tagline || 'Structured coaching for school students with clear attendance tracking, syllabus progress, live classes, and assessments.'}
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              to="/admission"
              className="inline-flex h-11 items-center gap-2 rounded-input bg-primary px-5 text-sm font-semibold text-on-primary hover:opacity-90 whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>Apply for Admission</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/inquiry"
              className="inline-flex h-11 items-center gap-2 rounded-input border border-border bg-surface px-5 text-sm font-semibold text-text hover:border-primary/50 whitespace-nowrap"
            >
              <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Send Inquiry</span>
            </Link>
          </div>
        </section>

        {/* Courses by Medium */}
        <section aria-labelledby="courses-heading" className="space-y-4">
          <div>
            <h2 id="courses-heading" className="font-heading text-2xl font-bold text-text">
              Courses by Medium
            </h2>
            <p className="text-sm text-muted">Active standards and streams currently offered.</p>
          </div>

          {isPending ? (
            <div className="grid gap-4 md:grid-cols-2">
              <Skeleton className="h-44 rounded-card" />
              <Skeleton className="h-44 rounded-card" />
            </div>
          ) : mediums.length === 0 ? (
            <Card>
              <p className="text-sm text-muted py-4">
                Course details will be listed here soon. Send an inquiry for current batch availability.
              </p>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {mediums.map((medium) => (
                <Card
                  key={medium}
                  title={`${medium} Medium`}
                  description={`${coursesByMedium[medium].length} active course${coursesByMedium[medium].length === 1 ? '' : 's'}`}
                >
                  <div className="flex flex-wrap gap-2">
                    {coursesByMedium[medium].map((c) => (
                      <span
                        key={c.id}
                        className="inline-flex items-center rounded-input border border-border bg-bg px-3 py-1.5 text-sm font-medium text-text"
                      >
                        {c.name}
                        {c.stream ? ` · ${c.stream}` : ''}
                      </span>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* About & Contact */}
        {(inst.about || inst.timings || inst.address || inst.contactPhone || inst.contactEmail) && (
          <section className="grid gap-4 lg:grid-cols-2">
            {inst.about && (
              <Card title="About the Institute">
                <p className="text-sm text-muted whitespace-pre-line leading-relaxed">{inst.about}</p>
              </Card>
            )}

            <Card title="Contact & Timings">
              <ul className="space-y-3 text-sm text-text">
                {inst.timings && (
                  <li className="flex items-start gap-2.5">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="whitespace-pre-line">{inst.timings}</span>
                  </li>
                )}
                {inst.address && (
                  <li className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{inst.address}</span>
                  </li>
                )}
                {inst.contactPhone && (
                  <li className="flex items-center gap-2.5">
                    <Phone className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{inst.contactPhone}</span>
                  </li>
                )}
                {inst.contactEmail && (
                  <li className="flex items-center gap-2.5">
                    <Mail className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{inst.contactEmail}</span>
                  </li>
                )}
              </ul>
            </Card>
          </section>
        )}
      </main>

      <footer className="border-t border-border bg-surface py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-muted sm:px-6">
          <p>{inst.name}</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/admission" className="hover:text-text">Admission</Link>
            <Link to="/inquiry" className="hover:text-text">Inquiry</Link>
            <Link to="/login" className="hover:text-text">Sign In</Link>
            <div className="sm:hidden">
              <ThemeSwitch />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
