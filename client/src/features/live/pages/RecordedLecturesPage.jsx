import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PlayCircle, Plus, Trash2, Video } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';
import {
  useCreateUploadedVideo,
  useDeleteUploadedVideo,
  useRecordedLectures,
} from '../api/useRecordingsAndPolls.js';

export default function RecordedLecturesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';

  const [subjectId, setSubjectId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [topicId, setTopicId] = useState('');
  const [page, setPage] = useState(1);

  const [showAdd, setShowAdd] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Add video form state
  const [vTitle, setVTitle] = useState('');
  const [vSubjectId, setVSubjectId] = useState('');
  const [vBatchIds, setVBatchIds] = useState([]);
  const [vParts, setVParts] = useState([{ title: 'Part 1', url: '' }]);
  const [formErr, setFormErr] = useState('');

  const subjectsQuery = useSubjectsQuery({ limit: 500 });
  const batchesQuery = useBatchesQuery({ status: 'active', limit: 500 }, { enabled: isStaff });

  const recordingsQuery = useRecordedLectures({
    subjectId,
    topicId,
    fromDate,
    toDate,
    search,
    page,
    limit: 20,
  });

  const createVideo = useCreateUploadedVideo();
  const deleteVideo = useDeleteUploadedVideo();

  const subjects = subjectsQuery.data?.subjects || [];
  const batches = batchesQuery.data?.batches || [];
  const items = recordingsQuery.data?.items || [];
  const meta = recordingsQuery.data?.meta;

  const selectedSubjectTopics = (() => {
    if (!subjectId) return [];
    const s = subjects.find((x) => x.id === subjectId);
    const out = [];
    for (const u of s?.units || []) {
      for (const t of u.topics || []) {
        if (t.status !== 'retired') out.push({ id: t.id || t._id, name: t.name });
      }
    }
    return out;
  })();

  const toggleBatch = (id) => {
    setVBatchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreateVideo = async (e) => {
    e.preventDefault();
    setFormErr('');
    if (!vTitle.trim() || !vSubjectId || vBatchIds.length === 0) {
      setFormErr('Enter a title, subject, and at least one batch.');
      return;
    }
    if (vParts.some((p) => !p.url.trim())) {
      setFormErr('Enter a YouTube link for every part.');
      return;
    }
    try {
      await createVideo.mutateAsync({
        title: vTitle.trim(),
        subjectId: vSubjectId,
        batchIds: vBatchIds,
        parts: vParts.map((p, idx) => ({ title: p.title.trim() || `Part ${idx + 1}`, url: p.url.trim() })),
      });
      setShowAdd(false);
      setVTitle('');
      setVSubjectId('');
      setVBatchIds([]);
      setVParts([{ title: 'Part 1', url: '' }]);
      toast({ tone: 'success', title: 'Video added', message: 'Eligible students have been notified.' });
    } catch (err) {
      setFormErr(err?.message || 'Could not add video.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteVideo.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
      toast({ tone: 'success', title: 'Video hidden', message: 'Removed from list while preserving watch history.' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not delete video', message: err?.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recorded Lectures"
        description={
          isStaff
            ? 'Browse class recordings and add standalone uploaded YouTube videos shared across batches.'
            : 'Watch recorded classes and topic videos anytime with resume and bookmarks.'
        }
        actions={
          isStaff && (
            <Button onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> Add Video
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="Search"
            placeholder="Title or keyword..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-text">Subject</span>
            <select
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setTopicId('');
                setPage(1);
              }}
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            >
              <option value="">All subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="From date"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
          />
          <Input
            label="To date"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {selectedSubjectTopics.length > 0 && (
          <div className="mt-3 max-w-sm">
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-text">Topic</span>
              <select
                value={topicId}
                onChange={(e) => {
                  setTopicId(e.target.value);
                  setPage(1);
                }}
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              >
                <option value="">All topics</option>
                {selectedSubjectTopics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </Card>

      {recordingsQuery.isPending ? (
        <Skeleton lines={5} />
      ) : recordingsQuery.isError ? (
        <ErrorState message={recordingsQuery.error?.message} onRetry={() => recordingsQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Video}
          title="No recordings found"
          description="Recordings appear here once your teacher adds YouTube links."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <Card key={item.id} className="flex flex-col justify-between gap-3 p-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Badge variant={item.kind === 'video' ? 'accent' : 'primary'}>
                    {item.kind === 'video' ? 'Uploaded Video' : 'Class Recording'}
                  </Badge>
                  {user?.role === 'student' && item.watchedCompleted && (
                    <Badge variant="success">Watched</Badge>
                  )}
                </div>
                <h2 className="font-heading text-base font-semibold text-text">{item.title}</h2>
                <p className="text-xs text-muted">
                  {item.subjectName} · {item.date} · {item.teacherName}
                </p>
                <p className="text-xs text-muted">
                  {item.batchName}
                  {item.sharedBatchNames?.length > 0 ? `, ${item.sharedBatchNames.join(', ')}` : ''}
                  {' · '}
                  {item.partsCount} part{item.partsCount === 1 ? '' : 's'}
                </p>
                {item.topics?.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {item.topics.slice(0, 3).map((t) => (
                      <Badge key={t.topicId} variant="neutral">
                        {t.name}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                <Link
                  to={`/recordings/${item.id}`}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-input bg-primary px-4 text-sm font-semibold text-on-primary hover:opacity-90"
                >
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Watch</span>
                </Link>
                {item.canManage && item.kind === 'video' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Delete video"
                    onClick={() => setDeleteTarget(item)}
                  >
                    <Trash2 className="h-4 w-4 text-danger" />
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {/* Add Uploaded Video Modal */}
      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Add Uploaded Video" size="lg">
        <form onSubmit={handleCreateVideo} className="space-y-4">
          <p className="text-xs text-muted">
            Share an Unlisted YouTube video (embedding allowed) with one or more batches. Uploaded videos never affect timetable, attendance, syllabus progress, or forecast.
          </p>
          <Input
            label="Title"
            required
            placeholder="e.g. Revision Session — Normalization"
            value={vTitle}
            onChange={(e) => setVTitle(e.target.value)}
          />
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-text">Subject</span>
            <select
              required
              value={vSubjectId}
              onChange={(e) => setVSubjectId(e.target.value)}
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            >
              <option value="">Choose subject...</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-text">Share with batches</span>
            <div className="flex flex-wrap gap-2">
              {batches.map((b) => {
                const checked = vBatchIds.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => toggleBatch(b.id)}
                    className={`rounded-input border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      checked
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-surface text-muted'
                    }`}
                  >
                    {b.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            {vParts.map((p, idx) => (
              <div key={idx} className="grid gap-2 sm:grid-cols-3">
                <Input
                  label={`Part ${idx + 1} title`}
                  value={p.title}
                  onChange={(e) =>
                    setVParts((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x))
                    )
                  }
                />
                <div className="sm:col-span-2">
                  <Input
                    label="YouTube URL"
                    required
                    placeholder="https://youtu.be/..."
                    value={p.url}
                    onChange={(e) =>
                      setVParts((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x))
                      )
                    }
                  />
                </div>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setVParts((p) => [...p, { title: `Part ${p.length + 1}`, url: '' }])}
            >
              <Plus className="h-4 w-4" /> Add Part
            </Button>
          </div>
          {formErr && <p className="text-sm text-danger">{formErr}</p>}
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createVideo.isPending}>
              Save Video
            </Button>
          </div>
        </form>
      </Modal>

      {/* Soft Delete Confirmation */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Hide uploaded video?"
      >
        <div className="space-y-4">
          <p className="text-sm text-text">
            Remove <strong>{deleteTarget?.title}</strong> from the Recorded Lectures list? Student watch history will be preserved.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleteVideo.isPending} onClick={handleConfirmDelete}>
              Hide Video
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
