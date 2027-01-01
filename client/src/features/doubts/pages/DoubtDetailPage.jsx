import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  Paperclip,
  Send,
  Share2,
  ThumbsUp,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiClient } from '../../../lib/axios.js';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useUsersQuery } from '../../users/api/useUsers.js';
import {
  uploadPrivateAsset,
  useAddDoubtReply,
  useDoubt,
  useResolveDoubt,
  useShareDoubt,
  useSimilarDoubts,
  useToggleHelpful,
  useUnshareDoubt,
  useUpdateDoubt,
} from '../api/useDoubts.js';

function DoubtImageThumb({ doubtId, index, name }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    apiClient.get(`/doubts/${doubtId}/images/${index}`).then((r) => setUrl(r.data.url)).catch(() => {});
  }, [doubtId, index]);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={name} className="max-h-56 rounded-input border border-border object-contain" />
    </a>
  );
}

export default function DoubtDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const doubtQ = useDoubt(id);
  const replyMut = useAddDoubtReply();
  const helpfulMut = useToggleHelpful();
  const resolveMut = useResolveDoubt();
  const updateMut = useUpdateDoubt();
  const shareMut = useShareDoubt();
  const unshareMut = useUnshareDoubt();

  const [replyText, setReplyText] = useState('');
  const [replyFile, setReplyFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eText, setEText] = useState('');

  const [shareOpen, setShareOpen] = useState(false);
  const [sTitle, setSTitle] = useState('');
  const [sQuestion, setSQuestion] = useState('');
  const [sAnswer, setSAnswer] = useState('');

  const [reassignOpen, setReassignOpen] = useState(false);
  const [newTeacherId, setNewTeacherId] = useState('');

  const teachersQ = useUsersQuery(
    { role: 'teacher', status: 'active', limit: 100 },
    { enabled: user?.role === 'admin' && reassignOpen }
  );

  const d = doubtQ.data;
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  const similarQ = useSimilarDoubts({
    subjectId: d?.subjectId,
    topicId: d?.topicId,
    title: d?.title,
    text: d?.text,
    excludeDoubtId: d?.id,
    enabled: Boolean(isStaff && d?.subjectId),
  });

  const openShareModal = () => {
    if (!d) return;
    const latestStaffReply = [...(d.replies || [])]
      .reverse()
      .find((r) => r.userRole === 'teacher' || r.userRole === 'admin');
    setSTitle(d.sharedCopy?.title || d.title || '');
    setSQuestion(d.sharedCopy?.questionText || d.text || d.title || '');
    setSAnswer(d.sharedCopy?.answerText || latestStaffReply?.text || '');
    setShareOpen(true);
  };

  const handleShareSubmit = async (e) => {
    e.preventDefault();
    try {
      await shareMut.mutateAsync({
        id,
        body: {
          title: sTitle.trim(),
          questionText: sQuestion.trim(),
          answerText: sAnswer.trim(),
        },
      });
      setShareOpen(false);
      toast({ tone: 'success', message: 'Cleaned copy shared for similar doubts.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not share doubt.' });
    }
  };

  const handleUnshare = async () => {
    try {
      await unshareMut.mutateAsync(id);
      toast({ tone: 'success', message: 'Doubt unshared.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not unshare doubt.' });
    }
  };

  const handleReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() && !replyFile) return;
    try {
      await replyMut.mutateAsync({
        id,
        body: {
          text: replyText.trim(),
          file: replyFile ? { publicId: replyFile.publicId, name: replyFile.name } : null,
        },
      });
      setReplyText('');
      setReplyFile(null);
      toast({ tone: 'success', message: 'Reply posted.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not post reply.' });
    }
  };

  const handleDownloadReplyFile = async (replyId) => {
    try {
      const res = await apiClient.get(`/doubts/${id}/replies/${replyId}/file`);
      window.open(res.data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not open file.' });
    }
  };

  const handleHelpful = async (replyId, nextVal) => {
    try {
      await helpfulMut.mutateAsync({ id, replyId, helpful: nextVal });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update helpful mark.' });
    }
  };

  const handleResolve = async () => {
    try {
      await resolveMut.mutateAsync(id);
      toast({ tone: 'success', message: 'Doubt marked resolved.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not resolve doubt.' });
    }
  };

  const handleEdit = async (e) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({ id, body: { title: eTitle.trim(), text: eText.trim() } });
      setEditOpen(false);
      toast({ tone: 'success', message: 'Doubt updated.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not edit doubt.' });
    }
  };

  const handleReassign = async () => {
    if (!newTeacherId) return;
    try {
      await updateMut.mutateAsync({ id, body: { assignedTo: newTeacherId } });
      setReassignOpen(false);
      toast({ tone: 'success', message: 'Doubt reassigned.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not reassign doubt.' });
    }
  };

  if (doubtQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }
  if (doubtQ.isError || !d) {
    return <ErrorState message="Could not load doubt." onRetry={doubtQ.refetch} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={d.title}
        description={`${d.subjectName}${d.topicName ? ` · ${d.topicName}` : ''} · Asked by ${d.studentName} (${d.batchName})`}
        actions={
          <div className="flex flex-wrap gap-2">
            {d.canEdit && (
              <Button variant="secondary" size="sm" onClick={() => { setETitle(d.title); setEText(d.text); setEditOpen(true); }}>
                <Edit3 className="h-4 w-4" /> Edit
              </Button>
            )}
            {user?.role === 'admin' && (
              <Button variant="secondary" size="sm" onClick={() => { setNewTeacherId(d.assignedTo || ''); setReassignOpen(true); }}>
                <UserCheck className="h-4 w-4" /> Reassign
              </Button>
            )}
            {d.canShare && (
              <Button variant="secondary" size="sm" onClick={openShareModal}>
                <Share2 className="h-4 w-4" aria-hidden="true" /> {d.isShared ? 'Edit Shared Copy' : 'Share as Solved'}
              </Button>
            )}
            {d.isShared && d.canUnshare && (
              <Button variant="ghost" size="sm" className="text-danger hover:bg-danger/10" disabled={unshareMut.isPending} onClick={handleUnshare}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Unshare
              </Button>
            )}
            {d.canResolve && (
              <Button size="sm" disabled={resolveMut.isPending} onClick={handleResolve}>
                <CheckCircle2 className="h-4 w-4" /> Mark Resolved
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => navigate(`/${user.role}/doubts`)}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          </div>
        }
      />

      <Card className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant={d.status === 'resolved' ? 'neutral' : d.status === 'answered' ? 'success' : 'primary'}>
            {d.status}
          </Badge>
          <Badge variant="neutral">Assigned: {d.assignedTeacherName}</Badge>
          {d.unanswered48h && (
            <Badge variant="danger"><AlertTriangle className="mr-1 h-3 w-3" /> 48h+ Unanswered</Badge>
          )}
          {d.autoResolved && <Badge variant="neutral">Auto-resolved (7 quiet days)</Badge>}
          {isStaff && d.isShared && <Badge variant="success">Shared (cleaned copy)</Badge>}
        </div>
        {d.sourceRef?.label && (
          <p className="text-xs text-primary">Reference: {d.sourceRef.label}</p>
        )}
        {d.text && <p className="whitespace-pre-wrap text-base text-text">{d.text}</p>}
        {d.images?.length > 0 && (
          <div className="flex flex-wrap gap-3 pt-1">
            {d.images.map((img) => (
              <DoubtImageThumb key={img.publicId} doubtId={d.id} index={img.index} name={img.name} />
            ))}
          </div>
        )}
      </Card>

      {isStaff && (similarQ.data || []).length > 0 && (
        <Card title="Similar Solved Doubts" description="Cleaned answers already shared for this subject/topic.">
          <div className="space-y-2">
            {(similarQ.data || []).map((m) => (
              <div key={m.id} className="rounded-input border border-border bg-bg/50 p-3 space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-semibold text-text">{m.title}</p>
                  <Badge variant="neutral">{m.matchReason}</Badge>
                </div>
                <p className="text-xs text-muted whitespace-pre-wrap">{m.questionText}</p>
                <p className="text-xs text-text border-t border-border pt-1.5 whitespace-pre-wrap">
                  <strong>Answer:</strong> {m.answerText}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="space-y-3">
        <h2 className="font-heading text-lg font-semibold text-text">
          Replies ({d.replies.length})
        </h2>
        {d.replies.map((r) => {
          const isTeacherReply = r.userRole === 'teacher' || r.userRole === 'admin';
          const canMarkHelpful =
            user?.role === 'student' &&
            String(d.studentId) === String(user.id || user._id) &&
            r.userId !== String(user.id || user._id);
          return (
            <Card key={r.id} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-text">{r.userName}</span>
                  <Badge variant={isTeacherReply ? 'primary' : 'neutral'}>{r.userRole}</Badge>
                  {r.helpful && <Badge variant="success">Helpful</Badge>}
                </div>
                <span className="text-xs text-muted">{new Date(r.at).toLocaleString()}</span>
              </div>
              {r.text && <p className="whitespace-pre-wrap text-sm text-text">{r.text}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {r.hasFile && (
                  <Button variant="secondary" size="sm" onClick={() => handleDownloadReplyFile(r.id)}>
                    <Download className="h-3.5 w-3.5" /> {r.fileName || 'Attachment'}
                  </Button>
                )}
                {canMarkHelpful && (
                  <Button variant="ghost" size="sm" onClick={() => handleHelpful(r.id, !r.helpful)}>
                    <ThumbsUp className={`h-4 w-4 ${r.helpful ? 'text-success' : ''}`} />
                    {r.helpful ? 'Marked helpful' : 'Helpful'}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card>
        <form onSubmit={handleReply} className="space-y-3">
          {d.status === 'resolved' && user?.role === 'student' && (
            <p className="text-xs text-muted">Sending a follow-up will reopen this doubt for your teacher.</p>
          )}
          <textarea
            rows={3}
            className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={user?.role === 'student' ? 'Add a follow-up…' : 'Write your explanation…'}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-input border border-border bg-bg px-3 py-1.5 text-xs text-text">
              <Paperclip className="h-3.5 w-3.5" />
              <span>{uploading ? 'Uploading…' : replyFile ? replyFile.name : 'Attach JPG/PNG/PDF'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                className="hidden"
                disabled={uploading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setUploading(true);
                  try {
                    const up = await uploadPrivateAsset({ purpose: 'chat_file', file });
                    setReplyFile(up);
                  } catch (err) {
                    toast({ tone: 'error', message: err?.message || 'Upload failed.' });
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
            <Button type="submit" disabled={uploading || replyMut.isPending}>
              <Send className="h-4 w-4" /> Reply
            </Button>
          </div>
        </form>
      </Card>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Doubt">
        <form onSubmit={handleEdit} className="space-y-3">
          <Input label="Title" required value={eTitle} onChange={(e) => setETitle(e.target.value)} />
          <textarea rows={3} className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text" value={eText} onChange={(e) => setEText(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>

      <Modal open={shareOpen} onClose={() => setShareOpen(false)} title="Share as Solved Doubt" size="lg">
        <form onSubmit={handleShareSubmit} className="space-y-3">
          <p className="rounded-input border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-text">
            Remove any student name, ID, contact info, or personal details before sharing. Private images and files are never copied.
          </p>
          <Input label="Title *" required maxLength={200} value={sTitle} onChange={(e) => setSTitle(e.target.value)} />
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Cleaned Question *</label>
            <textarea required rows={3} maxLength={4000} className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text" value={sQuestion} onChange={(e) => setSQuestion(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Cleaned Answer *</label>
            <textarea required rows={4} maxLength={4000} className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text" value={sAnswer} onChange={(e) => setSAnswer(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShareOpen(false)}>Cancel</Button>
            <Button type="submit" loading={shareMut.isPending}>{d.isShared ? 'Update Shared Copy' : 'Share Cleaned Copy'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={reassignOpen} onClose={() => setReassignOpen(false)} title="Reassign Doubt">
        <div className="space-y-3">
          <select className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={newTeacherId} onChange={(e) => setNewTeacherId(e.target.value)}>
            <option value="">Select active teacher</option>
            {(teachersQ.data?.users || teachersQ.data?.items || []).map((t) => (
              <option key={t.id || t._id} value={t.id || t._id}>{t.name}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReassignOpen(false)}>Cancel</Button>
            <Button onClick={handleReassign}>Reassign</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
