import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import axios from 'axios';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GitMerge,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Scissors,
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
  Select,
  Skeleton,
  Tabs,
  useToast,
} from '../../../components/ui/index.js';
import { apiClient } from '../../../lib/axios.js';
import {
  fetchBookFileUrl,
  fetchUnitFileUrl,
  formatCourseLabel,
  useAddSubjectBookMutation,
  useCompareSyllabusQuery,
  useConfirmSyllabusMutation,
  useDeleteSubjectBookMutation,
  useDiscardSyllabusDraftMutation,
  useExtractSyllabusMutation,
  useSaveSyllabusDraftMutation,
  useSubjectQuery,
} from '../api/useAcademics.js';

const MAX_PDF_BYTES = 10 * 1024 * 1024;

function makeTempId() {
  return undefined;
}

function normalizeUnitsForState(units = []) {
  return units.map((u, uIdx) => ({
    _id: u._id || undefined,
    localKey: u._id || `u_${Date.now()}_${uIdx}_${Math.random().toString(36).slice(2, 7)}`,
    mappedFromId: u.mappedFromId || null,
    title: u.title || '',
    printedHours: u.printedHours ?? null,
    topics: (u.topics || []).map((t, tIdx) => ({
      _id: t._id || undefined,
      localKey: t._id || `t_${Date.now()}_${uIdx}_${tIdx}_${Math.random().toString(36).slice(2, 7)}`,
      mappedFromId: t.mappedFromId || null,
      name: t.name || '',
      estimatedClasses: t.estimatedClasses ?? 1,
      printedHours: t.printedHours ?? null,
      isSuggestion: Boolean(t.isSuggestion),
    })),
  }));
}

function serializeUnitsForApi(units = []) {
  return units.map((u, uIdx) => ({
    ...(u._id ? { _id: u._id } : {}),
    mappedFromId: u.mappedFromId || null,
    title: u.title,
    order: uIdx,
    ...(u.printedHours !== null && u.printedHours !== undefined ? { printedHours: Number(u.printedHours) } : {}),
    topics: (u.topics || []).map((t, tIdx) => ({
      ...(t._id ? { _id: t._id } : {}),
      mappedFromId: t.mappedFromId || null,
      name: t.name,
      order: tIdx,
      estimatedClasses: Math.max(1, Math.min(100, Number.parseInt(t.estimatedClasses, 10) || 1)),
      ...(t.printedHours !== null && t.printedHours !== undefined ? { printedHours: Number(t.printedHours) } : {}),
      isSuggestion: Boolean(t.isSuggestion),
    })),
  }));
}

