import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../../components/ui/index.js';
import { useSubjectQuery } from '../api/useAcademics.js';

export default function SyllabusViewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const query = useSubjectQuery(id);
  const [collapsed, setCollapsed] = useState({});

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
          subject.course
            ? `${subject.course.name}${subject.course.stream ? ` · ${subject.course.stream}` : ''}`
            : 'Published curriculum'
        }
        badge={
          <Badge variant="primary">
            v{subject.syllabus?.version ?? 0}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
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
                <button
                  type="button"
                  onClick={() => toggleUnit(unit._id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-bg/70 transition-colors cursor-pointer sm:px-5"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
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
                  </div>
                </button>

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
