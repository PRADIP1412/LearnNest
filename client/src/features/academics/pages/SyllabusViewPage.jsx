import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
} from 'lucide-react';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import {
  fetchBookFileUrl,
  fetchUnitFileUrl,
  formatCourseLabel,
  useSubjectQuery,
} from '../api/useAcademics.js';

export default function SyllabusViewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const query = useSubjectQuery(id);
  const [collapsed, setCollapsed] = useState({});
  const [openingId, setOpeningId] = useState('');

  const handleOpenUnitPdf = async (unitId) => {
    setOpeningId(`unit:${unitId}`);
    try {
      const data = await fetchUnitFileUrl(id, unitId);
      if (data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast({ tone: 'error', title: 'Could not open unit PDF', message: err?.message });
    } finally {
      setOpeningId('');
    }
  };

  const handleOpenBookPdf = async (bookId) => {
    setOpeningId(`book:${bookId}`);
    try {
      const data = await fetchBookFileUrl(id, bookId);
      if (data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast({ tone: 'error', title: 'Could not open book PDF', message: err?.message });
    } finally {
      setOpeningId('');
    }
  };

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="h-44 rounded-card" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        title="Syllabus unavailable"
        message={query.error?.message || 'You do not have access to this syllabus.'}
        onRetry={() => query.refetch()}
      />
    );
  }

  const subject = query.data;
  const units = (subject.units || []).filter((u) => u.status !== 'retired');
  const books = subject.books || [];
  const totalTopics = units.reduce(
    (sum, u) => sum + (u.topics || []).filter((t) => t.status !== 'retired').length,
    0
  );
  const totalClasses = units.reduce(
    (sum, u) =>
      sum +
      (u.topics || [])
        .filter((t) => t.status !== 'retired')
        .reduce((tSum, t) => tSum + (t.estimatedClasses ?? 1), 0),
    0
  );

  const toggleUnit = (unitId) => {
    setCollapsed((prev) => ({ ...prev, [unitId]: !prev[unitId] }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${subject.name} Syllabus`}
        description={
          subject.course ? formatCourseLabel(subject.course) : 'Published curriculum'
        }
        badge={
          <Badge variant="primary">
            v{subject.syllabus?.version ?? 0}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {user?.role === 'student' && (
              <Link
                to={`/student/subjects/${id}/path`}
                className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-bg px-3 text-sm font-medium text-text hover:border-primary/50 whitespace-nowrap"
              >
                Learning Path
              </Link>
            )}
            <Button
              variant="secondary"
              size="sm"
              leftIcon={ArrowLeft}
              onClick={() => navigate(-1)}
            >
              Back
            </Button>
            {subject.syllabus?.file?.downloadUrl && (
              <a
                href={subject.syllabus.file.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 whitespace-nowrap"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>View PDF</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <p className="text-xs font-medium text-muted">Units</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">{units.length}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Topics</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">{totalTopics}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Est. Classes</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text">{totalClasses}</p>
        </Card>
      </div>

      {books.length > 0 && (
        <Card
          title="Subject Books"
          description="Reference textbooks and full-subject PDFs."
        >
          <ul className="divide-y divide-border">
            {books.map((book) => (
              <li
                key={book.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <BookOpen className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text break-words">{book.title}</p>
                    {book.size > 0 && (
                      <p className="text-xs text-muted">
                        {(book.size / (1024 * 1024)).toFixed(2)} MB PDF
                      </p>
                    )}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={Download}
                  loading={openingId === `book:${book.id}`}
                  onClick={() => handleOpenBookPdf(book.id)}
                >
                  Open Book PDF
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {units.length === 0 ? (
        <Card>
          <EmptyState
            icon={BookOpen}
            title="No syllabus published yet"
            description="Your administrator has not published units and topics for this subject yet."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {units.map((unit, uIdx) => {
            const activeTopics = (unit.topics || []).filter((t) => t.status !== 'retired');
            const unitClasses = activeTopics.reduce(
              (sum, t) => sum + (t.estimatedClasses ?? 1),
              0
            );
            const isOpen = !collapsed[unit._id];

            return (
              <Card key={unit._id} padding="none">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-5">
                  <button
                    type="button"
                    onClick={() => toggleUnit(unit._id)}
                    aria-expanded={isOpen}
                    className="flex flex-1 min-w-0 items-start gap-2.5 text-left hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <p className="font-heading text-base font-semibold text-text break-words">
                        Unit {uIdx + 1}: {unit.title}
                      </p>
                      <p className="text-xs text-muted">
                        {activeTopics.length} {activeTopics.length === 1 ? 'topic' : 'topics'} · {unitClasses} est. classes
                      </p>
                    </div>
                  </button>
                  {unit.hasFile && (
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={FileText}
                      loading={openingId === `unit:${unit._id}`}
                      onClick={() => handleOpenUnitPdf(unit._id)}
                    >
                      Unit PDF
                    </Button>
                  )}
                </div>

                {isOpen && (
                  <ul className="divide-y divide-border border-t border-border">
                    {activeTopics.map((topic, tIdx) => (
                      <li
                        key={topic._id}
                        className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm sm:px-5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span className="mt-0.5 text-xs font-medium text-muted tabular-nums w-6 shrink-0">
                            {uIdx + 1}.{tIdx + 1}
                          </span>
                          <span className="text-text break-words">{topic.name}</span>
                        </div>
                        <Badge variant="neutral" icon={Clock} className="shrink-0">
                          {topic.estimatedClasses} {topic.estimatedClasses === 1 ? 'class' : 'classes'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
