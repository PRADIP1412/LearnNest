import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Save,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { LectureAttendancePanel } from '../../attendance/components/LectureAttendancePanel.jsx';
import {
  useBatchProgressQuery,
  useLectureQuery,
  useLogCoverageMutation,
} from '../api/useSchedule.js';
import {
  formatMinutes12h,
  topicStatusBadgeVariant,
  topicStatusLabel,
} from '../utils/time.js';

export default function QuickLogLecturePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const lectureQuery = useLectureQuery(id);
  const lecture = lectureQuery.data;

  const progressQuery = useBatchProgressQuery(
    lecture?.batchId,
    { subjectId: lecture?.subjectId },
    { enabled: Boolean(lecture?.batchId && lecture?.subjectId) }
  );
  const logCoverage = useLogCoverageMutation(id);

  // topicId -> 'completed' | 'partial'
  const [selectedTopics, setSelectedTopics] = useState({});
  const [noNewTopic, setNoNewTopic] = useState(false);
  const [noNewTopicKind, setNoNewTopicKind] = useState('revision');
  const [coverageNote, setCoverageNote] = useState('');
  const [showAllTopics, setShowAllTopics] = useState(false);
  const [screenTab, setScreenTab] = useState('attendance');

  useEffect(() => {
    if (!lecture) return;
    setNoNewTopic(Boolean(lecture.noNewTopic));
    setNoNewTopicKind(lecture.noNewTopicKind || 'revision');
    setCoverageNote(lecture.coverageNote || '');
    const initial = {};
    for (const t of lecture.topics || []) {
      initial[t.topicId] = t.status;
    }
    setSelectedTopics(initial);
  }, [lecture?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const subjectReport = progressQuery.data?.subjects?.[0];

  const orderedTopics = useMemo(() => {
    const all = [];
    for (const unit of subjectReport?.units || []) {
      for (const topic of unit.topics || []) {
        all.push({ ...topic, unitTitle: unit.title });
      }
    }
    // Sort next pending & partial topics FIRST for fast one-thumb logging!
    const rank = (t) => {
      if (selectedTopics[t._id]) return 0;
      if (t.status === 'partial') return 1;
      if (t.status === 'pending') return 2;
      return 3;
    };
    return all.sort((a, b) => rank(a) - rank(b));
  }, [subjectReport, selectedTopics]);

  const visibleTopics = showAllTopics
    ? orderedTopics
    : orderedTopics.filter(
        (t) => t.status !== 'completed' || Boolean(selectedTopics[t._id])
      );

  const toggleTopicStatus = (topicId, status) => {
    setNoNewTopic(false);
    setSelectedTopics((prev) => {
      const next = { ...prev };
      if (next[topicId] === status) {
        delete next[topicId];
      } else {
        next[topicId] = status;
      }
      return next;
    });
  };

  const handleSave = async () => {
    try {
      const payload = noNewTopic
        ? {
            noNewTopic: true,
            noNewTopicKind,
            coverageNote: coverageNote.trim(),
            topics: [],
          }
        : {
            noNewTopic: false,
            noNewTopicKind: null,
            coverageNote: coverageNote.trim(),
            topics: Object.entries(selectedTopics).map(([topicId, status]) => ({
              topicId,
              status,
            })),
          };
      await logCoverage.mutateAsync(payload);
      toast({ tone: 'success', title: 'Coverage saved' });
      navigate(-1);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not save coverage', message: err?.message });
    }
  };

  if (lectureQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }
  if (lectureQuery.isError || !lecture) {
    return <ErrorState message={lectureQuery.error?.message || 'Lecture not found.'} onRetry={() => lectureQuery.refetch()} />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-20">
      <PageHeader
        title={`Log: ${lecture.subjectName}`}
        description={`${lecture.batchName} · ${lecture.date} · ${formatMinutes12h(lecture.startMin)}–${formatMinutes12h(lecture.endMin)}`}
        actions={
          <Button variant="secondary" size="sm" leftIcon={ArrowLeft} onClick={() => navigate(-1)}>
            Back
          </Button>
        }
      />

      {!lecture.canLogCoverage ? (
        <Card>
          <EmptyState
            icon={Clock}
            title="Class has not started yet"
            description={`Attendance and coverage can be logged starting at ${formatMinutes12h(lecture.startMin)} IST on ${lecture.date}.`}
          />
        </Card>
      ) : (
        <>
          <Tabs
            ariaLabel="Class logging sections"
            value={screenTab}
            onChange={setScreenTab}
            items={[
              { value: 'attendance', label: 'Attendance' },
              { value: 'topics', label: 'Topics' },
            ]}
          />

          {screenTab === 'attendance' && (
            <LectureAttendancePanel lectureId={lecture.id} />
          )}

          {screenTab === 'topics' && (
          <>
          <Card padding="none">
            <div className="p-4 border-b border-border flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setNoNewTopic(false)}
                className={`h-11 flex-1 rounded-input border px-4 text-sm font-semibold transition-colors cursor-pointer ${
                  !noNewTopic
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-border bg-bg text-text'
                }`}
              >
                Topics Covered ({Object.keys(selectedTopics).length})
              </button>
              <button
                type="button"
                onClick={() => setNoNewTopic(true)}
                className={`h-11 flex-1 rounded-input border px-4 text-sm font-semibold transition-colors cursor-pointer ${
                  noNewTopic
                    ? 'border-accent bg-accent text-on-primary'
                    : 'border-border bg-bg text-text'
                }`}
              >
                No New Topic
              </button>
            </div>

            <div className="p-4 space-y-3">
              {noNewTopic ? (
                <div className="space-y-3">
                  <Select
                    label="Session type"
                    value={noNewTopicKind}
                    onChange={(e) => setNoNewTopicKind(e.target.value)}
                    options={[
                      { value: 'revision', label: 'Revision' },
                      { value: 'test', label: 'Test / Quiz' },
                      { value: 'doubt', label: 'Doubt Solving' },
                      { value: 'other', label: 'Other' },
                    ]}
                  />
                  <Textarea
                    label="Staff note (required, hidden from students & parents)"
                    required
                    rows={3}
                    placeholder="Brief note about what was covered..."
                    value={coverageNote}
                    onChange={(e) => setCoverageNote(e.target.value)}
                  />
                </div>
              ) : progressQuery.isPending ? (
                <Skeleton lines={4} />
              ) : visibleTopics.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title="No pending topics left"
                  description="All active topics are completed. Tap Show all topics to re-log one, or choose No New Topic."
                />
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-muted">
                    Next pending &amp; partial topics are listed first for quick logging.
                  </p>
                  {visibleTopics.map((topic) => {
                    const picked = selectedTopics[topic._id];
                    return (
                      <div
                        key={topic._id}
                        className="rounded-input border border-border bg-bg/50 p-3 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-text break-words">{topic.name}</p>
                            <p className="text-xs text-muted">{topic.unitTitle} · {topic.estimatedClasses}c</p>
                          </div>
                          <Badge variant={topicStatusBadgeVariant(topic.status)} className="shrink-0">
                            {topicStatusLabel(topic.status)}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            aria-pressed={picked === 'partial'}
                            onClick={() => toggleTopicStatus(topic._id, 'partial')}
                            className={`h-11 rounded-input border text-sm font-semibold transition-colors cursor-pointer ${
                              picked === 'partial'
                                ? 'border-accent bg-accent text-on-primary'
                                : 'border-border bg-surface text-text hover:border-accent/60'
                            }`}
                          >
                            Partial
                          </button>
                          <button
                            type="button"
                            aria-pressed={picked === 'completed'}
                            onClick={() => toggleTopicStatus(topic._id, 'completed')}
                            className={`h-11 rounded-input border text-sm font-semibold transition-colors cursor-pointer ${
                              picked === 'completed'
                                ? 'border-success bg-success text-on-primary'
                                : 'border-border bg-surface text-text hover:border-success/60'
                            }`}
                          >
                            Completed
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {orderedTopics.length > visibleTopics.length && (
                    <Button
                      variant="secondary"
                      className="w-full"
                      onClick={() => setShowAllTopics(true)}
                    >
                      Show all topics ({orderedTopics.length})
                    </Button>
                  )}

                  <Textarea
                    label="Staff note (optional, hidden from students & parents)"
                    rows={2}
                    placeholder="Internal homework / pacing note..."
                    value={coverageNote}
                    onChange={(e) => setCoverageNote(e.target.value)}
                  />
                </div>
              )}
            </div>
          </Card>

          <Button
            className="w-full h-12 text-base"
            leftIcon={Save}
            loading={logCoverage.isPending}
            onClick={handleSave}
          >
            Save Coverage
          </Button>
          </>
          )}
        </>
      )}
    </div>
  );
}
