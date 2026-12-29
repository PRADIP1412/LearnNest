import { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  ImagePlus,
  Plus,
  Sparkles,
  Trash2,
  Upload,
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
import { useSubjectQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';
import {
  downloadQuestionsCsvTemplate,
  uploadQuestionImage,
  useCreateQuestion,
  useImportQuestionsCsv,
  useQuestions,
  useRetireQuestion,
  useUpdateQuestion,
} from '../api/useTests.js';
import { QuestionImage } from '../components/QuestionImage.jsx';
import { AiQuestionDraftModal } from '../../ai/components/AiQuestionDraftModal.jsx';
import { useAiStatusQuery, useApproveQuestionMutation } from '../../ai/api/useAiAndRevision.js';

export default function QuestionBankPage() {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [type, setType] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [status, setStatus] = useState('active');
  const [approvalFilter, setApprovalFilter] = useState('');
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const subjectsQ = useSubjectsQuery({ limit: 500 });
  const subjects = subjectsQ.data?.subjects || [];

  const { data: aiStatus } = useAiStatusQuery();
  const approveMut = useApproveQuestionMutation();

  const questionsQ = useQuestions({
    page,
    limit: 20,
    subjectId: subjectId || undefined,
    type: type || undefined,
    difficulty: difficulty || undefined,
    status,
    approved: approvalFilter || undefined,
    search: debouncedSearch || undefined,
  });

  const createMut = useCreateQuestion();
  const updateMut = useUpdateQuestion();
  const retireMut = useRetireQuestion();
  const importMut = useImportQuestionsCsv();

  // Create / Edit modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQ, setEditingQ] = useState(null);
  const [fSubjectId, setFSubjectId] = useState('');
  const [fTopicId, setFTopicId] = useState('');
  const [fType, setFType] = useState('single');
  const [fText, setFText] = useState('');
  const [fDifficulty, setFDifficulty] = useState('medium');
  const [fExplanation, setFExplanation] = useState('');
  const [fOptions, setFOptions] = useState([{ text: '' }, { text: '' }, { text: '' }, { text: '' }]);
  const [fCorrectIdx, setFCorrectIdx] = useState([0]);
  const [fImage, setFImage] = useState(null);
  const [imgProgress, setImgProgress] = useState(0);
  const [imgUploading, setImgUploading] = useState(false);
  const [retireTarget, setRetireTarget] = useState(null);

  const fSubjectDetailQ = useSubjectQuery(fSubjectId, { enabled: Boolean(fSubjectId && editorOpen) });
  const fTopics = [];
  for (const u of fSubjectDetailQ.data?.units || []) {
    if (u.status === 'retired') continue;
    for (const tp of u.topics || []) {
      if (tp.status === 'retired') continue;
      fTopics.push({ id: tp._id || tp.id, name: `${u.title} › ${tp.name}` });
    }
  }

  // CSV Import modal state
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvSubjectId, setCsvSubjectId] = useState('');
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState(null);

  const openCreate = () => {
    setEditingQ(null);
    setFSubjectId(subjectId || subjects[0]?.id || subjects[0]?._id || '');
    setFTopicId('');
    setFType('single');
    setFText('');
    setFDifficulty('medium');
    setFExplanation('');
    setFOptions([{ text: '' }, { text: '' }, { text: '' }, { text: '' }]);
    setFCorrectIdx([0]);
    setFImage(null);
    setImgProgress(0);
    setEditorOpen(true);
  };

  const openEdit = (q) => {
    setEditingQ(q);
    setFSubjectId(q.subjectId);
    setFTopicId(q.topicId);
    setFType(q.type);
    setFText(q.text);
    setFDifficulty(q.difficulty || 'medium');
    setFExplanation(q.explanation || '');
    const opts = (q.options || []).map((o) => ({ _id: o.id, text: o.text }));
    setFOptions(opts);
    const cSet = new Set(q.correct || []);
    setFCorrectIdx(
      opts.map((o, idx) => (cSet.has(o._id) ? idx : -1)).filter((i) => i >= 0)
    );
    setFImage(q.image || null);
    setImgProgress(0);
    setEditorOpen(true);
  };

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      toast({ tone: 'error', message: 'Only JPG and PNG images are allowed.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({ tone: 'error', message: 'Question image must be 5 MB or smaller.' });
      return;
    }
    setImgUploading(true);
    setImgProgress(0);
    try {
      const uploaded = await uploadQuestionImage({ file, onProgress: setImgProgress });
      setFImage(uploaded);
      toast({ tone: 'success', message: 'Image uploaded.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Image upload failed.' });
    } finally {
      setImgUploading(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const cleanedOpts =
      fType === 'truefalse'
        ? [
            { ...(fOptions[0]?._id ? { _id: fOptions[0]._id } : {}), text: fOptions[0]?.text || 'True' },
            { ...(fOptions[1]?._id ? { _id: fOptions[1]._id } : {}), text: fOptions[1]?.text || 'False' },
          ]
        : fOptions.filter((o) => o.text.trim());

    const body = {
      subjectId: fSubjectId,
      topicId: fTopicId,
      type: fType,
      text: fText,
      difficulty: fDifficulty,
      explanation: fExplanation,
      options: cleanedOpts.map((o) => ({ ...(o._id ? { _id: o._id } : {}), text: o.text.trim() })),
      correctIndices: fCorrectIdx.filter((idx) => idx < cleanedOpts.length),
      image: fImage ? { publicId: fImage.publicId, name: fImage.name } : null,
    };

    try {
      if (editingQ) {
        const res = await updateMut.mutateAsync({ id: editingQ.id, body });
        if (res.data?.cloned) {
          toast({ tone: 'success', message: 'Old question retired and updated copy created.' });
        } else {
          toast({ tone: 'success', message: 'Question updated.' });
        }
      } else {
        await createMut.mutateAsync(body);
        toast({ tone: 'success', message: 'Question added.' });
      }
      setEditorOpen(false);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not save question.' });
    }
  };

  const handleRetire = async () => {
    if (!retireTarget) return;
    try {
      await retireMut.mutateAsync(retireTarget.id);
      toast({ tone: 'success', message: 'Question retired.' });
      setRetireTarget(null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not retire question.' });
    }
  };

  const handleCsvFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setCsvResult(null);
  };

  const runCsv = async (mode) => {
    if (!csvSubjectId || !csvText.trim()) {
      toast({ tone: 'error', message: 'Select a subject and provide CSV content.' });
      return;
    }
    try {
      const res = await importMut.mutateAsync({ subjectId: csvSubjectId, csvText, mode });
      setCsvResult(res.data);
      if (mode === 'commit') {
        toast({ tone: 'success', message: `Imported ${res.data.importedCount} question(s).` });
      }
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'CSV import failed.' });
    }
  };

  const items = questionsQ.data?.items || [];
  const meta = questionsQ.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Question Bank"
        description="Manage single, multiple-choice, and true/false questions with optional images and CSV import."
        actions={
          <div className="flex flex-wrap gap-2">
            {aiStatus?.enabled && (
              <Button variant="secondary" onClick={() => setAiModalOpen(true)}>
                <Sparkles className="h-4 w-4" /> Generate with AI
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setCsvSubjectId(subjectId || subjects[0]?.id || subjects[0]?._id || '');
                setCsvResult(null);
                setCsvOpen(true);
              }}
            >
              <Upload className="h-4 w-4" /> Import CSV
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" /> Add Question
            </Button>
          </div>
        }
      />

      {/* Filters */}
      <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Input
          placeholder="Search question text…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={subjectId}
          onChange={(e) => {
            setSubjectId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Subjects</option>
          {subjects.map((s) => (
            <option key={s.id || s._id} value={s.id || s._id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Types</option>
          <option value="single">Single Choice</option>
          <option value="multiple">Multiple Choice</option>
          <option value="truefalse">True / False</option>
        </select>
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={difficulty}
          onChange={(e) => {
            setDifficulty(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Difficulties</option>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="active">Active</option>
          <option value="retired">Retired</option>
        </select>
        <select
          className="h-10 rounded-input border border-border bg-bg px-3 text-sm text-text"
          value={approvalFilter}
          onChange={(e) => {
            setApprovalFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Approval</option>
          <option value="true">Approved</option>
          <option value="false">Pending Approval (AI Drafts)</option>
        </select>
      </Card>

      {questionsQ.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-24 rounded-card" />
        </div>
      ) : questionsQ.isError ? (
        <ErrorState message="Could not load questions." onRetry={questionsQ.refetch} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No questions found"
          description="Add a question manually or import a batch from CSV."
        />
      ) : (
        <div className="space-y-3">
          {items.map((q) => (
            <Card key={q.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="neutral">{q.subjectName || 'Subject'}</Badge>
                  {q.topicName && <Badge variant="primary">{q.topicName}</Badge>}
                  <Badge variant="neutral">
                    {q.type === 'multiple'
                      ? 'Multiple'
                      : q.type === 'truefalse'
                        ? 'True/False'
                        : 'Single'}
                  </Badge>
                  <Badge variant="neutral">{q.difficulty}</Badge>
                  {!q.approved && <Badge variant="accent">Pending Approval</Badge>}
                  {q.source === 'ai' && <Badge variant="neutral">AI Draft</Badge>}
                  {q.status === 'retired' && <Badge variant="danger">Retired</Badge>}
                  {q.isUsedInPublishedOrAttempt && (
                    <Badge variant="accent">Used (edit creates copy)</Badge>
                  )}
                </div>
                {q.status === 'active' && (
                  <div className="flex flex-wrap gap-1">
                    {!q.approved && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={approveMut.isPending}
                        onClick={async () => {
                          try {
                            await approveMut.mutateAsync(q.id);
                            toast({ tone: 'success', message: 'Question approved.' });
                          } catch (err) {
                            toast({ tone: 'error', message: err?.message || 'Could not approve.' });
                          }
                        }}
                      >
                        <CheckCircle2 className="h-4 w-4" /> Approve
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => openEdit(q)}>
                      <Edit3 className="h-4 w-4" /> Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setRetireTarget(q)}>
                      <Archive className="h-4 w-4" /> Retire
                    </Button>
                  </div>
                )}
              </div>

              <p className="whitespace-pre-wrap text-base font-medium text-text">{q.text}</p>
              {q.hasImage && <QuestionImage questionId={q.id} />}

              <ul className="grid gap-1.5 sm:grid-cols-2">
                {q.options.map((o) => {
                  const isCorrect = (q.correct || []).includes(o.id);
                  return (
                    <li
                      key={o.id}
                      className={`rounded-input border px-3 py-1.5 text-sm ${
                        isCorrect
                          ? 'border-success bg-success/10 font-medium text-text'
                          : 'border-border bg-bg text-muted'
                      }`}
                    >
                      {o.text} {isCorrect && '✓'}
                    </li>
                  );
                })}
              </ul>
              {q.explanation && (
                <p className="text-xs text-muted">
                  <span className="font-semibold text-text">Explanation:</span> {q.explanation}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {/* Add / Edit Question Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingQ ? 'Edit Question' : 'Add Question'}
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {editingQ?.isUsedInPublishedOrAttempt && (
            <div className="rounded-input border border-accent bg-accent/10 p-3 text-sm text-text">
              This question is used in a published test or attempt. Saving will retire the old
              version and create a new active copy.
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Subject *</label>
              <select
                required
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={fSubjectId}
                onChange={(e) => {
                  setFSubjectId(e.target.value);
                  setFTopicId('');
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
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Topic *</label>
              <select
                required
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={fTopicId}
                onChange={(e) => setFTopicId(e.target.value)}
              >
                <option value="">Select topic</option>
                {fTopics.map((tp) => (
                  <option key={tp.id} value={tp.id}>
                    {tp.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Type</label>
              <select
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={fType}
                onChange={(e) => {
                  const t = e.target.value;
                  setFType(t);
                  if (t === 'truefalse') {
                    setFOptions([{ text: 'True' }, { text: 'False' }]);
                    setFCorrectIdx([0]);
                  } else if (fOptions.length < 2) {
                    setFOptions([{ text: '' }, { text: '' }]);
                    setFCorrectIdx([0]);
                  } else if (t === 'single' && fCorrectIdx.length > 1) {
                    setFCorrectIdx([fCorrectIdx[0]]);
                  }
                }}
              >
                <option value="single">Single Choice</option>
                <option value="multiple">Multiple Choice</option>
                <option value="truefalse">True / False</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Difficulty</label>
              <select
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
                value={fDifficulty}
                onChange={(e) => setFDifficulty(e.target.value)}
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Question Text *</label>
            <textarea
              required
              rows={3}
              className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text"
              value={fText}
              onChange={(e) => setFText(e.target.value)}
              placeholder="Write your question clearly…"
            />
          </div>

          {/* Options */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-muted">
                Options & Correct Answer ({fType === 'multiple' ? 'check all correct' : 'choose one'})
              </label>
              {fType !== 'truefalse' && fOptions.length < 6 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setFOptions((prev) => [...prev, { text: '' }])}
                >
                  + Add Option
                </Button>
              )}
            </div>
            {fOptions.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type={fType === 'multiple' ? 'checkbox' : 'radio'}
                  name="correctOption"
                  checked={fCorrectIdx.includes(idx)}
                  onChange={() => {
                    if (fType === 'multiple') {
                      setFCorrectIdx((prev) =>
                        prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
                      );
                    } else {
                      setFCorrectIdx([idx]);
                    }
                  }}
                />
                <input
                  required
                  type="text"
                  className="h-9 flex-1 rounded-input border border-border bg-bg px-3 text-sm text-text"
                  value={opt.text}
                  placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                  onChange={(e) =>
                    setFOptions((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x))
                    )
                  }
                />
                {fType !== 'truefalse' && fOptions.length > 2 && (
                  <button
                    type="button"
                    className="p-1.5 text-muted hover:text-danger"
                    onClick={() => {
                      setFOptions((prev) => prev.filter((_, i) => i !== idx));
                      setFCorrectIdx((prev) =>
                        prev
                          .filter((x) => x !== idx)
                          .map((x) => (x > idx ? x - 1 : x))
                      );
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Optional Private Image */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-muted">
              Optional Image (JPG/PNG, max 5 MB, private)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text hover:border-primary">
                <ImagePlus className="h-4 w-4" />
                <span>{imgUploading ? `Uploading ${imgProgress}%` : fImage ? 'Replace Image' : 'Attach Image'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  className="hidden"
                  disabled={imgUploading}
                  onChange={handleImagePick}
                />
              </label>
              {fImage && (
                <div className="flex items-center gap-2 text-sm text-text">
                  <span className="max-w-[180px] truncate">{fImage.name}</span>
                  <button
                    type="button"
                    className="text-xs text-danger underline"
                    onClick={() => setFImage(null)}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
            {imgUploading && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                <div className="h-full bg-primary transition-all" style={{ width: `${imgProgress}%` }} />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Explanation (shown after test closes)</label>
            <textarea
              rows={2}
              className="w-full rounded-input border border-border bg-bg p-3 text-sm text-text"
              value={fExplanation}
              onChange={(e) => setFExplanation(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={imgUploading || createMut.isPending || updateMut.isPending}
            >
              {createMut.isPending || updateMut.isPending ? 'Saving…' : 'Save Question'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title="Import Questions from CSV"
        size="lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">Max 500 rows per import. Duplicates are skipped.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => downloadQuestionsCsvTemplate().catch((e) => toast({ tone: 'error', message: e.message }))}
            >
              <Download className="h-4 w-4" /> Template CSV
            </Button>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">Subject *</label>
            <select
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              value={csvSubjectId}
              onChange={(e) => {
                setCsvSubjectId(e.target.value);
                setCsvResult(null);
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
          <div className="space-y-2">
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="block w-full min-w-0 max-w-full text-sm text-text" />
            <textarea
              rows={5}
              className="w-full rounded-input border border-border bg-bg p-3 font-mono text-xs text-text"
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setCsvResult(null);
              }}
              placeholder="Paste CSV content here or choose a .csv file above…"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={importMut.isPending} onClick={() => runCsv('preview')}>
              Preview
            </Button>
            <Button
              disabled={importMut.isPending || !csvResult || csvResult.validCount === 0}
              onClick={() => runCsv('commit')}
            >
              Import Valid Rows ({csvResult?.validCount || 0})
            </Button>
          </div>

          {csvResult && (
            <div className="space-y-2 rounded-input border border-border bg-bg p-3 text-sm">
              <div className="flex flex-wrap gap-2">
                <Badge variant="neutral">Total: {csvResult.totalRows}</Badge>
                <Badge variant="success">Valid: {csvResult.validCount}</Badge>
                <Badge variant="accent">Duplicates: {csvResult.duplicateCount}</Badge>
                <Badge variant="danger">Errors: {csvResult.errorCount}</Badge>
                {csvResult.importedCount > 0 && (
                  <Badge variant="primary">Imported: {csvResult.importedCount}</Badge>
                )}
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pt-2 text-xs">
                {csvResult.rows.map((r) => (
                  <div key={r.rowNo} className="rounded border border-border bg-surface px-2.5 py-1.5">
                    <span className="font-semibold text-text">Row {r.rowNo}: </span>
                    <Badge
                      variant={
                        r.status === 'valid'
                          ? 'success'
                          : r.status === 'duplicate'
                            ? 'accent'
                            : 'danger'
                      }
                    >
                      {r.status}
                    </Badge>{' '}
                    <span className="text-text">{r.text?.slice(0, 70)}</span>
                    {r.errors?.length > 0 && (
                      <p className="mt-0.5 text-danger">{r.errors.join(' ')}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Retire confirmation */}
      <Modal
        open={Boolean(retireTarget)}
        onClose={() => setRetireTarget(null)}
        title="Retire Question?"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Retiring keeps past tests and attempts intact, and hides this question from new tests.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRetireTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={retireMut.isPending} onClick={handleRetire}>
              Retire
            </Button>
          </div>
        </div>
      </Modal>

      <AiQuestionDraftModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        subjects={subjects}
      />
    </div>
  );
}
