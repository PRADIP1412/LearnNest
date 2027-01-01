import { useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Download, IdCard, RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Modal,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import {
  downloadIdCardPdf,
  useAdminStudentIdCardQuery,
  useIssueIdCardMutation,
  useReissueIdCardMutation,
  useRevokeIdCardMutation,
} from '../api/useIdCard.js';

export function AdminStudentIdCardPanel({ studentId }) {
  const { toast } = useToast();
  const query = useAdminStudentIdCardQuery(studentId);
  const issueMut = useIssueIdCardMutation();
  const reissueMut = useReissueIdCardMutation();
  const revokeMut = useRevokeIdCardMutation();

  const [downloading, setDownloading] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (query.isPending) return <Skeleton className="h-32 rounded-card" />;
  if (query.isError) return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;

  const { student, activeCard, history } = query.data;

  const handleIssue = async () => {
    try {
      await issueMut.mutateAsync(studentId);
      toast({ title: 'ID card issued', tone: 'success' });
    } catch (err) {
      toast({ title: 'Failed to issue', message: err?.message, tone: 'error' });
    }
  };

  const handleReissue = async () => {
    try {
      await reissueMut.mutateAsync({ studentId, reason: reason.trim() || 'Reissued by admin' });
      toast({ title: 'ID card reissued', tone: 'success' });
      setReissueOpen(false);
      setReason('');
    } catch (err) {
      toast({ title: 'Failed to reissue', message: err?.message, tone: 'error' });
    }
  };

  const handleRevoke = async () => {
    if (!activeCard) return;
    try {
      await revokeMut.mutateAsync({
        cardId: activeCard.id,
        reason: reason.trim() || 'Revoked by admin',
        studentId,
      });
      toast({ title: 'ID card revoked', tone: 'success' });
      setRevokeOpen(false);
      setReason('');
    } catch (err) {
      toast({ title: 'Failed to revoke', message: err?.message, tone: 'error' });
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadIdCardPdf(
        `/id-cards/students/${studentId}/pdf`,
        `id-card-${(student.admissionNo || 'student').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      );
    } catch (err) {
      toast({ title: 'Download failed', message: err?.message, tone: 'error' });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card
      title="Student ID Card"
      description="QR verification token contains no personal data."
      actions={
        activeCard ? (
          activeCard.expired ? (
            <Badge variant="accent" icon={AlertTriangle}>Expired</Badge>
          ) : (
            <Badge variant="success" icon={CheckCircle2}>Active ({activeCard.academicYear})</Badge>
          )
        ) : (
          <Badge variant="neutral" icon={IdCard}>No active card</Badge>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {!activeCard ? (
            <Button size="sm" onClick={handleIssue} loading={issueMut.isPending} icon={IdCard}>
              Issue ID Card
            </Button>
          ) : (
            <>
              <Button size="sm" onClick={handleDownload} loading={downloading} icon={Download}>
                Download PDF
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => { setReason(''); setReissueOpen(true); }}
                icon={RefreshCw}
              >
                Reissue
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => { setReason(''); setRevokeOpen(true); }}
                icon={Ban}
              >
                Revoke
              </Button>
            </>
          )}
        </div>

        {(history || []).length > 0 && (
          <ul className="divide-y divide-border text-xs">
            {history.slice(0, 5).map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-text">
                  {h.academicYear || '—'} · Issued{' '}
                  {new Date(h.issuedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                </span>
                <Badge variant={h.status === 'active' ? 'success' : 'danger'}>
                  {h.status === 'active' ? 'Active' : 'Revoked'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal
        open={reissueOpen}
        onClose={() => setReissueOpen(false)}
        title="Reissue ID Card?"
        description="The previous QR code will stop working immediately."
        footer={
          <>
            <Button variant="secondary" onClick={() => setReissueOpen(false)}>Cancel</Button>
            <Button onClick={handleReissue} loading={reissueMut.isPending}>Confirm Reissue</Button>
          </>
        }
      >
        <Textarea
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
        />
      </Modal>

      <Modal
        open={revokeOpen}
        onClose={() => setRevokeOpen(false)}
        title="Revoke ID Card?"
        description="Once revoked, only an admin can issue a new card for this student."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevokeOpen(false)}>Cancel</Button>
            <Button variant="danger" onClick={handleRevoke} loading={revokeMut.isPending}>
              Confirm Revoke
            </Button>
          </>
        }
      >
        <Textarea
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
        />
      </Modal>
    </Card>
  );
}
