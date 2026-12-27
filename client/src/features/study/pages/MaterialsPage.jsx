import { useState } from 'react';
import { BookOpen, Download, Plus, Trash2 } from 'lucide-react';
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
  openExpiringFile,
  useCreateMaterial,
  useHideMaterial,
  useMaterialsQuery,
} from '../api/useStudy.js';
import { StudyFileUploader } from '../components/StudyFileUploader.jsx';

const KIND_LABELS = { note: 'Note', formula: 'Formula Sheet', pyq: 'Past Paper' };

export default function MaterialsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isStaff = user?.role === 'teacher' || user?.role === 'admin';

  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);

  const [showAdd, setShowAdd] = useState(false);
  const [hideTarget, setHideTarget] = useState(null);

  const [title, setTitle] = useState('');
  const [mKind, setMKind] = useState('note');
  const [mSubjectId, setMSubjectId] = useState('');
  const [mBatchIds, setMBatchIds] = useState([]);
  const [mFiles, setMFiles] = useState([]);
  const [formErr, setFormErr] = useState('');

  const subjectsQuery = useSubjectsQuery({ limit: 500 });
  const batchesQuery = useBatchesQuery({ status: 'active', limit: 500 }, { enabled: isStaff });
  const materialsQuery = useMaterialsQuery({ search, subjectId, kind, page, limit: 20 });

  const createMut = useCreateMaterial();
  const hideMut = useHideMaterial();

  const subjects = subjectsQuery.data?.subjects || [];
  const batches = batchesQuery.data?.batches || [];
  const items = materialsQuery.data?.items || [];
  const meta = materialsQuery.data?.meta;

  const toggleBatch = (id) => {
    setMBatchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormErr('');
    if (!title.trim() || !mSubjectId || mBatchIds.length === 0 || mFiles.length === 0) {
      setFormErr('Fill title, subject, at least one batch, and attach at least one file.');
      return;
    }
    try {
      await createMut.mutateAsync({
        title: title.trim(),
        kind: mKind,
        subjectId: mSubjectId,
        batchIds: mBatchIds,
        files: mFiles.map((f) => ({ publicId: f.publicId, name: f.name })),
      });
      setShowAdd(false);
      setTitle('');
      setMKind('note');
      setMSubjectId('');
      setMBatchIds([]);
      setMFiles([]);
      toast({ tone: 'success', title: 'Material published', message: 'Eligible students have been notified.' });
    } catch (err) {
      setFormErr(err?.message || 'Could not save material.');
    }
  };

  const handleDownload = async (matId, fileIdx) => {
    try {
      await openExpiringFile(`/materials/${matId}/files/${fileIdx}`);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not open file', message: err?.message });
    }
  };

  const handleHide = async () => {
    if (!hideTarget) return;
    try {
      await hideMut.mutateAsync(hideTarget.id);
      setHideTarget(null);
      toast({ tone: 'success', title: 'Material hidden' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not hide material', message: err?.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study Materials"
        description={
          isStaff
            ? 'Upload notes, formula sheets, and past papers shared privately with your batches.'
            : 'Download notes, formula sheets, and past papers for your subjects.'
        }
        actions={
          isStaff && (
            <Button onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> Add Material
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Search"
            placeholder="Title..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-text">Subject</span>
            <select
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setPage(1);
              }}
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            >
              <option value="">All subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-text">Type</span>
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setPage(1);
              }}
              className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
            >
              <option value="">All types</option>
              <option value="note">Notes</option>
              <option value="formula">Formula Sheets</option>
              <option value="pyq">Past Papers</option>
            </select>
          </label>
        </div>
      </Card>

      {materialsQuery.isPending ? (
        <Skeleton lines={5} />
      ) : materialsQuery.isError ? (
        <ErrorState message={materialsQuery.error?.message} onRetry={() => materialsQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No study materials yet"
          description="Notes and formula sheets will appear here once shared by your teacher."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((m) => (
            <Card key={m.id} className="flex flex-col justify-between gap-3 p-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Badge variant={m.kind === 'formula' ? 'accent' : 'primary'}>
                    {KIND_LABELS[m.kind] || m.kind}
                  </Badge>
                  {m.subjectArchived && <Badge variant="neutral">Archived</Badge>}
                </div>
                <h2 className="font-heading text-base font-semibold text-text">{m.title}</h2>
                <p className="text-xs text-muted">
                  {m.subjectName} · {m.batchNames.join(', ')} · {m.createdDate}
                </p>
                <ul className="space-y-1.5 pt-1">
                  {m.files.map((f) => (
                    <li key={f.index}>
                      <button
                        type="button"
                        onClick={() => handleDownload(m.id, f.index)}
                        className="flex w-full items-center justify-between gap-2 rounded-input border border-border bg-bg px-2.5 py-1.5 text-left text-xs text-text hover:border-primary cursor-pointer"
                      >
                        <span className="truncate">{f.name}</span>
                        <Download className="h-3.5 w-3.5 shrink-0 text-primary" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              {m.canEdit && (
                <div className="flex justify-end border-t border-border pt-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Hide material"
                    onClick={() => setHideTarget(m)}
                  >
                    <Trash2 className="h-4 w-4 text-danger" />
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <Pagination page={page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Add Study Material" size="lg">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-text">Type</span>
              <select
                value={mKind}
                onChange={(e) => setMKind(e.target.value)}
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              >
                <option value="note">Notes</option>
                <option value="formula">Formula Sheet</option>
                <option value="pyq">Past Paper</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-text">Subject</span>
              <select
                required
                value={mSubjectId}
                onChange={(e) => setMSubjectId(e.target.value)}
                className="h-10 w-full rounded-input border border-border bg-bg px-3 text-sm text-text"
              >
                <option value="">Choose subject...</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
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
                    mBatchIds.includes(b.id)
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border bg-surface text-muted'
                  }`}
                >
                  {b.name}
                </button>
              ))}
            </div>
          </div>
          <StudyFileUploader purpose="study_file" value={mFiles} onChange={setMFiles} />
          {formErr && <p className="text-sm text-danger">{formErr}</p>}
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMut.isPending}>
              Publish Material
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(hideTarget)} onClose={() => setHideTarget(null)} title="Hide study material?">
        <div className="space-y-4">
          <p className="text-sm text-text">
            Hide <strong>{hideTarget?.title}</strong> from students?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setHideTarget(null)}>Cancel</Button>
            <Button variant="danger" loading={hideMut.isPending} onClick={handleHide}>Hide</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
