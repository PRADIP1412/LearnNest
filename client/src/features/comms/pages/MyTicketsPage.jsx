import { useState } from 'react';
import { LifeBuoy, Plus, Send } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import {
  useReplyTicketMutation,
  useSubmitTicketMutation,
  useTicketsQuery,
} from '../api/useComms.js';

const STATUS_BADGE = {
  open: 'accent',
  in_progress: 'primary',
  resolved: 'success',
  rejected: 'danger',
};

export default function MyTicketsPage() {
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch } = useTicketsQuery({ page: 1, limit: 30 });
  const createMut = useSubmitTicketMutation();
  const replyMut = useReplyTicketMutation();

  const [modalOpen, setModalOpen] = useState(false);
  const [kind, setKind] = useState('feedback');
  const [subject, setSubject] = useState('');
  const [aboutCategory, setAboutCategory] = useState('other');
  const [message, setMessage] = useState('');
  const [replyText, setReplyText] = useState({});

  const items = data?.items || [];

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await createMut.mutateAsync({ kind, subject, aboutCategory, message });
      toast({
        tone: 'success',
        title: 'Submitted',
        message: `Reference: ${res.ticket?.refNo || ''}. Only you and administrators can view this.`,
      });
      setModalOpen(false);
      setSubject('');
      setMessage('');
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not submit ticket.' });
    }
  };

  const handleReply = async (id) => {
    const text = String(replyText[id] || '').trim();
    if (!text) return;
    try {
      await replyMut.mutateAsync({ id, text });
      setReplyText((prev) => ({ ...prev, [id]: '' }));
      toast({ tone: 'success', message: 'Reply sent.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not send reply.' });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Complaints & Feedback"
        description="Submit private feedback or complaints. Only you and administrators can view your submissions."
        actions={
          <Button leftIcon={Plus} onClick={() => setModalOpen(true)}>
            New Submission
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState
          title="Could not load your submissions"
          message={error?.message || 'Please try again.'}
          onRetry={refetch}
        />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={LifeBuoy}
            title="No submissions yet"
            description="Share feedback or report an issue privately to the administration."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((t) => (
            <Card key={t.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-muted">{t.refNo}</span>
                  <Badge variant="neutral">{t.kind}</Badge>
                  <Badge variant={STATUS_BADGE[t.status] || 'neutral'}>
                    {t.status.replace('_', ' ')}
                  </Badge>
                </div>
                <span className="text-xs text-muted">
                  {new Date(t.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </span>
              </div>
              <h3 className="font-heading text-base font-semibold text-text">{t.subject || t.kind}</h3>
              <p className="whitespace-pre-wrap text-sm text-text/90">{t.message}</p>
              {t.decisionReason && (
                <p className="rounded-input bg-bg px-3 py-2 text-xs text-muted">
                  Decision note: {t.decisionReason}
                </p>
              )}

              {t.replies?.length > 0 && (
                <div className="space-y-2 border-t border-border pt-3">
                  {t.replies.map((r) => (
                    <div key={r.id} className="rounded-input bg-bg px-3 py-2 text-sm">
                      <p className="text-xs font-semibold text-muted">
                        {r.authorName} ({r.authorRole})
                      </p>
                      <p className="mt-0.5 text-text">{r.text}</p>
                    </div>
                  ))}
                </div>
              )}

              {t.status !== 'resolved' && t.status !== 'rejected' && (
                <div className="flex gap-2 pt-1">
                  <Input
                    placeholder="Write a follow-up..."
                    value={replyText[t.id] || ''}
                    onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  />
                  <Button
                    size="sm"
                    leftIcon={Send}
                    loading={replyMut.isPending}
                    onClick={() => handleReply(t.id)}
                  >
                    Send
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Submit Complaint or Feedback">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Type"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              options={[
                { value: 'feedback', label: 'Feedback' },
                { value: 'complaint', label: 'Complaint (Private)' },
              ]}
            />
            <Select
              label="Category"
              value={aboutCategory}
              onChange={(e) => setAboutCategory(e.target.value)}
              options={[
                { value: 'teaching', label: 'Teaching / Classes' },
                { value: 'fees', label: 'Fees' },
                { value: 'schedule', label: 'Schedule' },
                { value: 'facilities', label: 'Facilities' },
                { value: 'technical', label: 'Technical' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </div>
          <Input label="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} />
          <Textarea label="Details" required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMut.isPending}>
              Submit
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
