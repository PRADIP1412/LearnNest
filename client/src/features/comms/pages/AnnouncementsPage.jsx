import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Megaphone, Pin, Plus, Trash2, Edit2 } from 'lucide-react';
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
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import {
  useAnnouncementDetailQuery,
  useAnnouncementsQuery,
  useCreateAnnouncementMutation,
  useDeleteAnnouncementMutation,
  useUpdateAnnouncementMutation,
} from '../api/useComms.js';

const ROLES = [
  { value: 'student', label: 'Students' },
  { value: 'parent', label: 'Parents' },
  { value: 'teacher', label: 'Teachers' },
  { value: 'admin', label: 'Admins' },
];

function formatDateIST(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export default function AnnouncementsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const highlightId = params.get('id') || '';

  const isStaff = user?.role === 'admin' || user?.role === 'teacher';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, error, refetch } = useAnnouncementsQuery({
    page,
    limit: 20,
    search,
  });
  const detailQuery = useAnnouncementDetailQuery(highlightId);
  const batchesQuery = useBatchesQuery({ limit: 500 }, { enabled: isStaff });
  const batches = batchesQuery.data?.batches || [];

  const createMut = useCreateAnnouncementMutation();
  const updateMut = useUpdateAnnouncementMutation();
  const deleteMut = useDeleteAnnouncementMutation();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedBatchIds, setSelectedBatchIds] = useState([]);
  const [selectedRoles, setSelectedRoles] = useState([]);
  const [pinned, setPinned] = useState(false);
  // Addition #3: off by default
  const [sendEmail, setSendEmail] = useState(false);
  const [lastDelivery, setLastDelivery] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    if (editing) {
      setTitle(editing.title || '');
      setBody(editing.body || '');
      setPinned(Boolean(editing.pinned));
      setSelectedBatchIds(editing.batchIds || []);
      setSelectedRoles(editing.roles || []);
      setSendEmail(false);
    }
  }, [editing]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setBody('');
    setSelectedBatchIds([]);
    setSelectedRoles([]);
    setPinned(false);
    setSendEmail(false);
    setModalOpen(true);
  };

  const toggleItem = (list, setList, value) => {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      if (editing) {
        await updateMut.mutateAsync({ id: editing.id, title, body, pinned });
        toast({
          tone: 'success',
          title: 'Announcement updated',
          message: 'Changes saved without sending repeat notifications.',
        });
      } else {
        const res = await createMut.mutateAsync({
          title,
          body,
          batchIds: selectedBatchIds,
          roles: selectedRoles,
          pinned,
          sendEmail,
        });
        setLastDelivery(res.delivery);
        toast({
          tone: 'success',
          title: 'Announcement posted',
          message: res.delivery?.emailRequested
            ? `In-app: ${res.delivery.inAppSent} · Email sent: ${res.delivery.emailSent}, skipped: ${res.delivery.emailSkipped}.`
            : `Notified ${res.delivery?.inAppSent ?? 0} recipient(s) in-app.`,
        });
      }
      setModalOpen(false);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Save failed',
        message: err?.message || 'Could not save announcement.',
      });
    }
  };

  const handleTogglePin = async (ann) => {
    try {
      await updateMut.mutateAsync({ id: ann.id, pinned: !ann.pinned });
      toast({
        tone: 'info',
        title: ann.pinned ? 'Unpinned' : 'Pinned',
        message: ann.pinned ? 'Announcement unpinned.' : 'Announcement pinned to the top.',
      });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update pin status.' });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMut.mutateAsync(deleteTarget.id);
      toast({ tone: 'success', message: 'Announcement removed.' });
      setDeleteTarget(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not remove announcement.' });
    }
  };

  const items = data?.items || [];
  const meta = data?.meta || { page: 1, totalPages: 1 };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Announcements"
        description="Important institute and batch notices. Pinned items appear first."
        actions={
          isStaff && (
            <Button leftIcon={Plus} onClick={openCreate}>
              New Announcement
            </Button>
          )
        }
      />

      {highlightId && detailQuery.data?.removed && (
        <Card className="border-accent/40 bg-accent/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-text">
              This announcement has been removed.
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                params.delete('id');
                setParams(params);
              }}
            >
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      {lastDelivery && (
        <Card className="border-primary/30 bg-primary/8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-text">
              Delivery summary: <strong>{lastDelivery.inAppSent}</strong> in-app sent
              {lastDelivery.emailRequested ? (
                <>
                  {' · '}
                  <strong>{lastDelivery.emailSent}</strong> email sent,{' '}
                  <strong>{lastDelivery.emailSkipped}</strong> skipped,{' '}
                  <strong>{lastDelivery.emailFailed}</strong> failed.
                </>
              ) : (
                ' · Email not requested.'
              )}
            </p>
            <Button size="sm" variant="ghost" onClick={() => setLastDelivery(null)}>
              Hide
            </Button>
          </div>
        </Card>
      )}

      <div className="max-w-sm">
        <Input
          placeholder="Search announcements..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState
          title="Could not load announcements"
          message={error?.message || 'Please try again.'}
          onRetry={refetch}
        />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Megaphone}
            title="No announcements yet"
            description="Institute and batch announcements will appear here."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((ann) => (
            <Card
              key={ann.id}
              className={highlightId === ann.id ? 'border-primary ring-1 ring-primary/30' : ''}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {ann.pinned && (
                      <Badge variant="accent">
                        <Pin className="mr-1 inline h-3 w-3" aria-hidden="true" />
                        Pinned
                      </Badge>
                    )}
                    <h3 className="font-heading text-base font-semibold text-text">{ann.title}</h3>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-text/90">{ann.body}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted">
                    <span>
                      By {ann.authorName} · {formatDateIST(ann.createdAt)}
                    </span>
                    {ann.batches?.map((b) => (
                      <Badge key={b.id} variant="neutral">
                        {b.name}
                      </Badge>
                    ))}
                    {ann.roles?.length > 0 && (
                      <Badge variant="neutral">{ann.roles.join(', ')}</Badge>
                    )}
                    {!ann.batchIds?.length && !ann.roles?.length && (
                      <Badge variant="primary">Everyone</Badge>
                    )}
                  </div>
                </div>

                {ann.canEdit && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={Pin}
                      onClick={() => handleTogglePin(ann)}
                    >
                      {ann.pinned ? 'Unpin' : 'Pin'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={Edit2}
                      onClick={() => {
                        setEditing(ann);
                        setModalOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={Trash2}
                      onClick={() => setDeleteTarget(ann)}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Announcement' : 'New Announcement'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            label="Title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Holiday on Friday"
          />
          <Textarea
            label="Message"
            required
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write the notice clearly..."
          />

          {!editing && (
            <>
              <div>
                <p className="mb-1.5 text-sm font-medium text-text">
                  Target batches{' '}
                  <span className="text-xs font-normal text-muted">
                    {user?.role === 'teacher' ? '(required for teachers)' : '(leave empty for all)'}
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {batches.filter((b) => b.status === 'active').map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleItem(selectedBatchIds, setSelectedBatchIds, b.id)}
                      className={`rounded-input border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        selectedBatchIds.includes(b.id)
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border bg-bg text-muted'
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                  {!batches.length && (
                    <span className="text-xs text-muted">No active batches available.</span>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-sm font-medium text-text">
                  Target roles{' '}
                  <span className="text-xs font-normal text-muted">
                    (combined with batches = intersection)
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {ROLES.filter((r) => user?.role === 'admin' || r.value !== 'admin').map((r) => (
                    <button
                      key={r.value}
                      type="button"
                      onClick={() => toggleItem(selectedRoles, setSelectedRoles, r.value)}
                      className={`rounded-input border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        selectedRoles.includes(r.value)
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border bg-bg text-muted'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                />
                <span>Also send email (off by default; respects recipient preferences & daily cap)</span>
              </label>
            </>
          )}

          <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
            />
            <span>Pin to top</span>
          </label>

          {editing && (
            <p className="text-xs text-muted">
              Editing an announcement never sends repeat notifications.
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMut.isPending || updateMut.isPending}>
              {editing ? 'Save Changes' : 'Post Announcement'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Remove announcement?"
      >
        <p className="text-sm text-muted">
          This hides <strong>{deleteTarget?.title}</strong> from everyone. Old notification links
          will show a friendly &ldquo;removed&rdquo; message.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" loading={deleteMut.isPending} onClick={handleDelete}>
            Remove
          </Button>
        </div>
      </Modal>
    </div>
  );
}
