import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Clock,
  Lock,
  Plus,
  Send,
  Settings,
  Sparkles,
} from 'lucide-react';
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
  useCreateDppFromToday,
  useCreateOfflineExam,
  useCreateTest,
  usePublishTest,
  useQuestions,
  useSaveAutoDailyQuizConfig,
  useTests,
  useUpdateTest,
} from '../api/useTests.js';

const KIND_TABS = [
  { key: 'all', label: 'All' },
  { key: 'test', label: 'Tests' },
  { key: 'daily', label: 'Daily Quizzes' },
  { key: 'dpp', label: 'DPPs' },
  { key: 'offline', label: 'Offline Exams' },
];

const KIND_BADGE = {
  test: { label: 'Test', variant: 'neutral' },
  daily: { label: 'Daily Quiz', variant: 'primary' },
  dpp: { label: 'DPP', variant: 'accent' },
  offline: { label: 'Offline Exam', variant: 'neutral' },
};

const STUDENT_STATUS = {
  available: { label: 'Available', variant: 'primary' },
  in_progress: { label: 'In progress', variant: 'accent' },
  completed: { label: 'Completed', variant: 'success' },
  absent: { label: 'Absent', variant: 'danger' },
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

function todayLocalISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function TestsListPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';
  const [kindFilter, setKindFilter] = useState('all');
  const [page, setPage] = useState(1);

  const testsQ = useTests({ page, limit: 20, kind: kindFilter });
  const subjectsQ = useSubjectsQuery({ limit: 500 }, { enabled: isStaff });
  const batchesQ = useBatchesQuery({ limit: 500, status: 'active' }, { enabled: isStaff });

  const subjects = subjectsQ.data?.subjects || [];
  const batches = batchesQ.data?.batches || [];

  const createMut = useCreateTest();
  const updateMut = useUpdateTest();
  const publishMut = usePublishTest();
  const dppMut = useCreateDppFromToday();
  const offlineMut = useCreateOfflineExam();
  const autoQuizMut = useSaveAutoDailyQuizConfig();

  // Create online test modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [batchIds, setBatchIds] = useState([]);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [durationMin, setDurationMin] = useState(30);
  const [negativeMarks, setNegativeMarks] = useState(0);
  const [shuffle, setShuffle] = useState(true);
  const [picked, setPicked] = useState({});

  // Auto daily quiz modal
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoBatchId, setAutoBatchId] = useState('');
  const [autoSubjectId, setAutoSubjectId] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [autoCount, setAutoCount] = useState(5);
  const [autoAvoidDays, setAutoAvoidDays] = useState(7);

  // DPP from today modal
  const [dppOpen, setDppOpen] = useState(false);
  const [dppBatchId, setDppBatchId] = useState('');
  const [dppSubjectId, setDppSubjectId] = useState('');
  const [dppCount, setDppCount] = useState(10);
  const [dppConfirmDup, setDppConfirmDup] = useState(false);

  // Offline exam modal
  const [offOpen, setOffOpen] = useState(false);
  const [offTitle, setOffTitle] = useState('');
  const [offSubjectId, setOffSubjectId] = useState('');
  const [offBatchIds, setOffBatchIds] = useState([]);
  const [offDate, setOffDate] = useState(todayLocalISO());
  const [offMaxMarks, setOffMaxMarks] = useState(50);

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
    setTitle('');
    setSubjectId(subjects[0]?.id || subjects[0]?._id || '');
    setBatchIds([]);
    setOpensAt(toLocalInput(new Date(now.getTime() + 10 * 60_000).toISOString()));
    setClosesAt(toLocalInput(new Date(now.getTime() + 2 * 3600_000).toISOString()));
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

  const handleSaveAutoQuiz = async (e) => {
    e.preventDefault();
    try {
      await autoQuizMut.mutateAsync({
        batchId: autoBatchId,
        body: {
          subjectId: autoSubjectId,
          enabled: autoEnabled,
          questionCount: Number(autoCount),
          avoidRepeatDays: Number(autoAvoidDays),
        },
      });
      toast({
        tone: 'success',
        message: autoEnabled ? 'Auto daily quiz enabled.' : 'Auto daily quiz disabled (existing attempted quizzes kept).',
      });
      setAutoOpen(false);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not save auto quiz settings.' });
    }
  };

  const handleCreateDpp = async (confirmDup = false) => {
    try {
      await dppMut.mutateAsync({
        batchId: dppBatchId,
        subjectId: dppSubjectId,
        questionCount: Number(dppCount),
        confirmDuplicate: confirmDup,
      });
      toast({ tone: 'success', message: 'DPP created from today\'s lecture topics (closes in 3 days).' });
      setDppOpen(false);
      setDppConfirmDup(false);
    } catch (err) {
      if (err?.code === 'DUPLICATE_DPP_TODAY') {
        setDppConfirmDup(true);
      } else {
        toast({ tone: 'error', message: err?.message || 'Could not create DPP.' });
      }
    }
  };

  const handleCreateOffline = async (e) => {
    e.preventDefault();
    try {
      const res = await offlineMut.mutateAsync({
        title: offTitle,
        subjectId: offSubjectId,
        batchIds: offBatchIds,
        date: offDate,
        maxMarks: Number(offMaxMarks),
      });
      toast({ tone: 'success', message: 'Offline exam created as draft.' });
      setOffOpen(false);
      navigate(`/tests/${res.data.test.id}/results`);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not create offline exam.' });
    }
  };

  const handlePublish = async (id) => {
    try {
      await publishMut.mutateAsync(id);
      toast({ tone: 'success', message: 'Published successfully.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not publish.' });
    }
  };

  const handleUnpublish = async (id) => {
    try {
      await updateMut.mutateAsync({ id, body: { published: false } });
      toast({ tone: 'success', message: 'Moved back to draft.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not unpublish.' });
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
        title="Tests & Practice"
        description={
          isStaff
            ? 'Manage tests, daily quizzes, DPPs, and offline exams.'
            : user?.role === 'parent'
              ? "View your child's tests, quizzes, DPPs, and offline exam scores."
              : 'Take tests, daily quizzes, and untimed DPPs.'
        }
        actions={
          isStaff ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAutoBatchId(batches[0]?.id || batches[0]?._id || '');
                  setAutoSubjectId(subjects[0]?.id || subjects[0]?._id || '');
                  setAutoOpen(true);
                }}
              >
                <Settings className="h-4 w-4" /> Auto Quiz
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDppBatchId(batches[0]?.id || batches[0]?._id || '');
                  setDppSubjectId(subjects[0]?.id || subjects[0]?._id || '');
                  setDppConfirmDup(false);
                  setDppOpen(true);
                }}
              >
                <Sparkles className="h-4 w-4" /> DPP Today
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOffTitle('');
                  setOffSubjectId(subjects[0]?.id || subjects[0]?._id || '');
                  setOffBatchIds([]);
                  setOffDate(todayLocalISO());
                  setOffMaxMarks(50);
                  setOffOpen(true);
                }}
              >
                <Plus className="h-4 w-4" /> Offline Exam
              </Button>
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-4 w-4" /> New Test
              </Button>
            </div>
          ) : null
        }
      />

      {/* Kind filter tabs */}
      <div className="flex flex-wrap gap-2">
        {KIND_TABS.map((tab) => (
          <Button
            key={tab.key}
            size="sm"
            variant={kindFilter === tab.key ? 'primary' : 'secondary'}
            onClick={() => {
              setKindFilter(tab.key);
              setPage(1);
            }}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      {testsQ.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-card" />
          <Skeleton className="h-28 rounded-card" />
        </div>
      ) : testsQ.isError ? (
        <ErrorState message="Could not load tests." onRetry={testsQ.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Nothing here yet"
          description={isStaff ? 'Create a test, daily quiz, DPP, or offline exam above.' : 'New tests and quizzes will appear here.'}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((t) => {
            const kb = KIND_BADGE[t.kind] || KIND_BADGE.test;
            if (isStaff) {
              return (
                <Card key={t.id} className="flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={kb.variant}>{kb.label}</Badge>
                      <Badge variant="neutral">{t.subjectName || 'Subject'}</Badge>
                      <Badge variant={t.published ? 'success' : 'accent'}>
                        {t.published ? 'Published' : 'Draft'}
                      </Badge>
                      {t.isLocked && t.kind !== 'offline' && (
                        <Badge variant="neutral">
                          <Lock className="mr-1 h-3 w-3" /> Locked
                        </Badge>
                      )}
                      {t.isClosed && t.kind !== 'offline' && <Badge variant="danger">Closed</Badge>}
                    </div>
                    <h3 className="font-heading text-lg font-semibold text-text">{t.title}</h3>
                    <p className="text-sm text-muted">
                      {(t.batchNames || []).join(', ')}
                      {t.kind !== 'offline' ? ` · ${t.questionCount} questions` : ''} ·{' '}
                      {t.effectiveMaxMarks === 0 && t.originalMaxMarks != null
                        ? 'Not scored'
                        : `${t.effectiveMaxMarks} marks`}
                    </p>
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <Clock className="h-3.5 w-3.5" />
                      {t.kind === 'offline'
                        ? `Exam date: ${t.date}`
                        : t.durationMin
                          ? `${t.durationMin} min · Closes ${new Date(t.closesAt).toLocaleString()}`
                          : `Untimed · Closes ${new Date(t.closesAt).toLocaleString()}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {!t.published && t.kind !== 'offline' && (
                      <Button size="sm" onClick={() => handlePublish(t.id)}>
                        <Send className="h-4 w-4" /> Publish
                      </Button>
                    )}
                    {t.published && !t.isLocked && t.kind !== 'offline' && (
                      <Button variant="secondary" size="sm" onClick={() => handleUnpublish(t.id)}>
                        Unpublish
                      </Button>
                    )}
                    {!t.isClosed && t.kind !== 'offline' && (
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
                      <BarChart3 className="h-4 w-4" /> {t.kind === 'offline' ? 'Marks' : 'Results'}
                    </Button>
                  </div>
                </Card>
              );
            }

            const st = STUDENT_STATUS[t.displayStatus] || { label: t.displayStatus, variant: 'neutral' };
            return (
              <Card key={`${t.id}-${t.studentId || 'me'}`} className="flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={kb.variant}>{kb.label}</Badge>
                    <Badge variant="neutral">{t.subjectName || 'Subject'}</Badge>
                    <Badge variant={st.variant}>{st.label}</Badge>
                  </div>
                  <h3 className="font-heading text-lg font-semibold text-text">{t.title}</h3>
                  {user?.role === 'parent' && t.studentName && (
                    <p className="text-xs font-medium text-primary">
                      {t.studentName} {t.admissionNo ? `(${t.admissionNo})` : ''}
                    </p>
                  )}
                  <p className="text-sm text-muted">
                    {t.batchName}
                    {t.kind !== 'offline'
                      ? ` · ${t.questionCount} questions · ${t.durationMin ? `${t.durationMin} min` : 'No time limit'}`
                      : ` · Exam date: ${t.date}`}
                  </p>
                  {t.kind !== 'offline' && (
                    <p className="text-xs text-muted">
                      Closes: {new Date(t.closesAt).toLocaleString()}
                    </p>
                  )}
                  {t.attempt && (t.attempt.status === 'submitted' || t.attempt.status === 'auto_submitted') && (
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
                      Start
                    </Button>
                  )}
                  {user?.role === 'student' && t.canResume && (
                    <Button size="sm" onClick={() => navigate(`/tests/${t.id}/take`)}>
                      Resume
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
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Test (Draft)" size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input label="Test Title *" required value={title} onChange={(e) => setTitle(e.target.value)} />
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
                  <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>
                ))}
              </select>
            </div>
            <Input label="Duration (minutes) *" type="number" min={1} max={600} required value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Opens At *" type="datetime-local" required value={opensAt} onChange={(e) => setOpensAt(e.target.value)} />
            <Input label="Closes At *" type="datetime-local" required value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Negative Marks" type="number" step="0.01" min={0} value={negativeMarks} onChange={(e) => setNegativeMarks(e.target.value)} />
            <label className="flex items-center gap-2 pt-6 text-sm text-text">
              <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
              <span>Shuffle questions & options</span>
            </label>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Batches *</label>
            <div className="flex flex-wrap gap-2">
              {batches.map((b) => {
                const bid = b.id || b._id;
                const checked = batchIds.includes(bid);
                return (
                  <label key={bid} className={`flex cursor-pointer items-center gap-2 rounded-input border px-3 py-1.5 text-sm ${checked ? 'border-primary bg-primary/10 text-text' : 'border-border bg-bg text-muted'}`}>
                    <input type="checkbox" checked={checked} onChange={() => setBatchIds((prev) => (prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid]))} />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-input border border-border bg-bg p-2">
            {availQuestions.length === 0 ? (
              <p className="p-2 text-xs text-muted">No active questions for this subject yet.</p>
            ) : (
              availQuestions.map((q) => {
                const sel = q.id in picked;
                return (
                  <div key={q.id} className="flex items-center justify-between gap-2 rounded border border-border bg-surface px-2.5 py-1.5 text-xs">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={sel} onChange={() => setPicked((prev) => { const n = { ...prev }; if (q.id in n) delete n[q.id]; else n[q.id] = 1; return n; })} />
                      <span className="truncate text-text">{q.text}</span>
                    </label>
                    {sel && (
                      <input type="number" step="0.01" min="0.01" className="h-7 w-16 rounded border border-border bg-bg px-1.5 text-xs text-text" value={picked[q.id]} onChange={(e) => setPicked((prev) => ({ ...prev, [q.id]: e.target.value }))} />
                    )}
                  </div>
                );
              })
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createMut.isPending || batchIds.length === 0}>Create Draft</Button>
          </div>
        </form>
      </Modal>

      {/* Auto Daily Quiz Modal */}
      <Modal open={autoOpen} onClose={() => setAutoOpen(false)} title="Auto Daily Quiz Settings">
        <form onSubmit={handleSaveAutoQuiz} className="space-y-4">
          <p className="text-xs text-muted">
            Automatically picks fresh questions from covered topics (default 10 min, closes at IST midnight, skips holidays).
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Batch</label>
            <select required className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={autoBatchId} onChange={(e) => setAutoBatchId(e.target.value)}>
              {batches.map((b) => <option key={b.id || b._id} value={b.id || b._id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Subject</label>
            <select required className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={autoSubjectId} onChange={(e) => setAutoSubjectId(e.target.value)}>
              {subjects.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={autoEnabled} onChange={(e) => setAutoEnabled(e.target.checked)} />
            <span>Enable automatic daily quiz</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Questions" type="number" min={1} max={20} value={autoCount} onChange={(e) => setAutoCount(e.target.value)} />
            <Input label="Avoid repeat (days)" type="number" min={0} max={60} value={autoAvoidDays} onChange={(e) => setAutoAvoidDays(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAutoOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={autoQuizMut.isPending}>Save</Button>
          </div>
        </form>
      </Modal>

      {/* DPP From Today Modal */}
      <Modal open={dppOpen} onClose={() => setDppOpen(false)} title="Create DPP from Today's Lecture">
        <div className="space-y-4">
          <p className="text-xs text-muted">
            Creates an untimed practice set from topics logged today. Defaults to closing in 3 days.
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Batch</label>
            <select className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={dppBatchId} onChange={(e) => { setDppBatchId(e.target.value); setDppConfirmDup(false); }}>
              {batches.map((b) => <option key={b.id || b._id} value={b.id || b._id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Subject</label>
            <select className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={dppSubjectId} onChange={(e) => { setDppSubjectId(e.target.value); setDppConfirmDup(false); }}>
              {subjects.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}
            </select>
          </div>
          <Input label="Max Questions" type="number" min={1} max={50} value={dppCount} onChange={(e) => setDppCount(e.target.value)} />
          {dppConfirmDup && (
            <div className="rounded-input border border-accent bg-accent/10 p-3 text-sm text-text">
              A DPP already exists for this batch and subject today. Create a second one anyway?
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDppOpen(false)}>Cancel</Button>
            <Button disabled={dppMut.isPending} onClick={() => handleCreateDpp(dppConfirmDup)}>
              {dppConfirmDup ? 'Create Second DPP' : 'Create DPP'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Offline Exam Modal */}
      <Modal open={offOpen} onClose={() => setOffOpen(false)} title="Create Offline Exam (Draft)">
        <form onSubmit={handleCreateOffline} className="space-y-4">
          <Input label="Exam Title *" required value={offTitle} onChange={(e) => setOffTitle(e.target.value)} placeholder="Mid-Term Written Exam" />
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Subject *</label>
            <select required className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text" value={offSubjectId} onChange={(e) => setOffSubjectId(e.target.value)}>
              {subjects.map((s) => <option key={s.id || s._id} value={s.id || s._id}>{s.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Exam Date *" type="date" required value={offDate} onChange={(e) => setOffDate(e.target.value)} />
            <Input label="Max Marks *" type="number" step="0.01" min="0.01" required value={offMaxMarks} onChange={(e) => setOffMaxMarks(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Batches *</label>
            <div className="flex flex-wrap gap-2">
              {batches.map((b) => {
                const bid = b.id || b._id;
                const checked = offBatchIds.includes(bid);
                return (
                  <label key={bid} className={`flex cursor-pointer items-center gap-2 rounded-input border px-3 py-1.5 text-sm ${checked ? 'border-primary bg-primary/10 text-text' : 'border-border bg-bg text-muted'}`}>
                    <input type="checkbox" checked={checked} onChange={() => setOffBatchIds((prev) => (prev.includes(bid) ? prev.filter((x) => x !== bid) : [...prev, bid]))} />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOffOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={offlineMut.isPending || offBatchIds.length === 0}>Create & Enter Marks</Button>
          </div>
        </form>
      </Modal>

      {/* Extend Close Modal */}
      <Modal open={Boolean(extendTarget)} onClose={() => setExtendTarget(null)} title="Extend Closing Time">
        <div className="space-y-4">
          <Input label="New Closing Time" type="datetime-local" value={newClose} onChange={(e) => setNewClose(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExtendTarget(null)}>Cancel</Button>
            <Button disabled={updateMut.isPending} onClick={handleExtend}>Save</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
