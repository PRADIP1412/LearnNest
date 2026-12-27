import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  ArrowRightLeft,
  GraduationCap,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  UserMinus,
  UserPlus,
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
  Table,
  Tabs,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useUsersQuery } from '../../users/api/useUsers.js';
import {
  useBatchesQuery,
  useBatchQuery,
  useCloseEnrollmentMutation,
  useCreateEnrollmentMutation,
  useEnrollmentsQuery,
  useMoveEnrollmentMutation,
  useUpdateBatchMutation,
} from '../api/useAcademics.js';
import { BatchTimetablePanel } from '../../schedule/components/BatchTimetablePanel.jsx';
import { BatchLecturesPanel } from '../../schedule/components/BatchLecturesPanel.jsx';
import { BatchProgressPanel } from '../../schedule/components/BatchProgressPanel.jsx';
import { EnrollmentFeeImpactBox } from '../../fees/components/EnrollmentFeeImpactBox.jsx';

const DETAIL_TABS = [
  { value: 'students', label: 'Students' },
  { value: 'teaching', label: 'Teaching' },
  { value: 'timetable', label: 'Timetable' },
  { value: 'lectures', label: 'Lectures' },
  { value: 'progress', label: 'Progress & Forecast' },
  { value: 'history', label: 'History' },
];

