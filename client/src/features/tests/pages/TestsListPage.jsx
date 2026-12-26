import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3, Clock, Lock, Plus, Send } from 'lucide-react';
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
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';
import {
  useCreateTest,
  usePublishTest,
  useQuestions,
  useTests,
  useUpdateTest,
} from '../api/useTests.js';

const STUDENT_STATUS = {
  available: { label: 'Available', variant: 'primary' },
  in_progress: { label: 'In progress', variant: 'accent' },
  completed: { label: 'Completed', variant: 'success' },
  upcoming: { label: 'Upcoming', variant: 'neutral' },
  optional: { label: 'Optional', variant: 'neutral' },
  missed: { label: 'Missed', variant: 'danger' },
};

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function TestsListPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  const [page, setPage] = useState(1);

  const testsQ = useTests({ page, limit: 20 });
  const subjectsQ = useSubjectsQuery({ limit: 100 }, { enabled: isStaff });
  const batchesQ = useBatchesQuery({ limit: 100, status: 'active' }, { enabled: isStaff });

  const subjects = subjectsQ.data?.subjects || [];
  const batches = batchesQ.data?.batches || [];

  const createMut = useCreateTest();
  const updateMut = useUpdateTest();
  const publishMut = usePublishTest();

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [batchIds, setBatchIds] = useState([]);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [durationMin, setDurationMin] = useState(30);
  const [negativeMarks, setNegativeMarks] = useState(0);
  const [shuffle, setShuffle] = useState(true);
  const [picked, setPicked] = useState({}); // { questionId: marks }

  // Extend closesAt modal
  const [extendTarget, setExtendTarget] = useState(null);
  const [newClose, setNewClose] = useState('');

  const bankQ = useQuestions(
    { subjectId: subjectId || undefined, status: 'active', limit: 100 },
    { enabled: Boolean(isStaff && createOpen && subjectId) }
  );
  const availQuestions = isStaff && createOpen && subjectId ? bankQ.data?.items || [] : [];

  const openCreate = () => {
    const now = new Date();
    const openD = new Date(now.getTime() + 10 * 60_000);
    const closeD = new Date(now.getTime() + 2 * 3600_000);
    setTitle('');
    setSubjectId(subjects[0]?.id || subjects[0]?._id || '');
    setBatchIds([]);
    setOpensAt(toLocalInput(openD.toISOString()));
    setClosesAt(toLocalInput(closeD.toISOString()));
    setDurationMin(30);
    setNegativeMarks(0);
    setShuffle(true);
    setPicked({});
    setCreateOpen(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    const items = Object.entries(picked).map(([questionId, marks]) => ({
      questionId,
      marks: Number(marks) || 1,
    }));
    try {
      await createMut.mutateAsync({
        title,
        subjectId,
        batchIds,
        opensAt: new Date(opensAt).toISOString(),
        closesAt: new Date(closesAt).toISOString(),
        durationMin: Number(durationMin),
        negativeMarks: Number(negativeMarks || 0),
        shuffle,
        items,
      });
      toast({ tone: 'success', message: 'Test created as draft.' });
      setCreateOpen(false);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not create test.' });
    }
  };

  const handlePublish = async (id) => {
    try {
      await publishMut.mutateAsync(id);
      toast({ tone: 'success', message: 'Test published.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not publish test.' });
    }
  };

  const handleUnpublish = async (id) => {
    try {
      await updateMut.mutateAsync({ id, body: { published: false } });
      toast({ tone: 'success', message: 'Test moved back to draft.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not unpublish test.' });
    }
  };

  const handleExtend = async () => {
    if (!extendTarget || !newClose) return;
    try {
      await updateMut.mutateAsync({
        id: extendTarget.id,
        body: { closesAt: new Date(newClose).toISOString() },
      });
      toast({ tone: 'success', message: 'Closing time extended.' });
      setExtendTarget(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not extend closing time.' });
    }
  };

  const items = testsQ.data?.items || [];
  const meta = testsQ.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tests"
        description={
          isStaff
            ? 'Create, publish, monitor, and regrade online tests.'
            : user?.role === 'parent'
              ? "View your child's test status and scores."
              : 'Take scheduled tests and review solutions after closing.'
        }
        actions={
          isStaff ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" /> New Test
            </Button>
          ) : null
        }
      />

      {testsQ.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : testsQ.isError ? (
        <ErrorState message="Could not load tests." onRetry={testsQ.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No tests yet"
          description={
            isStaff ? 'Create your first test using questions from the Question Bank.' : 'Scheduled tests will appear here.'
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((t) => {
            if (isStaff) {
              return (
                <Card key={t.id} className="flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="neutral">{t.subjectName || 'Subject'}</Badge>
                      <Badge variant={t.published ? 'success' : 'accent'}>
                        {t.published ? 'Published' : 'Draft'}
                      </Badge>
                      {t.isLocked && (
                        <Badge variant="neutral">
                          <Lock className="mr-1 h-3 w-3" /> Locked
                        </Badge>
                      )}
                      {t.isClosed && <Badge variant="danger">Closed</Badge>}
                    </div>
                    <h3 className="font-heading text-lg font-semibold text-text">{t.title}</h3>
                    <p className="text-sm text-muted">
                      {(t.batchNames || []).join(', ')} · {t.questionCount} questions ·{' '}
                      {t.effectiveMaxMarks === 0 && t.originalMaxMarks != null
                        ? 'Not scored'
                        : `${t.effectiveMaxMarks} marks`}
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <Clock className="h-3.5 w-3.5" />
                      {t.durationMin} min · Opens {new Date(t.opensAt).toLocaleString()} · Closes{' '}
                      {new Date(t.closesAt).toLocaleString()}
                    </p>
                    <p className="text-xs text-muted">
                      Attempts: {t.attemptCount} · Negative: {t.negativeMarks || 0}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!t.published && (
                      <Button size="sm" onClick={() => handlePublish(t.id)}>
                        <Send className="h-4 w-4" /> Publish
                      </Button>
                    )}
                    {t.published && !t.isLocked && (
                      <Button variant="secondary" size="sm" onClick={() => handleUnpublish(t.id)}>
                        Unpublish
                      </Button>
                    )}
                    {!t.isClosed && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setExtendTarget(t);
                          setNewClose(toLocalInput(t.closesAt));
                        }}
                      >
                        Extend Close
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => navigate(`/tests/${t.id}/results`)}
                    >
                      <BarChart3 className="h-4 w-4" /> Results
                    </Button>
                  </div>
                </Card>
              );
            }

            // Student or Parent card
            const st = STUDENT_STATUS[t.displayStatus] || { label: t.displayStatus, variant: 'neutral' };
            return (
              <Card key={`${t.id}-${t.studentId || 'me'}`} className="flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="neutral">{t.subjectName || 'Subject'}</Badge>
                    <Badge variant={st.variant}>{st.label}</Badge>
                    {t.isOptional && t.displayStatus !== 'optional' && (
                      <Badge variant="neutral">Optional</Badge>
                    )}
                  </div>
                  <h3 className="font-heading text-lg font-semibold text-text">{t.title}</h3>
                  {user?.role === 'parent' && t.studentName && (
                    <p className="text-xs font-medium text-primary">
                      {t.studentName} {t.admissionNo ? `(${t.admissionNo})` : ''}
                    </p>
                  )}
                  <p className="text-sm text-muted">
                    {t.batchName} · {t.questionCount} questions · {t.durationMin} min
                  </p>
                  <p className="text-xs text-muted">
                    Window: {new Date(t.opensAt).toLocaleString()} –{' '}
                    {new Date(t.closesAt).toLocaleString()}
                  </p>
                  {t.attempt && t.attempt.status !== 'in_progress' && (
                    <p className="text-sm font-semibold text-text">
                      Score:{' '}
                      {t.attempt.notScored
                        ? 'Not scored'
                        : `${t.attempt.score} / ${t.effectiveMaxMarks}`}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {user?.role === 'student' && t.canStart && (
                    <Button size="sm" onClick={() => navigate(`/tests/${t.id}/take`)}>
                      Start Test
                    </Button>
                  )}
                  {user?.role === 'student' && t.canResume && (
                    <Button size="sm" onClick={() => navigate(`/tests/${t.id}/take`)}>
                      Resume Test
                    </Button>
                  )}
                  {t.canReview && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => navigate(`/tests/${t.id}/review`)}
                    >
                      Review Answers
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {/* Create Draft Test Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Test (Draft)"
        size="lg"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Test Title *"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Unit 1 Assessment"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Subject *</label>
              <select
                required
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setPicked({});
                }}
              >
                <option value="">Select subject</option>
                {subjects.map((s) => (
                  <option key={s.id || s._id} value={s.id || s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Duration (minutes) *"
              type="number"
              min={1}
              max={600}
              required
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Opens At *"
              type="datetime-local"
              required
              value={opensAt}
              onChange={(e) => setOpensAt(e.target.value)}
            />
            <Input
              label="Closes At *"
              type="datetime-local"
              required
              value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Negative Marks (per wrong answer)"
              type="number"
              step="0.01"
              min={0}
              value={negativeMarks}
              onChange={(e) => setNegativeMarks(e.target.value)}
            />
            <label className="flex items-center gap-2 pt-6 text-sm text-text">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={(e) => setShuffle(e.target.checked)}
              />
              <span>Shuffle questions & options per student</span>
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Batches *</label>
            <div className="flex flex-wrap gap-2">
              {batches.map((b) => {
                const bid = b.id || b._id;
                const checked = batchIds.includes(bid);
                return (
                  <label
                    key={bid}
                    className={`flex cursor-pointer items-center gap-2 rounded-input border px-3 py-1.5 text-sm ${
                      checked ? 'border-primary bg-primary/10 text-text' : 'border-border bg-bg text-muted'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setBatchIds((prev) =>
                          prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid]
                        )
                      }
                    />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted">
              Select Questions ({Object.keys(picked).length} selected)
            </label>
            <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-input border border-border bg-bg p-2">
              {availQuestions.length === 0 ? (
                <p className="p-2 text-xs text-muted">
                  No active questions for this subject yet. Add questions in the Question Bank first.
                </p>
              ) : (
                availQuestions.map((q) => {
                  const sel = q.id in picked;
                  return (
                    <div
                      key={q.id}
                      className="flex items-center justify-between gap-2 rounded border border-border bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={sel}
                          onChange={() =>
                            setPicked((prev) => {
                              const next = { ...prev };
                              if (q.id in next) delete next[q.id];
                              else next[q.id] = 1;
                              return next;
                            })
                          }
                        />
                        <span className="truncate text-text">{q.text}</span>
                      </label>
                      {sel && (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          className="h-7 w-16 rounded border border-border bg-bg px-1.5 text-xs text-text"
                          value={picked[q.id]}
                          onChange={(e) =>
                            setPicked((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createMut.isPending || batchIds.length === 0}>
              {createMut.isPending ? 'Creating…' : 'Create Draft'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Extend Close Modal */}
      <Modal
        open={Boolean(extendTarget)}
        onClose={() => setExtendTarget(null)}
        title="Extend Closing Time"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            You can extend the closing time only before the test closes. Active attempts capped by
            the previous close time will update automatically.
          </p>
          <Input
            label="New Closing Time"
            type="datetime-local"
            value={newClose}
            onChange={(e) => setNewClose(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExtendTarget(null)}>
              Cancel
            </Button>
            <Button disabled={updateMut.isPending} onClick={handleExtend}>
              Save
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
