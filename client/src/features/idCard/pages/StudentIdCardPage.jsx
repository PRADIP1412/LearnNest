import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, IdCard, ShieldAlert } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { downloadIdCardPdf, useMyIdCardQuery } from '../api/useIdCard.js';

export default function StudentIdCardPage() {
  const { toast } = useToast();
  const query = useMyIdCardQuery();
  const [downloading, setDownloading] = useState(false);

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-56 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const { student, activeCard, wasRevoked, canAutoIssue } = query.data;

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadIdCardPdf(
        '/id-cards/me/pdf',
        `id-card-${(student.admissionNo || 'student').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      );
      query.refetch();
    } catch (err) {
      toast({ title: 'Could not download ID card', message: err?.message, tone: 'error' });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student ID Card"
        description="Download your printable student identity card with a staff verification QR code."
        badge={<Badge variant="primary" icon={IdCard}>QR Verified</Badge>}
      />

      {wasRevoked && (
        <div className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/10 p-4 text-sm text-danger">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>
            Your previous ID card was revoked. Only an admin can issue a replacement card.
          </p>
        </div>
      )}

      {activeCard?.expired && (
        <div className="flex items-start gap-2.5 rounded-input border border-accent/40 bg-accent/10 p-4 text-sm text-text">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
          <p>
            Your ID card is for <strong>{activeCard.academicYear}</strong>, which does not match your
            current academic year (<strong>{student.currentAcademicYear}</strong>). Ask an admin to
            reissue it.
          </p>
        </div>
      )}

      <Card
        title={student.name}
        description={student.courseLabel || 'No active course'}
        actions={
          activeCard ? (
            activeCard.expired ? (
              <Badge variant="accent" icon={AlertTriangle}>Expired</Badge>
            ) : (
              <Badge variant="success" icon={CheckCircle2}>Active</Badge>
            )
          ) : wasRevoked ? (
            <Badge variant="danger" icon={ShieldAlert}>Revoked</Badge>
          ) : (
            <Badge variant="neutral">Not issued yet</Badge>
          )
        }
      >
        <div className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-muted">Admission Number</dt>
              <dd className="font-semibold text-text">{student.admissionNo || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Batch</dt>
              <dd className="font-semibold text-text">{student.batchName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Academic Year</dt>
              <dd className="font-semibold text-text">
                {activeCard?.academicYear || student.currentAcademicYear || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Photo</dt>
              <dd className="font-medium text-text">
                {student.hasPhoto ? 'Included on card' : 'Initials placeholder (add a photo in Profile)'}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-muted">
            The QR code contains only a random verification token — no personal data is stored inside
            it. Scanning opens a staff-only page requiring admin or teacher sign-in.
          </p>

          <Button
            onClick={handleDownload}
            loading={downloading}
            disabled={!activeCard && !canAutoIssue}
            icon={Download}
          >
            Download ID Card PDF
          </Button>
        </div>
      </Card>
    </div>
  );
}
