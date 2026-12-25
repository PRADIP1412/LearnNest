import { useState } from 'react';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Eye,
  Plus,
  UserCheck,
  XCircle,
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
  useBulkCoverMutation,
  useCoverActionMutation,
  useCreateLeaveMutation,
  useDecideLeaveMutation,
  useLeaveDetailQuery,
  useLeavesQuery,
  useNeedsCoverQuery,
  useTeacherWorkloadQuery,
} from '../api/useLeaves.js';
import { formatMinutes12h, getTodayISTClient } from '../utils/time.js';

function leaveStatusVariant(status) {
  if (status === 'approved') return 'success';
  if (status === 'rejected') return 'danger';
  if (status === 'cancelled') return 'neutral';
  return 'accent';
}

function TeacherWorkloadRow({ teacher }) {
  const query = useTeacherWorkloadQuery(teacher.id);
  const wl = query.data;
  if (query.isPending) {
    return (
      <tr className="border-t border-border">
        <td className="px-4 py-3 text-sm font-medium text-text">{teacher.name}</td>
        <td className="px-4 py-3 text-sm text-muted" colSpan={4}>Loading...</td>
      </tr>
    );
  }
  return (
    <tr className="border-t border-border text-sm">
      <td className="px-4 py-3">
        <p className="font-semibold text-text">{teacher.name}</p>
        <p className="text-xs text-muted">@{teacher.username}</p>
      </td>
      <td className="px-4 py-3 text-text">{wl?.weeklyClasses ?? 0} ({wl?.weeklyHours ?? 0}h)</td>
      <td className="px-4 py-3 text-text">{wl?.substituteDuties ?? 0}</td>
      <td className="px-4 py-3 text-text">{wl?.leaveDays ?? 0}</td>
      <td className="px-4 py-3 text-text">{wl?.pendingLeaveRequests ?? 0}</td>
    </tr>
  );
}

