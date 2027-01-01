import { useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import {
  Badge,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useVerifyIdCardQuery } from '../api/useIdCard.js';

export default function VerifyIdCardPage() {
  const { token } = useParams();
  const { user } = useAuth();
  const isStaff = user?.role === 'admin' || user?.role === 'teacher';

  const query = useVerifyIdCardQuery(isStaff ? token : '');

  if (!isStaff) {
    return (
      <Card title="Staff Only">
        <div className="flex items-start gap-2.5 text-sm text-danger">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>ID card verification is restricted to admin and teacher accounts.</p>
        </div>
      </Card>
    );
  }

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const res = query.data;
  const c = res.card;

  const badge = res.valid ? (
    <Badge variant="success" icon={CheckCircle2}>Valid</Badge>
  ) : res.status === 'expired' ? (
    <Badge variant="accent" icon={AlertTriangle}>Expired</Badge>
  ) : (
    <Badge variant="danger" icon={XCircle}>Not Valid</Badge>
  );

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <PageHeader
        title="ID Card Verification"
        description="Live check against enrollment, account status, and academic year."
        badge={badge}
      />

      <Card
        title={res.valid ? 'Valid Student ID Card' : res.status === 'expired' ? 'Expired ID Card' : 'Not Valid'}
        description={res.message}
      >
        {c && (
          <div className="space-y-4">
            {c.photoUrl && (
              <img
                src={c.photoUrl}
                alt={c.studentName}
                className="h-20 w-20 rounded-card border border-border object-cover"
              />
            )}
            <dl className="grid gap-3 sm:grid-cols-2 text-sm">
              <div>
                <dt className="text-xs text-muted">Student Name</dt>
                <dd className="font-semibold text-text">{c.studentName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Admission Number</dt>
                <dd className="font-semibold text-text">{c.admissionNo || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Course</dt>
                <dd className="font-medium text-text">{c.courseLabel || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Batch</dt>
                <dd className="font-medium text-text">{c.batchName || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Card Academic Year</dt>
                <dd className="font-medium text-text">{c.cardAcademicYear || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Current Academic Year</dt>
                <dd className="font-medium text-text">{c.currentAcademicYear || '—'}</dd>
              </div>
            </dl>
          </div>
        )}
      </Card>
    </div>
  );
}
