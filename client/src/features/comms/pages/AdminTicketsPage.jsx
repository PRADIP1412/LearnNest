import { useState } from 'react';
import { Check, LifeBuoy, Send, XCircle, AlertTriangle } from 'lucide-react';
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
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import {
  useApproveAdmissionMutation,
  useRejectAdmissionMutation,
  useReplyTicketMutation,
  useTicketsQuery,
  useUpdateTicketStatusMutation,
} from '../api/useComms.js';

const KIND_TABS = [
  { value: 'admission', label: 'Admissions' },
  { value: 'inquiry', label: 'Inquiries' },
  { value: 'complaint', label: 'Complaints' },
  { value: 'feedback', label: 'Feedback' },
];

const STATUS_BADGE = {
  open: 'accent',
  in_progress: 'primary',
  resolved: 'success',
  rejected: 'danger',
};

export default function AdminTicketsPage() {
  const { toast } = useToast();
  const [kind, setKind] = useState('admission');
  const [status, setStatus] = useState('');
  const [duplicateOnly, setDuplicateOnly] = useState(false);
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, error, refetch } = useTicketsQuery({
    page,
    limit: 20,
    kind,
    status,
    duplicateOnly: kind === 'admission' && duplicateOnly,
  });
  const batchesQuery = useBatchesQuery({ limit: 500 });
  const batches = batchesQuery.data?.batches || [];

  const replyMut = useReplyTicketMutation();
  const statusMut = useUpdateTicketStatusMutation();
  const approveMut = useApproveAdmissionMutation();
  const rejectMut = useRejectAdmissionMutation();

  const [replyText, setReplyText] = useState({});
  const [approveTarget, setApproveTarget] = useState(null);
  const [linkParentId, setLinkParentId] = useState('');
  const [parentUsername, setParentUsername] = useState('');
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [confirmNewParent, setConfirmNewParent] = useState(false);
  const [batchId, setBatchId] = useState('');
  const [approveError, setApproveError] = useState('');
  const [approvedCreds, setApprovedCreds] = useState(null);

  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const items = data?.items || [];
  const meta = data?.meta || { page: 1, totalPages: 1 };

  const openApprove = (t) => {
    setApproveTarget(t);
    setLinkParentId(t.existingParentMatches?.[0]?.id || '');
    setParentUsername('');
    setConfirmDuplicate(false);
    setConfirmNewParent(false);
    setBatchId('');
    setApproveError('');
  };

  const handleApprove = async (e) => {
    e.preventDefault();
    if (!approveTarget) return;
    setApproveError('');
    try {
      const res = await approveMut.mutateAsync({
        id: approveTarget.id,
        linkParentId: linkParentId || undefined,
        parentUsername: linkParentId ? undefined : parentUsername.trim() || undefined,
        confirmDuplicate,
        confirmNewParent,
        batchId: batchId || undefined,
      });
      setApproveTarget(null);
      setApprovedCreds(res);
      toast({ tone: 'success', title: 'Admission approved', message: `Created ${res.student.username}.` });
    } catch (err) {
      setApproveError(err?.message || 'Could not approve admission.');
    }
  };

  const handleReject = async (e) => {
    e.preventDefault();
    if (!rejectTarget) return;
    try {
      await rejectMut.mutateAsync({ id: rejectTarget.id, reason: rejectReason });
      setRejectTarget(null);
      setRejectReason('');
      toast({ tone: 'info', message: 'Admission rejected.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not reject admission.' });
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

  const handleStatusChange = async (id, nextStatus) => {
    try {
      await statusMut.mutateAsync({ id, status: nextStatus });
      toast({ tone: 'success', message: `Marked ${nextStatus.replace('_', ' ')}.` });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update status.' });
    }
  };

  const courseBatches = approveTarget?.admissionData?.courseId
    ? batches.filter(
        (b) => b.status === 'active' && b.courseId === approveTarget.admissionData.courseId
      )
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tickets & Admissions"
        description="Review online admissions, public inquiries, private complaints, and feedback."
      />

      <div className="flex flex-wrap items-center gap-2">
        {KIND_TABS.map((tab) => (
          <Button
            key={tab.value}
            size="sm"
            variant={kind === tab.value ? 'primary' : 'secondary'}
            onClick={() => {
              setKind(tab.value);
              setPage(1);
            }}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-44">
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'open', label: 'Open' },
              { value: 'in_progress', label: 'In progress' },
              { value: 'resolved', label: 'Resolved' },
              { value: 'rejected', label: 'Rejected' },
            ]}
          />
        </div>
        {kind === 'admission' && (
          <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
            <input
              type="checkbox"
              checked={duplicateOnly}
              onChange={(e) => {
                setDuplicateOnly(e.target.checked);
                setPage(1);
              }}
            />
            <span>Duplicate pending only</span>
          </label>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState
          title="Could not load tickets"
          message={error?.message || 'Please try again.'}
          onRetry={refetch}
        />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={LifeBuoy}
            title={`No ${kind} records`}
            description="New submissions will appear here."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((t) => (
            <Card key={t.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-muted">{t.refNo}</span>
                  <Badge variant={STATUS_BADGE[t.status] || 'neutral'}>
                    {t.status.replace('_', ' ')}
                  </Badge>
                  {t.isDuplicatePending && (
                    <Badge variant="danger">
                      <AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                      Duplicate pending ({t.duplicatePending.length})
                    </Badge>
                  )}
                  {t.aboutCategory && <Badge variant="neutral">{t.aboutCategory}</Badge>}
                </div>
                <span className="text-xs text-muted">
                  {new Date(t.createdAt).toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Asia/Kolkata',
                  })}
                </span>
              </div>

              {t.kind === 'admission' && t.admissionData ? (
                <div className="space-y-2 text-sm">
                  <p className="font-heading text-base font-semibold text-text">
                    {t.admissionData.student.name} — {t.admissionData.courseName}
                    {t.admissionData.courseStatus === 'archived' && (
                      <Badge variant="danger" className="ml-2">Course Archived</Badge>
                    )}
                  </p>
                  <p className="text-muted">
                    Student: {t.admissionData.student.dob || 'No DOB'} ·{' '}
                    {t.admissionData.student.email || 'No student email'} ·{' '}
                    {t.admissionData.student.phone || 'No phone'}
                  </p>
                  <p className="text-muted">
                    Parent: <strong className="text-text">{t.admissionData.parent.name}</strong> (
                    {t.admissionData.parent.phone}
                    {t.admissionData.parent.email ? `, ${t.admissionData.parent.email}` : ''})
                  </p>
                  {t.existingStudentMatches?.length > 0 && (
                    <p className="text-xs text-accent">
                      Possible existing student match: {t.existingStudentMatches.map((m) => m.username).join(', ')}
                    </p>
                  )}
                  {t.existingParentMatches?.length > 0 && (
                    <p className="text-xs text-primary">
                      Matching existing parent: {t.existingParentMatches.map((p) => `${p.name} (@${p.username})`).join(', ')}
                    </p>
                  )}
                  {(t.status === 'open' || t.status === 'in_progress') && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      <Button size="sm" leftIcon={Check} onClick={() => openApprove(t)}>
                        Approve & Create Accounts
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        leftIcon={XCircle}
                        onClick={() => {
                          setRejectTarget(t);
                          setRejectReason('');
                        }}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="font-heading text-base font-semibold text-text">
                    {t.subject || t.kind}
                  </p>
                  <p className="text-xs text-muted">
                    From: {t.name}
                    {t.senderRole ? ` (${t.senderRole})` : ''}
                    {t.email ? ` · ${t.email}` : ''}
                    {t.phone ? ` · ${t.phone}` : ''}
                  </p>
                  <p className="whitespace-pre-wrap text-sm text-text/90">{t.message}</p>
                  {t.status !== 'resolved' && t.status !== 'rejected' && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      <Button size="sm" variant="secondary" onClick={() => handleStatusChange(t.id, 'resolved')}>
                        Mark Resolved
                      </Button>
                    </div>
                  )}
                </div>
              )}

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

              {t.kind !== 'admission' && t.status !== 'resolved' && t.status !== 'rejected' && (
                <div className="flex gap-2 pt-1">
                  <Input
                    placeholder="Write a reply..."
                    value={replyText[t.id] || ''}
                    onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  />
                  <Button
                    size="sm"
                    leftIcon={Send}
                    loading={replyMut.isPending}
                    onClick={() => handleReply(t.id)}
                  >
                    Reply
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {/* Approve Admission Modal */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title={`Approve Admission (${approveTarget?.refNo || ''})`}
      >
        <form onSubmit={handleApprove} className="space-y-4">
          {approveError && (
            <p role="alert" className="rounded-input border border-danger/40 bg-danger/8 px-3 py-2 text-sm text-danger">
              {approveError}
            </p>
          )}

          {approveTarget?.existingParentMatches?.length > 0 && (
            <Select
              label="Link Existing Parent"
              value={linkParentId}
              onChange={(e) => setLinkParentId(e.target.value)}
              options={[
                { value: '', label: 'Create a new parent account instead' },
                ...approveTarget.existingParentMatches.map((p) => ({
                  value: p.id,
                  label: `${p.name} (@${p.username}${p.phone ? ` · ${p.phone}` : ''})`,
                })),
              ]}
            />
          )}

          {!linkParentId && (
            <Input
              label="New Parent Username"
              required
              value={parentUsername}
              onChange={(e) => setParentUsername(e.target.value)}
              placeholder="e.g. parent_riya_shah"
            />
          )}

          <Select
            label="Enroll in Batch (optional)"
            value={batchId}
            onChange={(e) => setBatchId(e.target.value)}
            options={[
              { value: '', label: 'Do not enroll yet' },
              ...courseBatches.map((b) => ({
                value: b.id,
                label: `${b.name} (${b.activeCount}/${b.capacity})`,
              })),
            ]}
          />

          {approveTarget?.existingStudentMatches?.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                checked={confirmDuplicate}
                onChange={(e) => setConfirmDuplicate(e.target.checked)}
              />
              <span>Confirm creating despite matching student name & DOB</span>
            </label>
          )}

          {!linkParentId && approveTarget?.existingParentMatches?.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                checked={confirmNewParent}
                onChange={(e) => setConfirmNewParent(e.target.checked)}
              />
              <span>Confirm creating a new parent instead of linking existing</span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={approveMut.isPending}>
              Approve
            </Button>
          </div>
        </form>
      </Modal>

      {/* One-time Temporary Passwords Modal */}
      <Modal
        open={Boolean(approvedCreds)}
        onClose={() => setApprovedCreds(null)}
        title="Accounts Created — Save Credentials"
      >
        <div className="space-y-3 text-sm">
          <p className="text-muted">
            These temporary passwords are shown <strong>only once</strong> and are never logged.
            {approvedCreds?.credentialsSentToParent && (
              <> Since the student has no email, student credentials were emailed to the parent.</>
            )}
          </p>
          <Card className="bg-bg p-3 space-y-1">
            <p className="font-semibold text-text">Student: {approvedCreds?.student?.name}</p>
            <p>Username: <code>{approvedCreds?.student?.username}</code></p>
            <p>Temp password: <code>{approvedCreds?.student?.temporaryPassword}</code></p>
          </Card>
          {approvedCreds?.parent?.isNew && (
            <Card className="bg-bg p-3 space-y-1">
              <p className="font-semibold text-text">Parent: {approvedCreds?.parent?.name}</p>
              <p>Username: <code>{approvedCreds?.parent?.username}</code></p>
              <p>Temp password: <code>{approvedCreds?.parent?.temporaryPassword}</code></p>
            </Card>
          )}
          <div className="flex justify-end">
            <Button onClick={() => setApprovedCreds(null)}>Done</Button>
          </div>
        </div>
      </Modal>

      {/* Reject Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Reject Admission (${rejectTarget?.refNo || ''})`}
      >
        <form onSubmit={handleReject} className="space-y-4">
          <Textarea
            label="Reason for rejection"
            required
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain clearly..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={rejectMut.isPending}>
              Reject
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
