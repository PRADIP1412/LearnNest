import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, History, MessageSquarePlus } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useUserQuery } from '../../users/api/useUsers.js';
import { useAddRemarkMutation } from '../api/useAcademics.js';

export default function TeacherStudentDetailPage() {
  const { id } = useParams();
  const { toast } = useToast();
  const query = useUserQuery(id);
  const addRemark = useAddRemarkMutation(id);

  const [text, setText] = useState('');
  const [visibleToParent, setVisibleToParent] = useState(false);

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return <ErrorState message={query.error?.message || 'Student not accessible.'} onRetry={() => query.refetch()} />;
  }

  const student = query.data;
  const remarks = student.studentProfile?.remarks || [];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await addRemark.mutateAsync({ text: text.trim(), visibleToParent });
      setText('');
      setVisibleToParent(false);
      toast({ tone: 'success', title: 'Remark added' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not save remark', message: err?.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={student.name}
        description={`Student ID: ${student.studentProfile?.admissionNo || student.username}`}
        badge={<Badge variant={student.status === 'active' ? 'success' : 'danger'}>{student.status}</Badge>}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/teacher/students/${id}/history`}
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 whitespace-nowrap"
            >
              <History className="h-4 w-4" aria-hidden="true" />
              <span>Academic History</span>
            </Link>
            <Link
              to="/teacher/batches"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </Link>
          </div>
        }
      />

      <Card title="Add Teacher Remark" description="Private remarks are never shown to students.">
        <form onSubmit={handleSubmit} className="space-y-3">
          <Textarea
            label="Remark"
            required
            rows={3}
            placeholder="Write an observation about progress, focus, or behavior..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <label className="flex items-center gap-2.5 text-sm text-text cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={visibleToParent}
              onChange={(e) => setVisibleToParent(e.target.checked)}
            />
            <span>Visible to parent</span>
          </label>
          <div className="flex justify-end">
            <Button type="submit" leftIcon={MessageSquarePlus} loading={addRemark.isPending}>
              Add Remark
            </Button>
          </div>
        </form>
      </Card>

      <Card title="Remarks History">
        {remarks.length === 0 ? (
          <EmptyState title="No remarks yet" description="Add the first remark for this student above." />
        ) : (
          <ul className="space-y-3">
            {remarks.map((r, idx) => (
              <li key={idx} className="rounded-input border border-border bg-bg p-3.5 space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-text">
                    {r.teacherName || 'Teacher'}
                  </span>
                  <Badge
                    variant={r.visibleToParent ? 'success' : 'neutral'}
                    icon={r.visibleToParent ? Eye : EyeOff}
                  >
                    {r.visibleToParent ? 'Parent visible' : 'Internal only'}
                  </Badge>
                </div>
                <p className="text-text">{r.text}</p>
                <p className="text-xs text-muted">
                  {new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
