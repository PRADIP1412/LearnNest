import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus } from 'lucide-react';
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
import { useBatchesQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';
import { useAssignmentsQuery, useCreateAssignments } from '../api/useStudy.js';
import { StudyFileUploader } from '../components/StudyFileUploader.jsx';

const STATUS_BADGE = {
  graded: { variant: 'success', label: 'Graded' },
  submitted: { variant: 'primary', label: 'Submitted' },
  late: { variant: 'accent', label: 'Late' },
  missing: { variant: 'danger', label: 'Missing' },
  optional: { variant: 'neutral', label: 'Optional' },
  returned: { variant: 'accent', label: 'Returned' },
};

function fmtDue(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function AssignmentsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  const isParent = user?.role === 'parent';

  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [showAdd, setShowAdd] = useState(false);

  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [batchIds, setBatchIds] = useState([]);
  const [dueAt, setDueAt] = useState('');
  const [maxMarks, setMaxMarks] = useState('20');
  const [files, setFiles] = useState([]);
  const [formErr, setFormErr] = useState('');

  const subjectsQuery = useSubjectsQuery({ limit: 100 }, { enabled: isStaff });
  const batchesQuery = useBatchesQuery({ status: 'active', limit: 100 }, { enabled: isStaff });
  const query = useAssignmentsQuery({ status: isStaff ? statusFilter : undefined, page, limit: 20 });
  const createMut = useCreateAssignments();

  const subjects = subjectsQuery.data?.subjects || [];
  const batches = batchesQuery.data?.batches || [];
  const items = query.data?.items || [];
  const meta = query.data?.meta;

  const toggleBatch = (id) => {
    setBatchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormErr('');
    if (!title.trim() || !subjectId || batchIds.length === 0 || !dueAt) {
      setFormErr('Fill title, subject, deadline, and select at least one batch.');
      return;
    }
    try {
      await createMut.mutateAsync({
        title: title.trim(),
        instructions: instructions.trim(),
        subjectId,
        batchIds,
        dueAt: new Date(dueAt).toISOString(),
        maxMarks: Number(maxMarks),
        files: files.map((f) => ({ publicId: f.publicId, name: f.name })),
      });
      setShowAdd(false);
      setTitle('');
      setInstructions('');
      setSubjectId('');
      setBatchIds([]);
      setDueAt('');
      setMaxMarks('20');
      setFiles([]);
      toast({ tone: 'success', title: 'Assignments created', message: 'One assignment created per selected batch.' });
    } catch (err) {
      setFormErr(err?.message || 'Could not create assignment.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assignments"
        description={
          isStaff
            ? 'Create assignments across batches, review submissions, and grade with feedback.'
            : isParent
              ? "View your child's assignment status, marks, and teacher feedback."
              : 'Submit your work before the deadline and check marks and feedback.'
        }
        actions={
          isStaff && (
            <Button onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> New Assignment
            </Button>
          )
        }
      />

      {isStaff && (
        <div className="flex flex-wrap gap-2">
          {[
            { val: '', label: 'All' },
            { val: 'active', label: 'Active' },
            { val: 'archived', label: 'Archived' },
          ].map((t) => (
            <Button
              key={t.label}
              size="sm"
              variant={statusFilter === t.val ? 'primary' : 'outline'}
              onClick={() => {
                setStatusFilter(t.val);
                setPage(1);
              }}
            >
              {t.label}
            </Button>
          ))}
        </div>
      )}

      {query.isPending ? (
        <Skeleton lines={5} />
      ) : query.isError ? (
        <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No assignments found"
          description={isStaff ? 'Create an assignment to get started.' : 'Assignments will appear here once assigned.'}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((a) => {
            const sb = a.studentStatus ? STATUS_BADGE[a.studentStatus] : null;
            return (
              <Card key={a.id} className="flex flex-col justify-between gap-3 p-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <Badge variant="neutral">{a.subjectName}</Badge>
                    {sb ? (
                      <Badge variant={sb.variant}>{sb.label}</Badge>
                    ) : a.status === 'archived' ? (
                      <Badge variant="neutral">Archived</Badge>
                    ) : (
                      <Badge variant="primary">Active</Badge>
                    )}
                  </div>
                  <h2 className="font-heading text-base font-semibold text-text">{a.title}</h2>
                  <p className="text-xs text-muted">
                    {a.batchName} · Max {a.maxMarks} marks
                  </p>
                  <p className="text-xs text-muted">Due: {fmtDue(a.dueAt)}</p>
                  {isStaff && (
                    <p className="text-xs text-text">
                      Submissions: <strong>{a.submissionsCount || 0}</strong> · Graded: <strong>{a.gradedCount || 0}</strong> · Late: <strong>{a.lateCount || 0}</strong>
                    </p>
                  )}
                  {!isStaff && a.submission?.gradedAt && (
                    <p className="text-sm font-semibold text-success">
                      Score: {a.submission.marks}/{a.maxMarks}
                    </p>
                  )}
                </div>

                <Link
                  to={`/assignments/${a.id}`}
                  className="inline-flex h-10 items-center justify-center rounded-input bg-primary px-4 text-sm font-semibold text-on-primary hover:opacity-90"
                >
                  {isStaff ? 'Open & Grade' : isParent ? 'View Status' : 'Open Assignment'}
                </Link>
              </Card>
            );
          })}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Create Assignment" size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <p className="text-xs text-muted">
            Creates one separate assignment per selected batch (all or nothing).
          </p>
          <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea label="Instructions" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-text">Subject</span>
              <select
                required
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              >
                <option value="">Choose...</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Deadline"
              type="datetime-local"
              required
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
            />
            <Input
              label="Max Marks"
              type="number"
              step="0.01"
              min="0.01"
              required
              value={maxMarks}
              onChange={(e) => setMaxMarks(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-text">Batches</span>
            <div className="flex flex-wrap gap-2">
              {batches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => toggleBatch(b.id)}
                  className={`rounded-input border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    batchIds.includes(b.id)
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border bg-surface text-muted'
                  }`}
                >
                  {b.name}
                </button>
              ))}
            </div>
          </div>
          <StudyFileUploader purpose="study_file" value={files} onChange={setFiles} />
          {formErr && <p className="text-sm text-danger">{formErr}</p>}
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMut.isPending}>
              Create Assignment
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
