import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckSquare, Save } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Skeleton,
  StatCard,
  Tabs,
  useToast,
} from '../../../components/ui/index.js';
import { useBatchesQuery } from '../../academics/api/useAcademics.js';
import { useLecturesQuery } from '../../schedule/api/useSchedule.js';
import { formatMinutes12h, getTodayISTClient } from '../../schedule/utils/time.js';
import {
  useAttendanceReportQuery,
  useSettingsQuery,
  useUpdateSettingsMutation,
} from '../api/useAttendance.js';

export default function AdminAttendancePage() {
  const { toast } = useToast();
  const todayIST = getTodayISTClient();
  const [activeTab, setActiveTab] = useState('classes');
  const [batchId, setBatchId] = useState('');

  const batchesQuery = useBatchesQuery({ limit: 500 });
  const lecturesQuery = useLecturesQuery(
    { batchId, toDate: todayIST, limit: 50 },
    { enabled: activeTab === 'classes' }
  );
  const reportQuery = useAttendanceReportQuery(
    { batchId },
    { enabled: activeTab === 'low' || activeTab === 'records' }
  );
  const settingsQuery = useSettingsQuery();
  const updateSettings = useUpdateSettingsMutation();

  const [thresholdInput, setThresholdInput] = useState('');

  const batches = batchesQuery.data?.batches || [];
  const lectures = lecturesQuery.data?.lectures || [];
  const report = reportQuery.data;
  const currentThreshold = settingsQuery.data?.lowAttendancePercent ?? 75;

  const handleSaveThreshold = async (e) => {
    e.preventDefault();
    const num = Number(thresholdInput);
    if (!Number.isFinite(num) || num < 1 || num > 100) {
      toast({ tone: 'error', title: 'Enter a percentage between 1 and 100' });
      return;
    }
    try {
      await updateSettings.mutateAsync({ lowAttendancePercent: num });
      setThresholdInput('');
      toast({
        tone: 'success',
        title: `Low-attendance threshold set to ${num}%`,
        message: 'Applies automatically at the next attendance change (no immediate alert burst).',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance & Alerts"
        description="Mark or correct attendance for any class anytime, monitor low-attendance students, and configure the alert threshold."
      />

      <Card title="Alert Threshold" description={`Current: below ${currentThreshold}% after at least 5 marked classes. Changing this applies on the next attendance update.`}>
        <form onSubmit={handleSaveThreshold} className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-48">
            <Input
              label="Low attendance (%)"
              type="number"
              min={1}
              max={100}
              placeholder={String(currentThreshold)}
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
            />
          </div>
          <Button type="submit" size="sm" leftIcon={Save} loading={updateSettings.isPending}>
            Update Threshold
          </Button>
        </form>
      </Card>

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            ariaLabel="Attendance tabs"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { value: 'classes', label: 'Classes' },
              { value: 'low', label: 'Low Attendance' },
              { value: 'records', label: 'Recent' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="w-full sm:w-64">
            <Select
              aria-label="Filter by batch"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              options={[
                { value: '', label: 'All batches' },
                ...batches.map((b) => ({ value: b.id, label: `${b.name} (${b.academicYear})` })),
              ]}
            />
          </div>

          {activeTab === 'classes' && (
            lecturesQuery.isPending ? <Skeleton lines={4} /> :
            lecturesQuery.isError ? <ErrorState message={lecturesQuery.error?.message} /> :
            lectures.length === 0 ? (
              <EmptyState icon={CheckSquare} title="No classes yet" />
            ) : (
              <ul className="space-y-2.5 text-sm">
                {lectures.map((lec) => (
                  <li key={lec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                    <div>
                      <p className="font-semibold text-text">
                        {lec.subjectName} — {lec.batchName} ({lec.date})
                      </p>
                      <p className="text-xs text-muted">
                        {formatMinutes12h(lec.startMin)}–{formatMinutes12h(lec.endMin)} · {lec.substituteTeacherName || lec.teacherName}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {lec.status === 'cancelled' ? (
                        <Badge variant="danger">Cancelled</Badge>
                      ) : lec.attendanceMarked ? (
                        <Badge variant="success">Marked (Rev {lec.attendanceRevision})</Badge>
                      ) : (
                        <Badge variant="accent">Unmarked</Badge>
                      )}
                      {lec.status !== 'cancelled' && lec.canLogCoverage && (
                        <Link
                          to={`/teacher/lectures/${lec.id}/log`}
                          className="inline-flex h-8 items-center rounded-input border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
                        >
                          {lec.attendanceMarked ? 'Edit' : 'Mark'}
                        </Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )
          )}

          {activeTab === 'low' && (
            reportQuery.isPending ? <Skeleton lines={4} /> :
            reportQuery.isError ? <ErrorState message={reportQuery.error?.message} /> :
            (report?.lowAttendance || []).length === 0 ? (
              <EmptyState icon={AlertTriangle} title="No low-attendance students" description={`No student is below ${report?.threshold ?? 75}% with at least ${report?.minClasses ?? 5} marked classes.`} />
            ) : (
              <div className="space-y-4">
                <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                  <StatCard label="Low-attendance entries" value={report.lowAttendance.length} />
                  <StatCard label="Threshold" value={`< ${report.threshold}%`} />
                  <StatCard label="Min marked classes" value={report.minClasses} />
                </div>
                <ul className="space-y-2.5 text-sm">
                  {report.lowAttendance.map((row) => (
                    <li key={`${row.studentId}:${row.subjectId}:${row.academicYear}`} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-danger/35 bg-danger/5 p-3">
                      <div>
                        <p className="font-semibold text-text">
                          {row.studentName} <span className="text-xs font-normal text-muted">({row.admissionNo})</span>
                        </p>
                        <p className="text-xs text-muted">
                          {row.subjectName} · {row.academicYear} · {row.present}/{row.total} classes present
                        </p>
                      </div>
                      <Badge variant="danger">{row.percentage}% — Low</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )
          )}

          {activeTab === 'records' && (
            reportQuery.isPending ? <Skeleton lines={4} /> :
            (report?.records || []).length === 0 ? (
              <EmptyState title="No marked attendance yet" />
            ) : (
              <ul className="space-y-2 text-sm">
                {report.records.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3">
                    <div>
                      <p className="font-semibold text-text">{r.studentName} — {r.subjectName}</p>
                      <p className="text-xs text-muted">{r.batchName} · {r.date}{r.editedAt ? ' · Edited' : ''}</p>
                    </div>
                    <Badge variant={r.status === 'present' ? 'success' : 'danger'}>
                      {r.status === 'present' ? 'Present' : 'Absent'}
                    </Badge>
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </Card>
    </div>
  );
}
