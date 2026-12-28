import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useAcademicHistoryQuery, useDashboardQuery } from '../api/useDashboard.js';
import { AcademicHistoryPanel } from '../components/AcademicHistoryPanel.jsx';

export default function AcademicHistoryPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();

  const isParent = user?.role === 'parent';
  const isStudent = user?.role === 'student';

  // Parents resolve strictly from dashboard's studentProfile.parentIds list!
  const parentDashQuery = useDashboardQuery({ enabled: isParent });
  const children = parentDashQuery.data?.children || [];
  const urlChildId = searchParams.get('childId') || '';
  const [localChildId, setLocalChildId] = useState(urlChildId);

  const effectiveTargetId = isStudent
    ? 'me'
    : isParent
      ? localChildId || children[0]?.id || ''
      : id || '';

  const historyQuery = useAcademicHistoryQuery(effectiveTargetId, {
    enabled: Boolean(effectiveTargetId),
  });

  if (isParent && parentDashQuery.isPending) {
    return <Skeleton className="h-48 rounded-card" />;
  }

  if (isParent && children.length === 0) {
    return (
      <Card>
        <EmptyState
          title="No linked students"
          description="Once a student account is linked to your profile, their academic history across years will appear here."
        />
      </Card>
    );
  }

  if (historyQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 rounded-card" />
        <Skeleton className="h-56 rounded-card" />
      </div>
    );
  }

  if (historyQuery.isError) {
    return (
      <ErrorState
        title="Academic history unavailable"
        message={historyQuery.error?.message || 'Unable to load academic history.'}
        onRetry={() => historyQuery.refetch()}
      />
    );
  }

  const data = historyQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Academic History — ${data?.student?.name || 'Student'}`}
        description={
          data?.student?.admissionNo
            ? `Admission No: ${data.student.admissionNo}`
            : 'Batches, attendance, and closed tests or exams across academic years.'
        }
        badge={
          data?.student?.status && data.student.status !== 'active' ? (
            <Badge variant="neutral">{data.student.status}</Badge>
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isParent && children.length > 1 && (
              <Select
                aria-label="Select child"
                value={effectiveTargetId}
                onChange={(e) => {
                  const next = e.target.value;
                  setLocalChildId(next);
                  setSearchParams({ childId: next });
                }}
                options={children.map((c) => ({ value: c.id, label: c.name }))}
              />
            )}
            <Button variant="secondary" size="sm" leftIcon={ArrowLeft} onClick={() => navigate(-1)}>
              Back
            </Button>
          </div>
        }
      />
      <AcademicHistoryPanel data={data} />
    </div>
  );
}