export default function AdminLeavesPage() {
  const { toast } = useToast();
  const todayIST = getTodayISTClient();
  const [activeTab, setActiveTab] = useState('leaves');

  const teachersQuery = useUsersQuery({ role: 'teacher', status: 'active', limit: 100 });
  const leavesQuery = useLeavesQuery({ limit: 50 });
  const coverQuery = useNeedsCoverQuery({}, { enabled: activeTab === 'cover' });

  const createLeave = useCreateLeaveMutation();
  const decideLeave = useDecideLeaveMutation();
  const coverAction = useCoverActionMutation();
  const bulkCover = useBulkCoverMutation();

  const teachers = teachersQuery.data?.users || [];

  // Record leave modal (admin may record past leave)
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordForm, setRecordForm] = useState({
    teacherId: '',
    fromDate: todayIST,
    toDate: todayIST,
    reason: '',
    autoApprove: true,
  });

  // Review / approve leave modal
  const [inspectLeaveId, setInspectLeaveId] = useState(null);
  const inspectQuery = useLeaveDetailQuery(inspectLeaveId, { enabled: Boolean(inspectLeaveId) });
  const [restoreOnCancel, setRestoreOnCancel] = useState(false);

  // Assign substitute modal (single or bulk)
  const [coverModal, setCoverModal] = useState(null); // { items: [] }
  const [selectedSubId, setSelectedSubId] = useState('');
  const [bulkKeys, setBulkKeys] = useState([]);
  const [bulkResults, setBulkResults] = useState([]);

  const handleRecordLeave = async (e) => {
    e.preventDefault();
    try {
      await createLeave.mutateAsync(recordForm);
      setRecordOpen(false);
      toast({ tone: 'success', title: 'Leave recorded' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleDecide = async (leaveId, action) => {
    try {
      const res = await decideLeave.mutateAsync({
        id: leaveId,
        action,
        restoreCancelledClasses: action === 'cancel' ? restoreOnCancel : false,
      });
      setInspectLeaveId(null);
      setRestoreOnCancel(false);
      toast({
        tone: 'success',
        title: `Leave ${action}d`,
        message:
          res.clearedSubstitutes > 0
            ? `${res.clearedSubstitutes} future substitute(s) cleared.`
            : undefined,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Action failed', message: err?.message });
    }
  };

  const handleAssignSubmit = async () => {
    if (!coverModal || !selectedSubId) return;
    try {
      if (coverModal.items.length === 1 && coverModal.items[0].lectureId) {
        const res = await coverAction.mutateAsync({
          lectureId: coverModal.items[0].lectureId,
          action: 'assign_substitute',
          substituteTeacherId: selectedSubId,
        });
        toast({
          tone: res.warnings?.length ? 'warning' : 'success',
          title: 'Substitute assigned',
          message: res.warnings?.[0]?.message || undefined,
        });
      } else {
        const results = await bulkCover.mutateAsync(
          coverModal.items.map((item) => ({
            ...(item.lectureId
              ? { lectureId: item.lectureId }
              : { batchId: item.batchId, slotId: item.slotId, date: item.date }),
            action: 'assign_substitute',
            substituteTeacherId: selectedSubId,
          }))
        );
        setBulkResults(results);
        setBulkKeys([]);
        const okCount = results.filter((r) => r.ok).length;
        const failCount = results.length - okCount;
        toast({
          tone: failCount > 0 ? 'warning' : 'success',
          title: `${okCount} assigned, ${failCount} failed`,
        });
      }
      setCoverModal(null);
      setSelectedSubId('');
    } catch (err) {
      toast({ tone: 'error', title: 'Could not assign substitute', message: err?.message });
    }
  };

  const handleBulkCancel = async (items) => {
    try {
      const results = await bulkCover.mutateAsync(
        items.map((item) => ({
          ...(item.lectureId
            ? { lectureId: item.lectureId }
            : { batchId: item.batchId, slotId: item.slotId, date: item.date }),
          action: 'cancel',
          reason: 'Teacher on leave',
        }))
      );
      setBulkResults(results);
      setBulkKeys([]);
      toast({
        tone: 'success',
        title: `${results.filter((r) => r.ok).length} class(es) cancelled`,
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Bulk cancel failed', message: err?.message });
    }
  };

  const needsCover = coverQuery.data?.needsCover || [];
  const startedDuringLeave = coverQuery.data?.startedUnloggedDuringLeave || [];
  const itemKey = (c) => (c.lectureId ? `lec:${c.lectureId}` : `slot:${c.slotId}:${c.date}`);

  const leaveColumns = [
    {
      key: 'teacher',
      label: 'Teacher',
      render: (l) => (
        <div>
          <p className="font-semibold text-text">{l.teacherName}</p>
          <p className="text-xs text-muted">@{l.teacherUsername}</p>
        </div>
      ),
    },
    {
      key: 'dates',
      label: 'Dates (IST)',
      render: (l) => (l.fromDate === l.toDate ? l.fromDate : `${l.fromDate} → ${l.toDate}`),
    },
    { key: 'reason', label: 'Reason', render: (l) => <span className="text-xs text-muted">{l.reason}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (l) => (
        <Badge variant={leaveStatusVariant(l.status)}>
          {l.status.charAt(0).toUpperCase() + l.status.slice(1)}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (l) => (
        <Button size="sm" variant="secondary" leftIcon={Eye} onClick={() => setInspectLeaveId(l.id)}>
          {l.status === 'pending' ? 'Review' : 'Details'}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leaves, Substitutes & Workload"
        description="Approve teacher leaves with class preview, assign qualified substitutes, and monitor weekly workload."
        actions={
          <Button
            leftIcon={Plus}
            onClick={() => {
              setRecordForm({
                teacherId: teachers[0]?.id || '',
                fromDate: todayIST,
                toDate: todayIST,
                reason: '',
                autoApprove: true,
              });
              setRecordOpen(true);
            }}
          >
            Record Leave
          </Button>
        }
      />

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            ariaLabel="Leave and cover sections"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { value: 'leaves', label: 'Leaves' },
              { value: 'cover', label: 'Needs Cover' },
              { value: 'workload', label: 'Workload' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5">
          {/* LEAVE APPROVALS */}
          {activeTab === 'leaves' && (
            leavesQuery.isPending ? (
              <Skeleton lines={4} />
            ) : leavesQuery.isError ? (
              <ErrorState message={leavesQuery.error?.message} onRetry={() => leavesQuery.refetch()} />
            ) : (leavesQuery.data?.leaves || []).length === 0 ? (
              <EmptyState icon={CalendarOff} title="No leave requests" description="Teacher leave requests will appear here." />
            ) : (
              <Table caption="Teacher leaves" columns={leaveColumns} rows={leavesQuery.data.leaves} />
            )
          )}

          {/* NEEDS COVER */}
          {activeTab === 'cover' && (
            coverQuery.isPending ? (
              <Skeleton lines={4} />
            ) : coverQuery.isError ? (
              <ErrorState message={coverQuery.error?.message} onRetry={() => coverQuery.refetch()} />
            ) : (
              <div className="space-y-5">
                {bulkResults.length > 0 && (
                  <div className="rounded-input border border-border bg-bg p-3 text-xs space-y-1">
                    <p className="font-semibold text-text">Last bulk action results:</p>
                    {bulkResults.map((r, i) => (
                      <p key={i} className={r.ok ? 'text-success' : 'text-danger'}>
                        {r.ok ? '✓ Success' : `✗ ${r.error?.message || 'Failed'}`}
                        {r.warnings?.length ? ` (${r.warnings[0].message})` : ''}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text">
                    Upcoming Classes Needing Cover ({needsCover.length})
                  </p>
                  {bulkKeys.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        leftIcon={UserCheck}
                        onClick={() => {
                          setSelectedSubId('');
                          setCoverModal({
                            items: needsCover.filter((c) => bulkKeys.includes(itemKey(c))),
                          });
                        }}
                      >
                        Assign Sub ({bulkKeys.length})
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          handleBulkCancel(needsCover.filter((c) => bulkKeys.includes(itemKey(c))))
                        }
                      >
                        Cancel ({bulkKeys.length})
                      </Button>
                    </div>
                  )}
                </div>

                {needsCover.length === 0 ? (
                  <EmptyState icon={CheckCircle2} title="All future classes covered" description="No upcoming classes need a substitute right now." />
                ) : (
                  <ul className="space-y-2.5">
                    {needsCover.map((item) => {
                      const key = itemKey(item);
                      const checked = bulkKeys.includes(key);
                      return (
                        <li key={key} className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-border bg-bg/50 p-3 text-sm">
                          <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-1"
                              checked={checked}
                              onChange={(e) =>
                                setBulkKeys((p) =>
                                  e.target.checked ? [...p, key] : p.filter((k) => k !== key)
                                )
                              }
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-text">
                                {item.batchName} · {item.subjectName}
                              </p>
                              <p className="text-xs text-muted">
                                {item.date} · {formatMinutes12h(item.startMin)}–{formatMinutes12h(item.endMin)} · Absent: {item.absentTeacherName}
                              </p>
                              <Badge variant={item.isSubstituteDuty ? 'danger' : 'accent'} className="mt-1">
                                {item.reasonFlag}
                              </Badge>
                            </div>
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              leftIcon={UserCheck}
                              onClick={() => {
                                setSelectedSubId('');
                                setCoverModal({ items: [item] });
                              }}
                            >
                              Assign Substitute
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-danger hover:bg-danger/10"
                              onClick={() => handleBulkCancel([item])}
                            >
                              Cancel
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {startedDuringLeave.length > 0 && (
                  <div className="border-t border-border pt-4 space-y-2.5">
                    <p className="text-sm font-semibold text-accent inline-flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      Started, Unlogged Classes During Leave ({startedDuringLeave.length})
                    </p>
                    <ul className="space-y-2">
                      {startedDuringLeave.map((item) => (
                        <li key={itemKey(item)} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-accent/40 bg-accent/10 p-3 text-xs">
                          <div>
                            <p className="font-semibold text-text">{item.batchName} · {item.subjectName} ({item.date})</p>
                            <p className="text-muted">Absent: {item.absentTeacherName} · {item.reasonFlag}</p>
                          </div>
                          <div className="flex gap-2">
                            <Button size="sm" variant="secondary" onClick={() => { setSelectedSubId(''); setCoverModal({ items: [item] }); }}>
                              Record Sub
                            </Button>
                            <Button size="sm" variant="danger" onClick={() => handleBulkCancel([item])}>
                              Cancel
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          )}

          {/* WORKLOAD */}
          {activeTab === 'workload' && (
            teachers.length === 0 ? (
              <EmptyState title="No active teachers" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left">
                  <thead className="bg-bg text-xs uppercase text-muted">
                    <tr>
                      <th className="px-4 py-2.5">Teacher</th>
                      <th className="px-4 py-2.5">Weekly Classes</th>
                      <th className="px-4 py-2.5">Cover Duties</th>
                      <th className="px-4 py-2.5">Leave Days</th>
                      <th className="px-4 py-2.5">Pending Leaves</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teachers.map((t) => (
                      <TeacherWorkloadRow key={t.id} teacher={t} />
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      </Card>

      {/* Record Leave Modal */}
      <Modal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        title="Record teacher leave"
        description="Admins may record past or upcoming leave."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecordOpen(false)}>Cancel</Button>
            <Button type="submit" form="admin-leave-form" loading={createLeave.isPending}>Save Leave</Button>
          </>
        }
      >
        <form id="admin-leave-form" onSubmit={handleRecordLeave} className="space-y-3">
          <Select
            label="Teacher"
            value={recordForm.teacherId}
            options={teachers.map((t) => ({ value: t.id, label: `${t.name} (@${t.username})` }))}
            onChange={(e) => setRecordForm((p) => ({ ...p, teacherId: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input label="From date" type="date" required value={recordForm.fromDate} onChange={(e) => setRecordForm((p) => ({ ...p, fromDate: e.target.value }))} />
            <Input label="To date" type="date" required value={recordForm.toDate} onChange={(e) => setRecordForm((p) => ({ ...p, toDate: e.target.value }))} />
          </div>
          <Textarea label="Reason" required value={recordForm.reason} onChange={(e) => setRecordForm((p) => ({ ...p, reason: e.target.value }))} />
          <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
            <input type="checkbox" checked={recordForm.autoApprove} onChange={(e) => setRecordForm((p) => ({ ...p, autoApprove: e.target.checked }))} />
            <span>Approve immediately</span>
          </label>
        </form>
      </Modal>

      {/* Review Leave Modal (shows affected classes BEFORE approving!) */}
      <Modal
        open={Boolean(inspectLeaveId)}
        onClose={() => { setInspectLeaveId(null); setRestoreOnCancel(false); }}
        title="Leave request details"
        size="lg"
        footer={
          inspectQuery.data?.leave?.status === 'pending' ? (
            <>
              <Button variant="danger" leftIcon={XCircle} loading={decideLeave.isPending} onClick={() => handleDecide(inspectLeaveId, 'reject')}>
                Reject
              </Button>
              <Button leftIcon={CheckCircle2} loading={decideLeave.isPending} onClick={() => handleDecide(inspectLeaveId, 'approve')}>
                Approve Leave
              </Button>
            </>
          ) : inspectQuery.data?.leave?.status === 'approved' ? (
            <>
              <Button variant="secondary" onClick={() => setInspectLeaveId(null)}>Close</Button>
              <Button variant="danger" loading={decideLeave.isPending} onClick={() => handleDecide(inspectLeaveId, 'cancel')}>
                Cancel Approved Leave
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setInspectLeaveId(null)}>Close</Button>
          )
        }
      >
        {inspectQuery.isPending ? (
          <Skeleton lines={4} />
        ) : inspectQuery.isError ? (
          <ErrorState message={inspectQuery.error?.message} />
        ) : (
          <div className="space-y-4 text-sm">
            <div>
              <p className="font-semibold text-text">{inspectQuery.data.leave.teacherName}</p>
              <p className="text-xs text-muted">
                {inspectQuery.data.leave.fromDate} → {inspectQuery.data.leave.toDate} · Status: {inspectQuery.data.leave.status}
              </p>
              <p className="mt-1 text-text">Reason: {inspectQuery.data.leave.reason}</p>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-muted">
                Affected Classes ({inspectQuery.data.affectedClasses.length}) — includes not-yet-generated slots
              </p>
              {inspectQuery.data.affectedClasses.length === 0 ? (
                <p className="text-xs text-muted">No classes affected in this date range.</p>
              ) : (
                <ul className="max-h-52 overflow-y-auto space-y-1.5">
                  {inspectQuery.data.affectedClasses.map((c, idx) => (
                    <li key={idx} className="rounded-input border border-border bg-bg px-3 py-2 text-xs flex flex-wrap justify-between gap-2">
                      <span className="text-text font-medium">{c.batchName} · {c.subjectName}</span>
                      <span className="text-muted">
                        {c.date} · {formatMinutes12h(c.startMin)}–{formatMinutes12h(c.endMin)} ({c.kind})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {inspectQuery.data.leave.status === 'approved' && (
              <label className="flex items-center gap-2 text-xs text-text cursor-pointer pt-1 border-t border-border">
                <input type="checkbox" checked={restoreOnCancel} onChange={(e) => setRestoreOnCancel(e.target.checked)} />
                <span>Also restore future classes that were cancelled specifically by this leave (if free &amp; no holiday/clash)</span>
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Assign Substitute Modal */}
      <Modal
        open={Boolean(coverModal)}
        onClose={() => setCoverModal(null)}
        title={`Assign substitute (${coverModal?.items.length || 0} class${coverModal?.items.length === 1 ? '' : 'es'})`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCoverModal(null)}>Cancel</Button>
            <Button disabled={!selectedSubId} loading={coverAction.isPending || bulkCover.isPending} onClick={handleAssignSubmit}>
              Assign
            </Button>
          </>
        }
      >
        <Select
          label="Substitute teacher (must be active, qualified, not on leave & free)"
          value={selectedSubId}
          onChange={(e) => setSelectedSubId(e.target.value)}
          options={[
            { value: '', label: 'Select teacher...' },
            ...teachers
              .filter(
                (t) =>
                  !(coverModal?.items || []).some(
                    (item) => item.absentTeacherId === t.id
                  )
              )
              .map((t) => ({ value: t.id, label: `${t.name} (@${t.username})` })),
          ]}
        />
      </Modal>
    </div>
  );
}