export default function SubjectSyllabusPage() {
  const { id } = useParams();
  const { toast } = useToast();
  const fileInputRef = useRef(null);

  const subjectQuery = useSubjectQuery(id);
  const subject = subjectQuery.data;

  const [activeTab, setActiveTab] = useState('draft');
  const [draftUnits, setDraftUnits] = useState([]);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [conflictMsg, setConflictMsg] = useState('');

  // Upload & extraction progress state
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadState, setUploadState] = useState({ phase: 'idle', progress: 0, error: '', code: '' });

  // Action modals
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [mergeUnitModal, setMergeUnitModal] = useState(null); // { sourceIdx }
  const [mergeUnitTargetIdx, setMergeUnitTargetIdx] = useState('0');
  const [splitUnitModal, setSplitUnitModal] = useState(null); // { sourceIdx }
  const [splitUnitTitle, setSplitUnitTitle] = useState('');
  const [splitTopicKeys, setSplitTopicKeys] = useState([]);
  const [mergeTopicsModal, setMergeTopicsModal] = useState(null); // { unitIdx }
  const [mergeTopicKeys, setMergeTopicKeys] = useState([]);
  const [mergeTopicName, setMergeTopicName] = useState('');
  const [splitTopicModal, setSplitTopicModal] = useState(null); // { unitIdx, topicIdx }
  const [splitTopicLines, setSplitTopicLines] = useState('');

  // Subject books & unit PDF state
  const [openingFileKey, setOpeningFileKey] = useState('');
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookTitle, setBookTitle] = useState('');
  const [bookFile, setBookFile] = useState(null);
  const [bookUploadProgress, setBookUploadProgress] = useState(0);
  const [bookUploading, setBookUploading] = useState(false);
  const [deleteBookTarget, setDeleteBookTarget] = useState(null);

  const extractMutation = useExtractSyllabusMutation(id);
  const saveDraftMutation = useSaveSyllabusDraftMutation(id);
  const confirmMutation = useConfirmSyllabusMutation(id);
  const discardMutation = useDiscardSyllabusDraftMutation(id);
  const addBookMutation = useAddSubjectBookMutation(id);
  const deleteBookMutation = useDeleteSubjectBookMutation(id);

  const handleOpenUnitPdf = async (unitId) => {
    setOpeningFileKey(`unit:${unitId}`);
    try {
      const data = await fetchUnitFileUrl(id, unitId);
      if (data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast({ tone: 'error', title: 'Could not open unit PDF', message: err?.message });
    } finally {
      setOpeningFileKey('');
    }
  };

  const handleOpenBookPdf = async (bookId) => {
    setOpeningFileKey(`book:${bookId}`);
    try {
      const data = await fetchBookFileUrl(id, bookId);
      if (data?.url) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast({ tone: 'error', title: 'Could not open book PDF', message: err?.message });
    } finally {
      setOpeningFileKey('');
    }
  };

  const handleAddBook = async (e) => {
    e.preventDefault();
    if (!bookFile || !bookTitle.trim()) return;
    if (bookFile.size > MAX_PDF_BYTES) {
      toast({ tone: 'error', title: 'Book PDF must be 10 MB or smaller.' });
      return;
    }
    setBookUploading(true);
    setBookUploadProgress(5);
    try {
      const signRes = await apiClient.post('/uploads/sign', {
        purpose: 'subject_book',
        subjectId: id,
        mimeType: 'application/pdf',
        size: bookFile.size,
      });
      const sign = signRes.data;
      const formData = new FormData();
      formData.append('file', bookFile);
      formData.append('api_key', sign.apiKey);
      formData.append('timestamp', String(sign.timestamp));
      formData.append('signature', sign.signature);
      formData.append('folder', sign.folder);
      formData.append('public_id', sign.publicId);
      formData.append('type', sign.type);

      const uploadRes = await axios.post(sign.uploadUrl, formData, {
        onUploadProgress: (evt) => {
          if (evt.total) setBookUploadProgress(Math.min(95, Math.round((evt.loaded / evt.total) * 100)));
        },
      });
      const uploadedPublicId = uploadRes.data?.public_id || sign.fullPublicId;
      await addBookMutation.mutateAsync({
        title: bookTitle.trim(),
        publicId: uploadedPublicId,
        fileName: bookFile.name,
      });
      toast({ tone: 'success', title: 'Book added' });
      setBookModalOpen(false);
      setBookTitle('');
      setBookFile(null);
      setBookUploadProgress(0);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not add book', message: err?.message });
    } finally {
      setBookUploading(false);
    }
  };

  const handleDeleteBook = async () => {
    if (!deleteBookTarget) return;
    try {
      await deleteBookMutation.mutateAsync(deleteBookTarget.id);
      toast({ tone: 'success', title: 'Book removed' });
      setDeleteBookTarget(null);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not remove book', message: err?.message });
    }
  };

  const hasDraft = Boolean(subject?.draft);
  const compareQuery = useCompareSyllabusQuery(id, {
    enabled: Boolean(
      hasDraft &&
      activeTab === 'compare' &&
      !confirmMutation.isPending &&
      !discardMutation.isPending
    ),
  });

  // Hydrate editor from server-persisted draft (survives refresh).
  useEffect(() => {
    if (!subject) return;
    setRevision(subject.revision ?? 0);
    if (!dirty) {
      if (subject.draft) {
        setDraftUnits(normalizeUnitsForState(subject.draft.units || []));
      } else {
        setDraftUnits([]);
        if (activeTab === 'draft' || activeTab === 'compare') {
          setActiveTab(subject.units?.length ? 'published' : 'draft');
        }
      }
    }
  }, [subject?.revision, subject?.draft?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const liveUnitOptions = useMemo(() => {
    const units = subject?.units || [];
    return [
      { value: '', label: 'Auto-match by name' },
      ...units.map((u) => ({
        value: u._id,
        label: `${u.title}${u.status === 'retired' ? ' (retired)' : ''}`,
      })),
    ];
  }, [subject?.units]);

  const liveTopicOptions = useMemo(() => {
    const list = [{ value: '', label: 'Auto-match by name' }];
    for (const u of subject?.units || []) {
      for (const t of u.topics || []) {
        list.push({
          value: t._id,
          label: `${u.title} → ${t.name}${t.status === 'retired' ? ' (retired)' : ''}`,
        });
      }
    }
    return list;
  }, [subject?.units]);

  const markChanged = (updater) => {
    setDraftUnits(updater);
    setDirty(true);
    setConflictMsg('');
  };

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setUploadState({ phase: 'error', progress: 0, error: 'Only PDF files are allowed.', code: 'INVALID_FILE_TYPE' });
      e.target.value = '';
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setUploadState({ phase: 'error', progress: 0, error: 'Syllabus PDF must be 10 MB or smaller.', code: 'FILE_TOO_LARGE' });
      e.target.value = '';
      return;
    }
    setSelectedFile(file);
    setUploadState({ phase: 'idle', progress: 0, error: '', code: '' });
  };

  const runUploadAndExtract = async (fileToUpload = selectedFile) => {
    if (!fileToUpload) return;
    try {
      setUploadState({ phase: 'signing', progress: 5, error: '', code: '' });
      const signRes = await apiClient.post('/uploads/sign', {
        purpose: 'syllabus_pdf',
        subjectId: id,
        mimeType: 'application/pdf',
        size: fileToUpload.size,
      });
      const sign = signRes.data;

      setUploadState({ phase: 'uploading', progress: 10, error: '', code: '' });
      const formData = new FormData();
      formData.append('file', fileToUpload);
      formData.append('api_key', sign.apiKey);
      formData.append('timestamp', String(sign.timestamp));
      formData.append('signature', sign.signature);
      formData.append('folder', sign.folder);
      formData.append('public_id', sign.publicId);
      formData.append('type', sign.type);

      const uploadRes = await axios.post(sign.uploadUrl, formData, {
        onUploadProgress: (evt) => {
          if (evt.total) {
            const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
            setUploadState((prev) => ({ ...prev, phase: 'uploading', progress: pct }));
          }
        },
      });

      const uploadedPublicId = uploadRes.data?.public_id || sign.fullPublicId;
      setUploadState({ phase: 'extracting', progress: 100, error: '', code: '' });

      const result = await extractMutation.mutateAsync({
        publicId: uploadedPublicId,
        fileName: fileToUpload.name,
      });

      setRevision(result.revision);
      setDraftUnits(normalizeUnitsForState(result.draft?.units || []));
      setDirty(false);
      setConflictMsg('');
      setActiveTab('draft');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadState({ phase: 'idle', progress: 0, error: '', code: '' });

      const status = result.draft?.extractionMeta?.matchStatus;
      if (status === 'missing_subject') {
        toast({
          tone: 'warning',
          title: 'Subject not found in PDF',
          message: 'See detected subjects below and upload another PDF or add units manually.',
        });
      } else if (status === 'multiple_subjects') {
        toast({
          tone: 'warning',
          title: 'Multiple subjects detected',
          message: 'Review the extracted draft carefully before confirming.',
        });
      } else {
        toast({
          tone: 'success',
          title: 'Syllabus draft extracted',
          message: 'Review units and topics, then confirm to publish.',
        });
      }
    } catch (err) {
      const code = err?.code || '';
      setUploadState({
        phase: 'error',
        progress: 0,
        error: err?.message || 'Upload or AI extraction failed.',
        code,
      });
    }
  };

  const startManualDraftFromLive = () => {
    const activeLive = (subject?.units || []).filter((u) => u.status !== 'retired');
    const initial =
      activeLive.length > 0
        ? activeLive.map((u, uIdx) => ({
            _id: u._id,
            localKey: u._id || `m_u_${uIdx}`,
            mappedFromId: u._id,
            title: u.title,
            printedHours: null,
            topics: (u.topics || [])
              .filter((t) => t.status !== 'retired')
              .map((t, tIdx) => ({
                _id: t._id,
                localKey: t._id || `m_t_${uIdx}_${tIdx}`,
                mappedFromId: t._id,
                name: t.name,
                estimatedClasses: t.estimatedClasses ?? 1,
                printedHours: null,
                isSuggestion: false,
              })),
          }))
        : [
            {
              _id: makeTempId(),
              localKey: `m_u_new_${Date.now()}`,
              mappedFromId: null,
              title: '',
              printedHours: null,
              topics: [],
            },
          ];
    setDraftUnits(initial);
    setDirty(true);
    setActiveTab('draft');
  };

  const handleSaveDraft = async () => {
    try {
      const result = await saveDraftMutation.mutateAsync({
        expectedRevision: revision,
        units: serializeUnitsForApi(draftUnits),
      });
      setRevision(result.revision);
      setDraftUnits(normalizeUnitsForState(result.draft?.units || []));
      setDirty(false);
      setConflictMsg('');
      toast({ tone: 'success', title: 'Draft saved' });
      return result.revision;
    } catch (err) {
      if (err?.code === 'REVISION_CONFLICT') {
        setConflictMsg(err.message);
      } else {
        toast({ tone: 'error', title: 'Could not save draft', message: err?.message });
      }
      throw err;
    }
  };

  const handleOpenCompare = async () => {
    if (dirty) {
      try {
        await handleSaveDraft();
      } catch {
        return;
      }
    }
    setActiveTab('compare');
  };

  const handleConfirmPublish = async () => {
    try {
      let currentRev = revision;
      if (dirty) {
        currentRev = await handleSaveDraft();
      }
      await confirmMutation.mutateAsync({ expectedRevision: currentRev });
      setDirty(false);
      setConfirmPublishOpen(false);
      setActiveTab('published');
      toast({ tone: 'success', title: 'Syllabus published' });
    } catch (err) {
      setConfirmPublishOpen(false);
      if (err?.code === 'REVISION_CONFLICT') {
        setConflictMsg(err.message);
      } else {
        toast({ tone: 'error', title: 'Cannot publish', message: err?.message });
      }
    }
  };

  const handleDiscardDraft = async () => {
    try {
      const res = await discardMutation.mutateAsync();
      setRevision(res.revision);
      setDraftUnits([]);
      setDirty(false);
      setConflictMsg('');
      setConfirmDiscardOpen(false);
      setActiveTab('published');
      toast({ tone: 'success', title: 'Draft discarded' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleReloadLatest = async () => {
    setDirty(false);
    setConflictMsg('');
    const res = await subjectQuery.refetch();
    const s = res.data;
    if (s) {
      setRevision(s.revision ?? 0);
      setDraftUnits(s.draft ? normalizeUnitsForState(s.draft.units || []) : []);
    }
  };

  // Unit & topic editing actions
  const addUnit = () => {
    markChanged((prev) => [
      ...prev,
      {
        _id: undefined,
        localKey: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mappedFromId: null,
        title: '',
        printedHours: null,
        topics: [],
      },
    ]);
  };

  const moveItem = (arr, index, delta) => {
    const next = [...arr];
    const target = index + delta;
    if (target < 0 || target >= next.length) return arr;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  };

  const addTopic = (uIdx) => {
    markChanged((prev) =>
      prev.map((u, idx) =>
        idx === uIdx
          ? {
              ...u,
              topics: [
                ...u.topics,
                {
                  _id: undefined,
                  localKey: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  mappedFromId: null,
                  name: '',
                  estimatedClasses: 1,
                  printedHours: null,
                  isSuggestion: false,
                },
              ],
            }
          : u
      )
    );
  };

  const executeMergeUnits = () => {
    if (!mergeUnitModal) return;
    const sourceIdx = mergeUnitModal.sourceIdx;
    const targetIdx = Number.parseInt(mergeUnitTargetIdx, 10);
    if (sourceIdx === targetIdx || !draftUnits[targetIdx]) return;

    markChanged((prev) => {
      const source = prev[sourceIdx];
      const target = prev[targetIdx];
      const existingNames = new Set(target.topics.map((t) => t.name.trim().toLowerCase()));
      const mergedTopics = [...target.topics];
      for (const t of source.topics) {
        const key = t.name.trim().toLowerCase();
        mergedTopics.push(
          existingNames.has(key)
            ? { ...t, name: `${t.name} (${source.title})`.slice(0, 200) }
            : t
        );
      }
      return prev
        .map((u, idx) => (idx === targetIdx ? { ...u, topics: mergedTopics } : u))
        .filter((_, idx) => idx !== sourceIdx);
    });
    setMergeUnitModal(null);
  };

  const executeSplitUnit = () => {
    if (!splitUnitModal || !splitUnitTitle.trim() || splitTopicKeys.length === 0) return;
    const { sourceIdx } = splitUnitModal;
    markChanged((prev) => {
      const source = prev[sourceIdx];
      const moving = source.topics.filter((t) => splitTopicKeys.includes(t.localKey));
      const remaining = source.topics.filter((t) => !splitTopicKeys.includes(t.localKey));
      const next = prev.map((u, idx) => (idx === sourceIdx ? { ...u, topics: remaining } : u));
      next.splice(sourceIdx + 1, 0, {
        _id: undefined,
        localKey: `u_split_${Date.now()}`,
        mappedFromId: null,
        title: splitUnitTitle.trim(),
        printedHours: null,
        topics: moving,
      });
      return next;
    });
    setSplitUnitModal(null);
  };

  const executeMergeTopics = () => {
    if (!mergeTopicsModal || mergeTopicKeys.length < 2 || !mergeTopicName.trim()) return;
    const { unitIdx } = mergeTopicsModal;
    markChanged((prev) =>
      prev.map((u, idx) => {
        if (idx !== unitIdx) return u;
        const selected = u.topics.filter((t) => mergeTopicKeys.includes(t.localKey));
        const primary = selected[0];
        const totalClasses = Math.min(
          100,
          Math.max(1, selected.reduce((sum, t) => sum + (Number(t.estimatedClasses) || 1), 0))
        );
        const mergedTopic = {
          ...primary,
          name: mergeTopicName.trim(),
          estimatedClasses: totalClasses,
          isSuggestion: false,
        };
        const firstIdx = u.topics.findIndex((t) => mergeTopicKeys.includes(t.localKey));
        const kept = u.topics.filter((t) => !mergeTopicKeys.includes(t.localKey));
        kept.splice(firstIdx, 0, mergedTopic);
        return { ...u, topics: kept };
      })
    );
    setMergeTopicsModal(null);
  };

  const executeSplitTopic = () => {
    if (!splitTopicModal) return;
    const { unitIdx, topicIdx } = splitTopicModal;
    const parts = splitTopicLines
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) return;

    markChanged((prev) =>
      prev.map((u, idx) => {
        if (idx !== unitIdx) return u;
        const orig = u.topics[topicIdx];
        const total = Math.max(parts.length, Number(orig.estimatedClasses) || parts.length);
        const base = Math.floor(total / parts.length);
        let rem = total - base * parts.length;
        const newTopics = parts.map((name, pIdx) => {
          const share = Math.max(1, Math.min(100, base + (rem > 0 ? 1 : 0)));
          if (rem > 0) rem -= 1;
          return {
            _id: pIdx === 0 ? orig._id : undefined,
            localKey: pIdx === 0 ? orig.localKey : `t_split_${Date.now()}_${pIdx}`,
            mappedFromId: pIdx === 0 ? orig.mappedFromId : null,
            name,
            estimatedClasses: share,
            printedHours: null,
            isSuggestion: false,
          };
        });
        const nextTopics = [...u.topics];
        nextTopics.splice(topicIdx, 1, ...newTopics);
        return { ...u, topics: nextTopics };
      })
    );
    setSplitTopicModal(null);
  };

  if (subjectQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-44 rounded-card" />
        <Skeleton className="h-64 rounded-card" />
      </div>
    );
  }

  if (subjectQuery.isError || !subject) {
    return (
      <ErrorState
        message={subjectQuery.error?.message || 'Subject not found.'}
        onRetry={() => subjectQuery.refetch()}
      />
    );
  }

  const extractionMeta = subject.draft?.extractionMeta;
  const activePublishedUnits = (subject.units || []).filter((u) => u.status !== 'retired');
  const retiredUnits = (subject.units || []).filter((u) => u.status === 'retired');
  const hasEmptyUnitInDraft = draftUnits.some((u) => !u.topics || u.topics.length === 0);
  const canConfirm = (hasDraft || dirty) && draftUnits.length > 0 && !hasEmptyUnitInDraft;

  const isBusyUploading = ['signing', 'uploading', 'extracting'].includes(uploadState.phase);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${subject.name} — Syllabus`}
        description={subject.course ? formatCourseLabel(subject.course) : ''}
        badge={
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="primary">v{subject.syllabus?.version ?? 0}</Badge>
            <Badge variant="neutral">Rev {revision}</Badge>
            {(hasDraft || dirty) && <Badge variant="accent">Draft</Badge>}
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/admin/academics"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Academics</span>
            </Link>
            <Button
              variant="secondary"
              leftIcon={BookOpen}
              onClick={() => {
                setBookTitle('');
                setBookFile(null);
                setBookUploadProgress(0);
                setBookModalOpen(true);
              }}
            >
              Add Book PDF
            </Button>
            {subject.syllabus?.file?.downloadUrl && (
              <a
                href={subject.syllabus.file.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 whitespace-nowrap"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>Published PDF</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        }
      />

      {conflictMsg && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-danger/40 bg-danger/10 p-4 text-sm text-danger">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{conflictMsg}</span>
          </div>
          <Button size="sm" variant="secondary" leftIcon={RefreshCw} onClick={handleReloadLatest}>
            Reload latest
          </Button>
        </div>
      )}

      {/* Subject Books section */}
      <Card
        title={`Subject Books (${subject.books?.length || 0})`}
        description="Full-subject textbooks and reference PDFs shared with authorized students, parents, and teachers."
        actions={
          <Button
            size="sm"
            variant="secondary"
            leftIcon={Plus}
            onClick={() => {
              setBookTitle('');
              setBookFile(null);
              setBookUploadProgress(0);
              setBookModalOpen(true);
            }}
          >
            Add Book
          </Button>
        }
      >
        {(subject.books || []).length === 0 ? (
          <p className="text-sm text-muted">No subject books attached yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {(subject.books || []).map((book) => (
              <li
                key={book.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <BookOpen className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text break-words">{book.title}</p>
                    <p className="text-xs text-muted">
                      {book.fileName}
                      {book.size > 0 ? ` · ${(book.size / (1024 * 1024)).toFixed(2)} MB` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={Download}
                    loading={openingFileKey === `book:${book.id}`}
                    onClick={() => handleOpenBookPdf(book.id)}
                  >
                    Open PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger hover:bg-danger/10"
                    leftIcon={Trash2}
                    onClick={() => setDeleteBookTarget(book)}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Upload & AI extraction card */}
      <Card
        title="Upload Syllabus PDF"
        description="PDF only, max 10 MB, stored privately. AI extracts a draft for this subject only — the published syllabus stays untouched until you confirm."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleFilePick}
              disabled={isBusyUploading}
              className="block w-full max-w-sm text-sm text-text file:mr-3 file:rounded-input file:border file:border-border file:bg-bg file:px-3 file:py-2 file:text-sm file:font-medium file:text-text hover:file:border-primary/50"
            />
            <Button
              leftIcon={Sparkles}
              loading={isBusyUploading}
              disabled={!selectedFile || isBusyUploading}
              onClick={() => runUploadAndExtract(selectedFile)}
            >
              Upload &amp; Extract Draft
            </Button>
            <Button
              variant="secondary"
              leftIcon={Plus}
              disabled={isBusyUploading}
              onClick={startManualDraftFromLive}
            >
              {subject.units?.length ? 'Edit Copy as Draft' : 'Enter Manually'}
            </Button>
          </div>

          {isBusyUploading && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>
                  {uploadState.phase === 'signing' && 'Preparing secure private upload...'}
                  {uploadState.phase === 'uploading' && `Uploading PDF... ${uploadState.progress}%`}
                  {uploadState.phase === 'extracting' && 'Extracting units and topics with Gemini AI...'}
                </span>
                <span>{uploadState.progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-bg border border-border">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${uploadState.progress}%` }}
                />
              </div>
            </div>
          )}

          {uploadState.phase === 'error' && (
            <div role="alert" className="rounded-input border border-danger/40 bg-danger/10 p-3.5 text-sm text-danger space-y-2">
              <p className="font-medium">{uploadState.error}</p>
              <div className="flex flex-wrap gap-2">
                {(uploadState.code === 'AI_UNAVAILABLE' || uploadState.code === 'AI_TIMEOUT') && selectedFile && (
                  <Button size="sm" variant="secondary" leftIcon={RefreshCw} onClick={() => runUploadAndExtract(selectedFile)}>
                    Retry Extraction
                  </Button>
                )}
                <Button size="sm" variant="secondary" leftIcon={Plus} onClick={startManualDraftFromLive}>
                  Enter Manually Instead
                </Button>
              </div>
            </div>
          )}

          {extractionMeta && extractionMeta.matchStatus !== 'manual' && (
            <div
              className={`rounded-input border p-3.5 text-sm space-y-1.5 ${
                extractionMeta.matchStatus === 'found'
                  ? 'border-primary/30 bg-primary/8 text-text'
                  : 'border-accent/40 bg-accent/10 text-text'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={extractionMeta.matchStatus === 'found' ? 'primary' : 'accent'}>
                  {extractionMeta.matchStatus === 'found' && 'Extracted'}
                  {extractionMeta.matchStatus === 'missing_subject' && 'Subject not found'}
                  {extractionMeta.matchStatus === 'multiple_subjects' && 'Multiple subjects found'}
                </Badge>
                {extractionMeta.model && (
                  <span className="text-xs text-muted">Model: {extractionMeta.model}</span>
                )}
                {subject.draft?.sourceFile?.downloadUrl && (
                  <a
                    href={subject.draft.sourceFile.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <Upload className="h-3 w-3" aria-hidden="true" />
                    Draft PDF
                  </a>
                )}
              </div>
              {extractionMeta.detectedSubjects?.length > 0 && (
                <p className="text-xs text-muted">
                  Subjects detected in PDF: <strong className="text-text">{extractionMeta.detectedSubjects.join(', ')}</strong>
                </p>
              )}
              {(extractionMeta.warnings || []).map((w, idx) => (
                <p key={idx} className="text-xs text-muted">{w}</p>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            ariaLabel="Syllabus views"
            value={activeTab}
            onChange={(val) => {
              if (val === 'compare') handleOpenCompare();
              else setActiveTab(val);
            }}
            items={[
              { value: 'draft', label: `Draft Editor${dirty ? ' *' : ''}` },
              { value: 'compare', label: 'Compare & Confirm', disabled: !hasDraft && !dirty },
              { value: 'published', label: `Published (v${subject.syllabus?.version ?? 0})` },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5">
          {/* DRAFT EDITOR */}
          {activeTab === 'draft' && (
            !hasDraft && !dirty ? (
              <EmptyState
                icon={Layers}
                title="No active draft"
                description="Upload a syllabus PDF above for AI extraction, or click Enter Manually to build the syllabus yourself."
                action={<Button size="sm" leftIcon={Plus} onClick={startManualDraftFromLive}>Start Manual Draft</Button>}
              />
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" leftIcon={Plus} onClick={addUnit}>
                      Add Unit
                    </Button>
                    <Button
                      size="sm"
                      leftIcon={Save}
                      loading={saveDraftMutation.isPending}
                      onClick={handleSaveDraft}
                    >
                      Save Draft
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={CheckCircle2}
                      disabled={!canConfirm}
                      onClick={handleOpenCompare}
                    >
                      Compare &amp; Confirm
                    </Button>
                  </div>
                  {hasDraft && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger hover:bg-danger/10"
                      leftIcon={Trash2}
                      onClick={() => setConfirmDiscardOpen(true)}
                    >
                      Discard Draft
                    </Button>
                  )}
                </div>

                {(draftUnits.length === 0 || hasEmptyUnitInDraft) && (
                  <p className="text-xs text-accent">
                    {draftUnits.length === 0
                      ? 'Add at least one unit before confirming.'
                      : 'Every unit must have at least one topic before confirming.'}
                  </p>
                )}

                <div className="space-y-4">
                  {draftUnits.map((unit, uIdx) => (
                    <div key={unit.localKey} className="rounded-card border border-border bg-bg/50 p-3.5 space-y-3">
                      <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
                        <Input
                          label={`Unit ${uIdx + 1} title`}
                          value={unit.title}
                          onChange={(e) =>
                            markChanged((prev) =>
                              prev.map((u, idx) =>
                                idx === uIdx ? { ...u, title: e.target.value } : u
                              )
                            )
                          }
                        />
                        {(subject.units?.length || 0) > 0 && (
                          <Select
                            label="Map to existing unit"
                            value={unit.mappedFromId || ''}
                            options={liveUnitOptions}
                            onChange={(e) =>
                              markChanged((prev) =>
                                prev.map((u, idx) =>
                                  idx === uIdx
                                    ? { ...u, mappedFromId: e.target.value || null }
                                    : u
                                )
                              )
                            }
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {unit.printedHours !== null && unit.printedHours !== undefined && (
                          <Badge variant="neutral">Printed: {unit.printedHours}h total</Badge>
                        )}
                        <Button size="sm" variant="ghost" aria-label="Move unit up" disabled={uIdx === 0} onClick={() => markChanged((p) => moveItem(p, uIdx, -1))}>
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button size="sm" variant="ghost" aria-label="Move unit down" disabled={uIdx === draftUnits.length - 1} onClick={() => markChanged((p) => moveItem(p, uIdx, 1))}>
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        {draftUnits.length > 1 && (
                          <Button
                            size="sm"
                            variant="secondary"
                            leftIcon={GitMerge}
                            onClick={() => {
                              const firstOther = draftUnits.findIndex((_, i) => i !== uIdx);
                              setMergeUnitTargetIdx(String(firstOther >= 0 ? firstOther : 0));
                              setMergeUnitModal({ sourceIdx: uIdx });
                            }}
                          >
                            Merge Unit
                          </Button>
                        )}
                        {unit.topics.length >= 2 && (
                          <Button
                            size="sm"
                            variant="secondary"
                            leftIcon={Scissors}
                            onClick={() => {
                              setSplitUnitTitle(`${unit.title} (Part 2)`.slice(0, 200));
                              setSplitTopicKeys([unit.topics[unit.topics.length - 1].localKey]);
                              setSplitUnitModal({ sourceIdx: uIdx });
                            }}
                          >
                            Split Unit
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger hover:bg-danger/10"
                          leftIcon={Trash2}
                          onClick={() =>
                            markChanged((prev) => prev.filter((_, idx) => idx !== uIdx))
                          }
                        >
                          Remove
                        </Button>
                      </div>

                      <div className="space-y-2 border-t border-border pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                            Topics ({unit.topics.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {unit.topics.length >= 2 && (
                              <Button
                                size="sm"
                                variant="ghost"
                                leftIcon={GitMerge}
                                onClick={() => {
                                  const firstTwo = unit.topics.slice(0, 2).map((t) => t.localKey);
                                  setMergeTopicKeys(firstTwo);
                                  setMergeTopicName(unit.topics[0].name);
                                  setMergeTopicsModal({ unitIdx: uIdx });
                                }}
                              >
                                Merge Topics
                              </Button>
                            )}
                            <Button size="sm" variant="secondary" leftIcon={Plus} onClick={() => addTopic(uIdx)}>
                              Add Topic
                            </Button>
                          </div>
                        </div>

                        {unit.topics.map((topic, tIdx) => (
                          <div key={topic.localKey} className="rounded-input border border-border bg-surface p-2.5 space-y-2">
                            <div className="grid gap-2 sm:grid-cols-[1fr_110px_200px]">
                              <Input
                                aria-label={`Unit ${uIdx + 1} topic ${tIdx + 1}`}
                                value={topic.name}
                                placeholder="Topic name"
                                onChange={(e) =>
                                  markChanged((prev) =>
                                    prev.map((u, idx) =>
                                      idx === uIdx
                                        ? {
                                            ...u,
                                            topics: u.topics.map((t, ti) =>
                                              ti === tIdx ? { ...t, name: e.target.value } : t
                                            ),
                                          }
                                        : u
                                    )
                                  )
                                }
                              />
                              <Input
                                aria-label="Estimated classes"
                                type="number"
                                min={1}
                                max={100}
                                value={topic.estimatedClasses}
                                onChange={(e) =>
                                  markChanged((prev) =>
                                    prev.map((u, idx) =>
                                      idx === uIdx
                                        ? {
                                            ...u,
                                            topics: u.topics.map((t, ti) =>
                                              ti === tIdx
                                                ? { ...t, estimatedClasses: e.target.value, isSuggestion: false }
                                                : t
                                            ),
                                          }
                                        : u
                                    )
                                  )
                                }
                              />
                              {(subject.units?.length || 0) > 0 && (
                                <Select
                                  aria-label="Map to existing topic"
                                  value={topic.mappedFromId || ''}
                                  options={liveTopicOptions}
                                  onChange={(e) =>
                                    markChanged((prev) =>
                                      prev.map((u, idx) =>
                                        idx === uIdx
                                          ? {
                                              ...u,
                                              topics: u.topics.map((t, ti) =>
                                                ti === tIdx
                                                  ? { ...t, mappedFromId: e.target.value || null }
                                                  : t
                                              ),
                                            }
                                          : u
                                      )
                                    )
                                  }
                                />
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {topic.isSuggestion && (
                                  <Badge variant="accent">AI Suggestion</Badge>
                                )}
                                {topic.printedHours !== null && topic.printedHours !== undefined && (
                                  <span className="text-muted">~{topic.printedHours}h share</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <Button size="sm" variant="ghost" aria-label="Move topic up" disabled={tIdx === 0} onClick={() => markChanged((p) => p.map((u, i) => (i === uIdx ? { ...u, topics: moveItem(u.topics, tIdx, -1) } : u)))}>
                                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                                <Button size="sm" variant="ghost" aria-label="Move topic down" disabled={tIdx === unit.topics.length - 1} onClick={() => markChanged((p) => p.map((u, i) => (i === uIdx ? { ...u, topics: moveItem(u.topics, tIdx, 1) } : u)))}>
                                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label="Split topic"
                                  onClick={() => {
                                    setSplitTopicLines(`${topic.name} — Part 1\n${topic.name} — Part 2`);
                                    setSplitTopicModal({ unitIdx: uIdx, topicIdx: tIdx });
                                  }}
                                >
                                  <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-danger hover:bg-danger/10"
                                  aria-label="Delete topic"
                                  onClick={() =>
                                    markChanged((prev) =>
                                      prev.map((u, idx) =>
                                        idx === uIdx
                                          ? { ...u, topics: u.topics.filter((_, ti) => ti !== tIdx) }
                                          : u
                                      )
                                    )
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}

          {/* COMPARE & CONFIRM */}
          {activeTab === 'compare' && (
            compareQuery.isPending ? (
              <Skeleton lines={5} />
            ) : compareQuery.isError ? (
              <ErrorState message={compareQuery.error?.message} onRetry={() => compareQuery.refetch()} />
            ) : (
              <div className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-input border border-border bg-bg p-3">
                    <p className="text-xs text-muted">Added</p>
                    <p className="text-xl font-bold text-success">{compareQuery.data.diff.added.length}</p>
                  </div>
                  <div className="rounded-input border border-border bg-bg p-3">
                    <p className="text-xs text-muted">Changed</p>
                    <p className="text-xl font-bold text-primary">{compareQuery.data.diff.changed.length}</p>
                  </div>
                  <div className="rounded-input border border-border bg-bg p-3">
                    <p className="text-xs text-muted">Reactivated</p>
                    <p className="text-xl font-bold text-accent">{compareQuery.data.diff.reactivated.length}</p>
                  </div>
                  <div className="rounded-input border border-border bg-bg p-3">
                    <p className="text-xs text-muted">Removed</p>
                    <p className="text-xl font-bold text-danger">{compareQuery.data.diff.removed.length}</p>
                  </div>
                </div>

                {/* Affected batches */}
                <div className="rounded-input border border-border bg-bg p-3.5 space-y-2">
                  <p className="text-sm font-semibold text-text">
                    Affected Active Batches ({compareQuery.data.affectedBatches.length})
                  </p>
                  {compareQuery.data.affectedBatches.length === 0 ? (
                    <p className="text-xs text-muted">No active batches currently teach this subject.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {compareQuery.data.affectedBatches.map((b) => (
                        <Badge key={b.id} variant="neutral">
                          {b.name} ({b.academicYear}) · {b.activeCount}/{b.capacity}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                {compareQuery.data.diff.added.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-sm font-semibold text-success">Added</h4>
                    <ul className="space-y-1 text-sm">
                      {compareQuery.data.diff.added.map((a, i) => (
                        <li key={i} className="rounded-input bg-success/8 px-3 py-1.5 text-text">
                          + [{a.kind}] {a.kind === 'unit' ? a.title : `${a.unitTitle} → ${a.name} (${a.estimatedClasses} classes)`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {compareQuery.data.diff.changed.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-sm font-semibold text-primary">Changed</h4>
                    <ul className="space-y-1 text-sm">
                      {compareQuery.data.diff.changed.map((c, i) => (
                        <li key={i} className="rounded-input bg-primary/8 px-3 py-1.5 text-text">
                          {c.kind === 'unit'
                            ? `Unit: "${c.from}" → "${c.to}"`
                            : `Topic: "${c.fromName}" (${c.fromEstimatedClasses}c) → "${c.toName}" (${c.toEstimatedClasses}c)`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {compareQuery.data.diff.reactivated.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-sm font-semibold text-accent">Reactivated (same ID kept)</h4>
                    <ul className="space-y-1 text-sm">
                      {compareQuery.data.diff.reactivated.map((r, i) => (
                        <li key={i} className="rounded-input bg-accent/10 px-3 py-1.5 text-text">
                          [{r.kind}] {r.kind === 'unit' ? r.title : `${r.unitTitle} → ${r.name}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {compareQuery.data.diff.removed.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-sm font-semibold text-danger">Removed</h4>
                    <ul className="space-y-1 text-sm">
                      {compareQuery.data.diff.removed.map((r, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-input bg-danger/8 px-3 py-1.5 text-text">
                          <span>[{r.kind}] {r.kind === 'unit' ? r.title : `${r.unitTitle} → ${r.name}`}</span>
                          <Badge variant={r.action === 'retire' ? 'accent' : 'danger'}>
                            {r.action === 'retire' ? 'Will retire (in use)' : 'Will delete (unused)'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
                  <Button variant="secondary" onClick={() => setActiveTab('draft')}>
                    Back to Editor
                  </Button>
                  <Button
                    leftIcon={CheckCircle2}
                    disabled={!canConfirm}
                    loading={confirmMutation.isPending}
                    onClick={() => setConfirmPublishOpen(true)}
                  >
                    Confirm &amp; Publish Syllabus
                  </Button>
                </div>
              </div>
            )
          )}

          {/* PUBLISHED VIEW */}
          {activeTab === 'published' && (
            activePublishedUnits.length === 0 ? (
              <EmptyState
                icon={Layers}
                title="No syllabus published yet"
                description="Upload a PDF or start a manual draft to publish the curriculum."
              />
            ) : (
              <div className="space-y-4">
                {activePublishedUnits.map((unit, uIdx) => (
                  <div key={unit._id} className="rounded-input border border-border bg-bg/50 p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-heading text-sm font-semibold text-text">
                        Unit {uIdx + 1}: {unit.title}
                      </p>
                      {unit.hasFile && (
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={FileText}
                          loading={openingFileKey === `unit:${unit._id}`}
                          onClick={() => handleOpenUnitPdf(unit._id)}
                        >
                          Unit PDF
                        </Button>
                      )}
                    </div>
                    <ul className="space-y-1.5">
                      {(unit.topics || []).map((t, tIdx) => (
                        <li key={t._id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span className={t.status === 'retired' ? 'text-muted line-through' : 'text-text'}>
                            {uIdx + 1}.{tIdx + 1} {t.name}
                          </span>
                          <div className="flex gap-1.5">
                            {t.status === 'retired' && <Badge variant="neutral">Retired</Badge>}
                            <Badge variant="neutral">{t.estimatedClasses}c</Badge>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}

                {retiredUnits.length > 0 && (
                  <div className="pt-2 border-t border-border space-y-2">
                    <p className="text-xs font-semibold text-muted uppercase">Retired Units (kept for history)</p>
                    {retiredUnits.map((u) => (
                      <div key={u._id} className="rounded-input border border-border bg-bg p-3 text-sm text-muted">
                        <span className="line-through">{u.title}</span> ({u.topics.length} topics)
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </Card>

      {/* Modals */}
      <Modal
        open={confirmPublishOpen}
        onClose={() => setConfirmPublishOpen(false)}
        title="Publish syllabus?"
        description="This publishes the draft as the new active syllabus version. Matched items keep their IDs; unused removed items are deleted and in-use items are retired."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmPublishOpen(false)}>Cancel</Button>
            <Button loading={confirmMutation.isPending} onClick={handleConfirmPublish}>Publish</Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Units: <strong className="text-text">{draftUnits.length}</strong> · Topics:{' '}
          <strong className="text-text">{draftUnits.reduce((s, u) => s + u.topics.length, 0)}</strong>
        </p>
      </Modal>

      <Modal
        open={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        title="Discard draft?"
        description="The draft and its unconfirmed PDF file will be permanently deleted. The published syllabus will not change."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDiscardOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={discardMutation.isPending} onClick={handleDiscardDraft}>Discard</Button>
          </>
        }
      />

      <Modal
        open={Boolean(mergeUnitModal)}
        onClose={() => setMergeUnitModal(null)}
        title="Merge unit into another unit"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMergeUnitModal(null)}>Cancel</Button>
            <Button onClick={executeMergeUnits}>Merge</Button>
          </>
        }
      >
        <Select
          label="Target unit"
          value={mergeUnitTargetIdx}
          onChange={(e) => setMergeUnitTargetIdx(e.target.value)}
          options={draftUnits
            .map((u, idx) => ({ value: String(idx), label: `Unit ${idx + 1}: ${u.title || 'Untitled'}` }))
            .filter((o) => Number(o.value) !== mergeUnitModal?.sourceIdx)}
        />
      </Modal>

      <Modal
        open={Boolean(splitUnitModal)}
        onClose={() => setSplitUnitModal(null)}
        title="Split unit"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSplitUnitModal(null)}>Cancel</Button>
            <Button onClick={executeSplitUnit} disabled={!splitUnitTitle.trim() || splitTopicKeys.length === 0}>Split</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="New unit title" value={splitUnitTitle} onChange={(e) => setSplitUnitTitle(e.target.value)} />
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted">Select topics to move:</p>
            {(draftUnits[splitUnitModal?.sourceIdx]?.topics || []).map((t) => (
              <label key={t.localKey} className="flex items-center gap-2 text-sm text-text cursor-pointer">
                <input
                  type="checkbox"
                  checked={splitTopicKeys.includes(t.localKey)}
                  onChange={(e) =>
                    setSplitTopicKeys((prev) =>
                      e.target.checked ? [...prev, t.localKey] : prev.filter((k) => k !== t.localKey)
                    )
                  }
                />
                <span>{t.name}</span>
              </label>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(mergeTopicsModal)}
        onClose={() => setMergeTopicsModal(null)}
        title="Merge topics"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMergeTopicsModal(null)}>Cancel</Button>
            <Button onClick={executeMergeTopics} disabled={mergeTopicKeys.length < 2 || !mergeTopicName.trim()}>Merge</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="Merged topic name" value={mergeTopicName} onChange={(e) => setMergeTopicName(e.target.value)} />
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted">Select 2 or more topics:</p>
            {(draftUnits[mergeTopicsModal?.unitIdx]?.topics || []).map((t) => (
              <label key={t.localKey} className="flex items-center gap-2 text-sm text-text cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeTopicKeys.includes(t.localKey)}
                  onChange={(e) =>
                    setMergeTopicKeys((prev) =>
                      e.target.checked ? [...prev, t.localKey] : prev.filter((k) => k !== t.localKey)
                    )
                  }
                />
                <span>{t.name} ({t.estimatedClasses}c)</span>
              </label>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(splitTopicModal)}
        onClose={() => setSplitTopicModal(null)}
        title="Split topic"
        description="Enter one topic per line (at least 2 lines)."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSplitTopicModal(null)}>Cancel</Button>
            <Button onClick={executeSplitTopic}>Split Topic</Button>
          </>
        }
      >
        <textarea
          rows={4}
          value={splitTopicLines}
          onChange={(e) => setSplitTopicLines(e.target.value)}
          className="w-full rounded-input border border-border bg-bg px-3 py-2 text-sm text-text focus:border-primary focus:outline-none"
        />
      </Modal>

      <Modal
        open={bookModalOpen}
        onClose={() => !bookUploading && setBookModalOpen(false)}
        title="Add Subject Book PDF"
        description="Upload a private PDF textbook (max 10 MB) linked to this subject."
        footer={
          <>
            <Button variant="secondary" disabled={bookUploading} onClick={() => setBookModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-book-form"
              loading={bookUploading || addBookMutation.isPending}
              disabled={!bookTitle.trim() || !bookFile}
            >
              Upload Book
            </Button>
          </>
        }
      >
        <form id="add-book-form" onSubmit={handleAddBook} className="space-y-4">
          <Input
            label="Book title"
            required
            placeholder="e.g. Mathematics Textbook"
            value={bookTitle}
            onChange={(e) => setBookTitle(e.target.value)}
          />
          <div className="space-y-1.5">
            <label htmlFor="book-pdf-file" className="block text-sm font-medium text-text">
              PDF File (max 10 MB)
            </label>
            <input
              id="book-pdf-file"
              type="file"
              accept="application/pdf,.pdf"
              required
              disabled={bookUploading}
              onChange={(e) => setBookFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-text file:mr-3 file:rounded-input file:border file:border-border file:bg-bg file:px-3 file:py-2 file:text-sm file:font-medium file:text-text hover:file:border-primary/50"
            />
          </div>
          {bookUploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-muted">
                <span>Uploading PDF...</span>
                <span>{bookUploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full border border-border bg-bg">
                <div className="h-full bg-primary transition-all" style={{ width: `${bookUploadProgress}%` }} />
              </div>
            </div>
          )}
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteBookTarget)}
        onClose={() => setDeleteBookTarget(null)}
        title="Remove subject book?"
        description="The book will be detached from this subject and its PDF deleted."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteBookTarget(null)}>Cancel</Button>
            <Button variant="danger" loading={deleteBookMutation.isPending} onClick={handleDeleteBook}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Book: <strong className="text-text">{deleteBookTarget?.title}</strong>
        </p>
      </Modal>
    </div>
  );
}
