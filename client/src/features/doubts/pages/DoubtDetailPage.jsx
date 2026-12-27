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
  ThumbsUp,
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
  useToggleHelpful,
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

  const [replyText, setReplyText] = useState('');
  const [replyFile, setReplyFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eText, setEText] = useState('');

  const [reassignOpen, setReassignOpen] = useState(false);
  const [newTeacherId, setNewTeacherId] = useState('');

  const teachersQ = useUsersQuery(
    { role: 'teacher', status: 'active', limit: 100 },
    { enabled: user?.role === 'admin' && reassignOpen }
  );

  const d = doubtQ.data;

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
