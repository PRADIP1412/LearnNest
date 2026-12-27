import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarOff, ImagePlus, MessageSquare, Plus, Trash2 } from 'lucide-react';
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
import { useSubjectQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';
import { uploadPrivateAsset, useCreateDoubt, useDoubts } from '../api/useDoubts.js';

const STATUS_BADGE = {
  pending: { label: 'Pending', variant: 'accent' },
  assigned: { label: 'Assigned', variant: 'primary' },
  answered: { label: 'Answered', variant: 'success' },
  resolved: { label: 'Resolved', variant: 'neutral' },
};

export default function DoubtsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isStudent = user?.role === 'student';
  const isAdmin = user?.role === 'admin';

  const [status, setStatus] = useState('');
  const [unansweredOnly, setUnansweredOnly] = useState(false);
  const [onLeaveOnly, setOnLeaveOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [askOpen, setAskOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [text, setText] = useState('');
  const [images, setImages] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [sourceRef, setSourceRef] = useState(null);

  const subjectsQ = useSubjectsQuery({ limit: 100 });
  const subjects = subjectsQ.data?.subjects || [];
  const subjDetailQ = useSubjectQuery(subjectId, { enabled: Boolean(subjectId && askOpen) });

  const topics = [];
  for (const u of subjDetailQ.data?.units || []) {
    if (u.status === 'retired') continue;
    for (const tp of u.topics || []) {
      if (tp.status === 'retired') continue;
      topics.push({ id: tp._id || tp.id, name: `${u.title} › ${tp.name}` });
    }
  }

  useEffect(() => {
    if (isStudent && searchParams.get('ask') === '1') {
      setTitle(searchParams.get('title') || '');
      setSubjectId(searchParams.get('subjectId') || '');
      setTopicId(searchParams.get('topicId') || '');
      const sKind = searchParams.get('sourceKind');
      const sRefId = searchParams.get('sourceRefId');
      setSourceRef(
        sKind && sRefId
          ? { kind: sKind, refId: sRefId, label: searchParams.get('sourceLabel') || '' }
          : null
      );
      setAskOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [isStudent, searchParams, setSearchParams]);

  const doubtsQ = useDoubts({
    page,
    limit: 20,
    status: status || undefined,
    unansweredOnly: unansweredOnly ? 'true' : undefined,
    onLeaveOnly: onLeaveOnly ? 'true' : undefined,
  });
  const createMut = useCreateDoubt();

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (images.length >= 3) {
      toast({ tone: 'error', message: 'Maximum 3 images per doubt.' });
      return;
    }
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      toast({ tone: 'error', message: 'Only JPG and PNG images are allowed.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({ tone: 'error', message: 'Image must be 5 MB or smaller.' });
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      const up = await uploadPrivateAsset({ purpose: 'doubt_image', file, onProgress: setProgress });
      setImages((prev) => [...prev, up]);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Image upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await createMut.mutateAsync({
        subjectId,
        topicId: topicId || null,
        title: title.trim(),
        text: text.trim(),
        images: images.map((i) => ({ publicId: i.publicId, name: i.name })),
        sourceRef,
      });
      toast({ tone: 'success', message: 'Doubt submitted to your subject teacher.' });
      setAskOpen(false);
      setTitle('');
      setText('');
      setImages([]);
      setSourceRef(null);
      navigate(`/doubts/${res.data.doubt.id}`);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not submit doubt.' });
    }
  };

  const items = doubtsQ.data?.items || [];
  const meta = doubtsQ.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Doubts"
        description={
          user?.role === 'teacher'
            ? 'Assigned doubts queue — sorted oldest first so nothing waits too long.'
            : isAdmin
              ? 'Monitor unanswered doubts (48h+) and reassign when teachers are on leave.'
              : 'Ask your subject teachers directly and keep track of answers.'
        }
        actions={
          isStudent ? (
            <Button
              onClick={() => {
                setTitle('');
                setText('');
                setSubjectId(subjects[0]?.id || subjects[0]?._id || '');
                setTopicId('');
                setImages([]);
                setSourceRef(null);
                setAskOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Ask Doubt
            </Button>
          ) : null
        }
      />

      <Card className="flex flex-wrap items-center gap-3">
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(1); }}
        >
          <option value="">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="assigned">Assigned</option>
          <option value="answered">Answered</option>
          <option value="resolved">Resolved</option>
        </select>
        {(isAdmin || user?.role === 'teacher') && (
          <label className="flex items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={unansweredOnly} onChange={(e) => setUnansweredOnly(e.target.checked)} />
            <span>48h+ unanswered</span>
          </label>
        )}
        {isAdmin && (
          <label className="flex items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={onLeaveOnly} onChange={(e) => setOnLeaveOnly(e.target.checked)} />
            <span>Teacher on leave</span>
          </label>
        )}
      </Card>

      {doubtsQ.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
      ) : doubtsQ.isError ? (
        <ErrorState message="Could not load doubts." onRetry={doubtsQ.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No doubts yet"
          description={isStudent ? 'Tap Ask Doubt whenever you get stuck on a topic.' : 'You are all caught up!'}
        />
      ) : (
        <div className="space-y-3">
          {items.map((d) => {
            const st = STATUS_BADGE[d.status] || STATUS_BADGE.pending;
            return (
              <Card
                key={d.id}
                className="cursor-pointer space-y-2 transition hover:border-primary"
                onClick={() => navigate(`/doubts/${d.id}`)}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={st.variant}>{st.label}</Badge>
                  <Badge variant="neutral">{d.subjectName}</Badge>
                  {d.topicName && <Badge variant="neutral">{d.topicName}</Badge>}
                  {d.unanswered48h && (
                    <Badge variant="danger">
                      <AlertTriangle className="mr-1 h-3 w-3" /> 48h+ Unanswered
                    </Badge>
                  )}
                  {isAdmin && d.teacherOnLeave && (
                    <Badge variant="accent">
                      <CalendarOff className="mr-1 h-3 w-3" /> Teacher on leave
                    </Badge>
                  )}
                </div>
                <h3 className="font-heading text-base font-semibold text-text">{d.title}</h3>
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span>{d.studentName} ({d.batchName})</span>
                  <span>· Assigned: {d.assignedTeacherName}</span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="h-3.5 w-3.5" /> {d.replyCount}
                  </span>
                  <span>· {new Date(d.createdAt).toLocaleString()}</span>
                </p>
              </Card>
            );
          })}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      <Modal open={askOpen} onClose={() => setAskOpen(false)} title="Ask a Doubt" size="lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          {sourceRef?.label && (
            <div className="rounded-input border border-primary/40 bg-primary/10 px-3 py-2 text-xs text-text">
              Asking about: <span className="font-semibold">{sourceRef.label}</span>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Subject *</label>
              <select required className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setTopicId(''); }}>
                <option value="">Select subject</option>
                {subjects.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Topic (optional)</label>
              <select className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={topicId} onChange={(e) => setTopicId(e.target.value)}>
                <option value="">Any topic</option>
                {topics.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
              </select>
            </div>
          </div>
          <Input label="Short Title *" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Why does K-Means need k?" />
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Details</label>
            <textarea rows={3} className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Describe where you got stuck…" />
          </div>
          <div className="space-y-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text hover:border-primary">
              <ImagePlus className="h-4 w-4" />
              <span>{uploading ? `Uploading ${progress}%` : `Attach Image (${images.length}/3)`}</span>
              <input type="file" accept="image/jpeg,image/png" className="hidden" disabled={uploading || images.length >= 3} onChange={handleImagePick} />
            </label>
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {images.map((img, i) => (
                  <div key={img.publicId} className="flex items-center gap-2 rounded-input border border-border bg-bg px-2.5 py-1 text-xs text-text">
                    <span className="max-w-[160px] truncate">{img.name}</span>
                    <button type="button" onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}>
                      <Trash2 className="h-3.5 w-3.5 text-danger" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAskOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={uploading || createMut.isPending}>Submit Doubt</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