export default function BatchDetailPage() {
  const { id } = useParams();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('students');

  const batchQuery = useBatchQuery(id);
  const updateBatch = useUpdateBatchMutation(id);
  const createEnrollment = useCreateEnrollmentMutation();
  const moveEnrollment = useMoveEnrollmentMutation();
  const closeEnrollment = useCloseEnrollmentMutation();

  const teachersQuery = useUsersQuery({ role: 'teacher', status: 'active', limit: 100 });
  const studentsListQuery = useUsersQuery({ role: 'student', status: 'active', limit: 100 });
  const allBatchesQuery = useBatchesQuery({ status: 'active', limit: 500 });
  const historyQuery = useEnrollmentsQuery(
    { batchId: id, limit: 50 },
    { enabled: activeTab === 'history' }
  );

  const batch = batchQuery.data;

  // Edit batch settings
  const [batchName, setBatchName] = useState('');
  const [capacity, setCapacity] = useState('');
  const [teachingRows, setTeachingRows] = useState([]);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);

  // Enroll modal
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollStudentId, setEnrollStudentId] = useState('');
  const [enrollConcession, setEnrollConcession] = useState('0');
  const [enrollSubjectIds, setEnrollSubjectIds] = useState([]);

  // Move (transfer/promote) modal
  const [moveModal, setMoveModal] = useState(null); // { mode: 'transfer'|'promote', student }
  const [targetBatchId, setTargetBatchId] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [moveConcession, setMoveConcession] = useState('');
  const [moveSubjectIds, setMoveSubjectIds] = useState([]);
  const [needsConcessionConfirm, setNeedsConcessionConfirm] = useState(false);
  const [needsSubjectsChoice, setNeedsSubjectsChoice] = useState(false);

  // Withdraw modal
  const [withdrawTarget, setWithdrawTarget] = useState(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  useEffect(() => {
    if (batch) {
      setBatchName(batch.name);
      setCapacity(String(batch.capacity));
      setTeachingRows(
        (batch.teaching || []).map((t) => ({
          subjectId: t.subjectId,
          teacherId: t.teacherId,
        }))
      );
    }
  }, [batch]);

  if (batchQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (batchQuery.isError || !batch) {
    return <ErrorState message={batchQuery.error?.message || 'Batch not found.'} onRetry={() => batchQuery.refetch()} />;
  }

  const courseSubjects = batch.courseSubjects || [];
  const teachers = teachersQuery.data?.users || [];
  const allStudents = studentsListQuery.data?.users || [];
  const allActiveBatches = (allBatchesQuery.data?.batches || []).filter(
    (b) => b.id !== batch.id
  );
  const targetBatch = allActiveBatches.find((b) => b.id === targetBatchId) || null;

  const handleSaveBatchSettings = async (e) => {
    e.preventDefault();
    try {
      await updateBatch.mutateAsync({
        name: batchName.trim(),
        capacity: Number(capacity),
      });
      toast({ tone: 'success', title: 'Batch updated' });
    } catch (err) {
      toast({ tone: 'error', title: 'Update failed', message: err?.message });
    }
  };

  const handleToggleArchive = async () => {
    const nextStatus = batch.status === 'active' ? 'archived' : 'active';
    try {
      await updateBatch.mutateAsync({ status: nextStatus });
      setArchiveModalOpen(false);
      toast({ tone: 'success', title: nextStatus === 'archived' ? 'Batch archived' : 'Batch restored' });
    } catch (err) {
      toast({ tone: 'error', title: 'Action blocked', message: err?.message });
    }
  };

  const handleSaveTeaching = async () => {
    try {
      const cleanTeaching = teachingRows.filter((r) => r.subjectId && r.teacherId);
      await updateBatch.mutateAsync({ teaching: cleanTeaching });
      toast({ tone: 'success', title: 'Teaching assignments saved' });
    } catch (err) {
      toast({ tone: 'error', title: 'Save failed', message: err?.message });
    }
  };

  const handleEnroll = async (e) => {
    e.preventDefault();
    try {
      await createEnrollment.mutateAsync({
        studentId: enrollStudentId,
        batchId: batch.id,
        concessionPercent: Number(enrollConcession) || 0,
        subjectIds: enrollSubjectIds,
      });
      setEnrollOpen(false);
      setEnrollStudentId('');
      setEnrollConcession('0');
      setEnrollSubjectIds([]);
      toast({ tone: 'success', title: 'Student enrolled' });
    } catch (err) {
      toast({ tone: 'error', title: 'Enrollment failed', message: err?.message });
    }
  };

  const openMoveModal = (mode, student) => {
    const eligible = allActiveBatches.filter((b) =>
      mode === 'transfer'
        ? b.academicYear === batch.academicYear
        : Number(b.academicYear.split('-')[0]) > Number(batch.academicYear.split('-')[0])
    );
    setMoveModal({ mode, student });
    setTargetBatchId(eligible[0]?.id || '');
    setMoveReason('');
    setMoveConcession(
      student.concessionPercent > 0 ? '' : '0'
    );
    setMoveSubjectIds([]);
    setNeedsConcessionConfirm(student.concessionPercent > 0);
    setNeedsSubjectsChoice(false);
  };

  const handleMoveSubmit = async (e) => {
    e.preventDefault();
    if (!moveModal) return;

    const payload = {
      id: moveModal.student.enrollmentId,
      mode: moveModal.mode,
      targetBatchId,
      reason: moveReason.trim() || undefined,
    };

    if (moveConcession !== '') {
      payload.concessionPercent = Number(moveConcession);
    }
    if (needsSubjectsChoice || moveSubjectIds.length > 0) {
      payload.subjectIds = moveSubjectIds;
    }

    try {
      await moveEnrollment.mutateAsync(payload);
      setMoveModal(null);
      toast({
        tone: 'success',
        title: moveModal.mode === 'transfer' ? 'Student transferred' : 'Student promoted',
      });
    } catch (err) {
      if (err?.code === 'CONCESSION_DECISION_REQUIRED') {
        setNeedsConcessionConfirm(true);
      } else if (err?.code === 'SUBJECTS_REQUIRED_FOR_TARGET') {
        setNeedsSubjectsChoice(true);
      }
      toast({ tone: 'error', title: 'Move failed', message: err?.message });
    }
  };

  const handleWithdraw = async (e) => {
    e.preventDefault();
    if (!withdrawTarget) return;
    try {
      await closeEnrollment.mutateAsync({
        id: withdrawTarget.enrollmentId,
        reason: withdrawReason.trim(),
      });
      setWithdrawTarget(null);
      setWithdrawReason('');
      toast({ tone: 'info', title: 'Student withdrawn' });
    } catch (err) {
      toast({ tone: 'error', title: 'Withdraw failed', message: err?.message });
    }
  };

  const studentColumns = [
    {
      key: 'name',
      label: 'Student',
      render: (s) => (
        <div>
          <Link
            to={`/admin/users/${s.studentId}`}
            className="font-semibold text-primary hover:underline"
          >
            {s.name}
          </Link>
          <p className="text-xs text-muted">{s.admissionNo || s.username}</p>
        </div>
      ),
    },
    {
      key: 'concession',
      label: 'Concession',
      render: (s) => (s.concessionPercent > 0 ? `${s.concessionPercent}%` : '—'),
    },
    {
      key: 'subjects',
      label: 'Subjects',
      render: (s) =>
        s.subjectIds?.length ? `${s.subjectIds.length} selected` : 'All subjects',
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            leftIcon={ArrowRightLeft}
            onClick={() => openMoveModal('transfer', s)}
          >
            Transfer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={GraduationCap}
            onClick={() => openMoveModal('promote', s)}
          >
            Promote
          </Button>
          <Button
            size="sm"
            variant="ghost"
            leftIcon={UserMinus}
            className="text-danger hover:bg-danger/10"
            onClick={() => {
              setWithdrawReason('');
              setWithdrawTarget(s);
            }}
          >
            Withdraw
          </Button>
        </div>
      ),
    },
  ];

  const historyColumns = [
    {
      key: 'student',
      label: 'Student',
      render: (h) => h.student?.name || h.studentId,
    },
    {
      key: 'status',
      label: 'Status',
      render: (h) => (
        <Badge
          variant={
            h.status === 'active'
              ? 'success'
              : h.status === 'promoted'
                ? 'primary'
                : h.status === 'transferred'
                  ? 'accent'
                  : 'danger'
          }
        >
          {h.status}
        </Badge>
      ),
    },
    { key: 'from', label: 'From' },
    { key: 'to', label: 'To', render: (h) => h.to || '—' },
    { key: 'reason', label: 'Reason', render: (h) => h.reason || '—' },
  ];

  const eligibleMoveBatches = moveModal
    ? allActiveBatches.filter((b) =>
        moveModal.mode === 'transfer'
          ? b.academicYear === batch.academicYear
          : Number(b.academicYear.split('-')[0]) > Number(batch.academicYear.split('-')[0])
      )
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={batch.name}
        description={`${batch.course?.name || ''}${batch.course?.stream ? ` · ${batch.course.stream}` : ''} · ${batch.academicYear} · ${batch.activeCount}/${batch.capacity} seats`}
        badge={
          <Badge variant={batch.status === 'active' ? 'success' : 'neutral'}>
            {batch.status === 'active' ? 'Active' : 'Archived'}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/admin/batches"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Batches</span>
            </Link>
            <Button
              size="sm"
              variant={batch.status === 'active' ? 'ghost' : 'primary'}
              leftIcon={batch.status === 'active' ? Archive : RotateCcw}
              className={batch.status === 'active' ? 'text-danger hover:bg-danger/10' : ''}
              onClick={() => setArchiveModalOpen(true)}
            >
              {batch.status === 'active' ? 'Archive' : 'Restore'}
            </Button>
          </div>
        }
      />

      {/* Settings card */}
      <Card
        title="Batch Settings"
        description={
          batch.hasEnrollmentHistory
            ? 'Course and academic year are locked because students have been enrolled in this batch.'
            : 'Capacity cannot drop below current active student count.'
        }
      >
        <form onSubmit={handleSaveBatchSettings} className="grid gap-4 sm:grid-cols-[1fr_160px_auto] sm:items-end">
          <Input
            label="Batch name"
            required
            value={batchName}
            onChange={(e) => setBatchName(e.target.value)}
          />
          <Input
            label="Capacity"
            type="number"
            min={Math.max(1, batch.activeCount)}
            required
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
          <Button type="submit" leftIcon={Save} loading={updateBatch.isPending}>
            Save
          </Button>
        </form>
      </Card>

      <Card padding="none">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 sm:px-5">
          <Tabs
            items={DETAIL_TABS}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="Batch detail tabs"
          />
          {activeTab === 'students' && batch.status === 'active' && (
            <Button
              size="sm"
              leftIcon={UserPlus}
              className="mb-2"
              disabled={batch.activeCount >= batch.capacity}
              onClick={() => {
                setEnrollStudentId(allStudents[0]?.id || '');
                setEnrollOpen(true);
              }}
            >
              Enroll Student
            </Button>
          )}
        </div>

        <div className="p-4 sm:p-5">
          {activeTab === 'students' &&
            ((batch.students || []).length === 0 ? (
              <EmptyState
                icon={UserPlus}
                title="No students enrolled"
                description="Enroll an active student into this batch to fill available seats."
              />
            ) : (
              <Table
                caption="Enrolled students"
                columns={studentColumns}
                rows={batch.students}
                rowKey={(s) => s.enrollmentId}
              />
            ))}

          {activeTab === 'teaching' && (
            <div className="space-y-4">
              <p className="text-sm text-muted">
                Assign one active, qualified teacher per subject. Add subjects to a teacher's profile first if they do not pass validation.
              </p>

              {teachingRows.map((row, idx) => (
                <div key={idx} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <Select
                    label={idx === 0 ? 'Subject' : undefined}
                    aria-label="Subject"
                    value={row.subjectId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTeachingRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, subjectId: val } : r))
                      );
                    }}
                    options={[
                      { value: '', label: 'Select subject' },
                      ...courseSubjects.map((s) => ({ value: s.id, label: s.name })),
                    ]}
                  />
                  <Select
                    label={idx === 0 ? 'Teacher' : undefined}
                    aria-label="Teacher"
                    value={row.teacherId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTeachingRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, teacherId: val } : r))
                      );
                    }}
                    options={[
                      { value: '', label: 'Select teacher' },
                      ...teachers.map((t) => ({
                        value: t.id,
                        label: `${t.name} (@${t.username})`,
                      })),
                    ]}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Remove assignment"
                    className="text-danger hover:bg-danger/10 h-10"
                    onClick={() => setTeachingRows((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={Plus}
                  onClick={() =>
                    setTeachingRows((prev) => [...prev, { subjectId: '', teacherId: '' }])
                  }
                >
                  Add Subject Teacher
                </Button>
                <Button size="sm" leftIcon={Save} loading={updateBatch.isPending} onClick={handleSaveTeaching}>
                  Save Teaching
                </Button>
              </div>
            </div>
          )}

          {activeTab === 'timetable' && (
            <BatchTimetablePanel batch={batch} onReload={() => batchQuery.refetch()} />
          )}

          {activeTab === 'lectures' && (
            <BatchLecturesPanel batch={batch} />
          )}

          {activeTab === 'progress' && (
            <BatchProgressPanel batchId={batch.id} batch={batch} isAdmin isStaff />
          )}

          {activeTab === 'history' &&
            (historyQuery.isPending ? (
              <Skeleton lines={4} />
            ) : historyQuery.isError ? (
              <ErrorState message={historyQuery.error?.message} onRetry={() => historyQuery.refetch()} />
            ) : (historyQuery.data?.enrollments || []).length === 0 ? (
              <EmptyState title="No enrollment history" description="Past and active enrollments appear here." />
            ) : (
              <Table caption="Enrollment history" columns={historyColumns} rows={historyQuery.data.enrollments} />
            ))}
        </div>
      </Card>

      {/* Enroll student modal */}
      <Modal
        open={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        title="Enroll Student"
        description={`Available seats: ${Math.max(0, batch.capacity - batch.activeCount)}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEnrollOpen(false)}>Cancel</Button>
            <Button type="submit" form="enroll-form" loading={createEnrollment.isPending}>
              Enroll
            </Button>
          </>
        }
      >
        <form id="enroll-form" onSubmit={handleEnroll} className="space-y-4">
          <Select
            label="Student"
            required
            value={enrollStudentId}
            onChange={(e) => setEnrollStudentId(e.target.value)}
            options={[
              { value: '', label: 'Select student' },
              ...allStudents.map((s) => ({
                value: s.id,
                label: `${s.name} (${s.admissionNo || s.username})`,
              })),
            ]}
          />
          <Input
            label="Concession (%)"
            type="number"
            min={0}
            max={100}
            value={enrollConcession}
            onChange={(e) => setEnrollConcession(e.target.value)}
          />
          {courseSubjects.length > 0 && (
            <fieldset className="space-y-2 rounded-input border border-border bg-bg/50 p-3">
              <legend className="px-1 text-xs font-semibold text-muted">
                Subjects (leave all unchecked for all subjects)
              </legend>
              <div className="flex flex-wrap gap-3">
                {courseSubjects.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm text-text cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={enrollSubjectIds.includes(s.id)}
                      onChange={(e) => {
                        setEnrollSubjectIds((prev) =>
                          e.target.checked ? [...prev, s.id] : prev.filter((idVal) => idVal !== s.id)
                        );
                      }}
                    />
                    <span>{s.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </form>
      </Modal>

      {/* Transfer / Promote modal */}
      <Modal
        open={Boolean(moveModal)}
        onClose={() => setMoveModal(null)}
        title={moveModal?.mode === 'transfer' ? 'Transfer Student' : 'Promote Student'}
        description={
          moveModal?.mode === 'transfer'
            ? `Choose another batch in ${batch.academicYear}.`
            : `Choose a batch in a later academic year than ${batch.academicYear}.`
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setMoveModal(null)}>Cancel</Button>
            <Button
              type="submit"
              form="move-form"
              loading={moveEnrollment.isPending}
              disabled={!targetBatchId}
            >
              {moveModal?.mode === 'transfer' ? 'Confirm Transfer' : 'Confirm Promotion'}
            </Button>
          </>
        }
      >
        <form id="move-form" onSubmit={handleMoveSubmit} className="space-y-4">
          <Select
            label="Target batch"
            required
            value={targetBatchId}
            onChange={(e) => setTargetBatchId(e.target.value)}
            options={[
              {
                value: '',
                label: eligibleMoveBatches.length ? 'Select target batch' : 'No eligible batches available',
              },
              ...eligibleMoveBatches.map((b) => ({
                value: b.id,
                label: `${b.name} (${b.academicYear} · ${b.activeCount}/${b.capacity})`,
              })),
            ]}
          />

          {(needsConcessionConfirm || (moveModal?.student.concessionPercent || 0) > 0) && (
            <div className="space-y-2 rounded-input border border-accent/40 bg-accent/10 p-3 text-sm">
              <p className="font-medium text-text">
                Current concession: {moveModal?.student.concessionPercent}% — choose concession for the new batch:
              </p>
              <Input
                label="New concession (%)"
                type="number"
                min={0}
                max={100}
                required
                placeholder={`Enter ${moveModal?.student.concessionPercent} to carry over, or 0 to reset`}
                value={moveConcession}
                onChange={(e) => setMoveConcession(e.target.value)}
              />
            </div>
          )}

          {needsSubjectsChoice && targetBatch && (
            <div className="space-y-2 rounded-input border border-danger/35 bg-danger/5 p-3 text-sm">
              <p className="text-danger font-medium">
                Previous subjects do not all belong to the target course. Choose subjects again (or leave unchecked for all).
              </p>
            </div>
          )}

          <Textarea
            label="Reason (optional)"
            rows={2}
            value={moveReason}
            onChange={(e) => setMoveReason(e.target.value)}
          />

          <EnrollmentFeeImpactBox enrollmentId={moveModal?.student?.enrollmentId} />
        </form>
      </Modal>

      {/* Withdraw modal */}
      <Modal
        open={Boolean(withdrawTarget)}
        onClose={() => setWithdrawTarget(null)}
        title="Withdraw student from batch?"
        description="Closes the enrollment, saves withdrawal reason/date on student history, and frees up the seat."
        footer={
          <>
            <Button variant="secondary" onClick={() => setWithdrawTarget(null)}>Cancel</Button>
            <Button variant="danger" type="submit" form="withdraw-form" loading={closeEnrollment.isPending}>
              Withdraw Student
            </Button>
          </>
        }
      >
        <form id="withdraw-form" onSubmit={handleWithdraw} className="space-y-3">
          <p className="text-sm text-muted">
            Student: <strong className="text-text">{withdrawTarget?.name}</strong>
          </p>
          <Textarea
            label="Reason"
            required
            rows={2}
            placeholder="e.g. Relocating to another city"
            value={withdrawReason}
            onChange={(e) => setWithdrawReason(e.target.value)}
          />

          <EnrollmentFeeImpactBox enrollmentId={withdrawTarget?.enrollmentId} />
        </form>
      </Modal>

      {/* Archive batch modal */}
      <Modal
        open={archiveModalOpen}
        onClose={() => setArchiveModalOpen(false)}
        title={batch.status === 'active' ? 'Archive batch?' : 'Restore batch?'}
        description={
          batch.status === 'active'
            ? 'Blocked if active students are still enrolled.'
            : 'Batch will accept new enrollments again.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveModalOpen(false)}>Cancel</Button>
            <Button
              variant={batch.status === 'active' ? 'danger' : 'primary'}
              loading={updateBatch.isPending}
              onClick={handleToggleArchive}
            >
              {batch.status === 'active' ? 'Archive' : 'Restore'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Batch: <strong className="text-text">{batch.name}</strong> ({batch.academicYear})
        </p>
      </Modal>
    </div>
  );
}
