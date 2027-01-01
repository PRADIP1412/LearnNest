import { useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Card,
  DatePicker,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from '../../../components/ui/index.js';
import { apiClient } from '../../../lib/axios.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { useBatchesQuery, useSubjectsQuery } from '../../academics/api/useAcademics.js';

export default function ReportsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';

  const tabs = [
    { value: 'students', label: 'Students' },
    { value: 'attendance', label: 'Attendance' },
    { value: 'performance', label: 'Performance' },
    ...(isAdmin ? [{ value: 'fees', label: 'Fees' }] : []),
  ];

  const [activeTab, setActiveTab] = useState('students');
  const [batchId, setBatchId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [medium, setMedium] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [feeView, setFeeView] = useState('monthly');
  const [exporting, setExporting] = useState(false);

  const batchesQuery = useBatchesQuery({ limit: 500 });
  const subjectsQuery = useSubjectsQuery({ limit: 500 });
  const batches = batchesQuery.data?.batches || [];
  const subjects = subjectsQuery.data?.subjects || [];

  const params = {
    ...(activeTab === 'fees'
      ? { view: feeView, fromDate: fromDate || undefined, toDate: toDate || undefined }
      : {
          batchId: batchId || undefined,
          subjectId: activeTab === 'students' ? undefined : subjectId || undefined,
          medium: activeTab === 'students' ? medium || undefined : undefined,
          fromDate: activeTab === 'attendance' ? fromDate || undefined : undefined,
          toDate: activeTab === 'attendance' ? toDate || undefined : undefined,
        }),
  };

  const reportQuery = useQuery({
    queryKey: ['reports', user?.role, activeTab, params],
    queryFn: async () => (await apiClient.get(`/reports/${activeTab}`, { params })).data.report,
    staleTime: 15 * 1000,
  });

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await apiClient.get(`/reports/${activeTab}`, {
        params: { ...params, format: 'csv' },
        responseType: 'blob',
      });
      const blob = res instanceof Blob ? res : new Blob([res], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `learnnest-${activeTab}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ tone: 'success', title: 'CSV exported' });
    } catch (err) {
      toast({ tone: 'error', title: 'Export failed', message: err?.message });
    } finally {
      setExporting(false);
    }
  };

  const rows = reportQuery.data?.rows || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Export"
        description={
          isAdmin
            ? 'Filter and export institute reports (Excel-safe UTF-8 CSV with Gujarati & Hindi support).'
            : 'Filter and export reports for your assigned batches and subjects.'
        }
        actions={
          <Button leftIcon={Download} loading={exporting} onClick={handleExportCsv}>
            Export CSV
          </Button>
        }
      />

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs items={tabs} value={activeTab} onChange={setActiveTab} ariaLabel="Report types" />
        </div>

        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4 sm:px-5">
          {activeTab !== 'fees' && (
            <Select
              aria-label="Filter by batch"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              options={[
                { value: '', label: 'All batches' },
                ...batches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          )}
          {activeTab === 'students' && (
            <Select
              aria-label="Filter by medium"
              value={medium}
              onChange={(e) => setMedium(e.target.value)}
              options={[
                { value: '', label: 'All mediums' },
                { value: 'English', label: 'English' },
                { value: 'Gujarati', label: 'Gujarati' },
              ]}
            />
          )}
          {(activeTab === 'attendance' || activeTab === 'performance') && (
            <Select
              aria-label="Filter by subject"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              options={[
                { value: '', label: 'All subjects' },
                ...subjects.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          )}
          {activeTab === 'fees' && (
            <Select
              aria-label="Fee report view"
              value={feeView}
              onChange={(e) => setFeeView(e.target.value)}
              options={[
                { value: 'daily', label: 'Daily' },
                { value: 'monthly', label: 'Monthly' },
                { value: 'fy', label: 'Financial Year' },
                { value: 'by_method', label: 'By Method' },
                { value: 'outstanding_by_batch', label: 'Outstanding by Batch' },
              ]}
            />
          )}
          {(activeTab === 'attendance' || activeTab === 'fees') && (
            <>
              <DatePicker label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <DatePicker label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </>
          )}
        </div>

        <div className="p-4 sm:p-5">
          {reportQuery.isPending ? (
            <Skeleton lines={5} />
          ) : reportQuery.isError ? (
            <ErrorState message={reportQuery.error?.message} onRetry={() => reportQuery.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="No matching rows"
              description="Try adjusting your filters or date range."
            />
          ) : (
            <div className="overflow-x-auto">
              <p className="mb-2 text-xs text-muted">Showing {rows.length} row(s). Export CSV for full Excel copy.</p>
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-border text-muted">
                    {activeTab === 'students' && (
                      <>
                        <th className="py-2 pr-3">ID</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">Batch</th>
                        <th className="py-2 pr-3">Medium</th>
                        {isAdmin && <th className="py-2 pr-3">Phone</th>}
                        {isAdmin && <th className="py-2">Parent</th>}
                      </>
                    )}
                    {activeTab === 'attendance' && (
                      <>
                        <th className="py-2 pr-3">Student</th>
                        <th className="py-2 pr-3">Batch</th>
                        <th className="py-2 pr-3">Subject</th>
                        <th className="py-2 pr-3">Present</th>
                        <th className="py-2 pr-3">Absent</th>
                        <th className="py-2 text-right">%</th>
                      </>
                    )}
                    {activeTab === 'performance' && (
                      <>
                        <th className="py-2 pr-3">Test / Exam</th>
                        <th className="py-2 pr-3">Student</th>
                        <th className="py-2 pr-3">Subject</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Score</th>
                      </>
                    )}
                    {activeTab === 'fees' && (
                      <>
                        <th className="py-2 pr-3">{feeView === 'outstanding_by_batch' ? 'Batch' : 'Period / Method'}</th>
                        <th className="py-2 text-right">
                          {feeView === 'outstanding_by_batch' ? 'Total Due (INR)' : 'Net Collected (INR)'}
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.slice(0, 100).map((r, i) => (
                    <tr key={i}>
                      {activeTab === 'students' && (
                        <>
                          <td className="py-2 pr-3 text-muted tabular-nums">{r.admissionNo}</td>
                          <td className="py-2 pr-3 font-medium text-text">{r.name}</td>
                          <td className="py-2 pr-3 text-muted">{r.batchName}</td>
                          <td className="py-2 pr-3 text-muted">{r.medium}</td>
                          {isAdmin && <td className="py-2 pr-3 text-muted">{r.phone || '—'}</td>}
                          {isAdmin && <td className="py-2 text-muted">{r.parentName || '—'}</td>}
                        </>
                      )}
                      {activeTab === 'attendance' && (
                        <>
                          <td className="py-2 pr-3 font-medium text-text">{r.studentName}</td>
                          <td className="py-2 pr-3 text-muted">{r.batchName}</td>
                          <td className="py-2 pr-3 text-muted">{r.subjectName}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.present}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.absent}</td>
                          <td className="py-2 text-right font-semibold tabular-nums">
                            {r.percentage !== null ? `${r.percentage}%` : '—'}
                          </td>
                        </>
                      )}
                      {activeTab === 'performance' && (
                        <>
                          <td className="py-2 pr-3 font-medium text-text">{r.testTitle}</td>
                          <td className="py-2 pr-3 text-muted">{r.studentName}</td>
                          <td className="py-2 pr-3 text-muted">{r.subjectName}</td>
                          <td className="py-2 pr-3 text-muted">
                            {r.status === 'marking_pending' ? 'Marking pending' : r.status}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {r.status === 'marking_pending'
                              ? 'Marking pending'
                              : r.score !== null && r.score !== undefined
                                ? `${r.score} / ${r.maxMarks}`
                                : '—'}
                          </td>
                        </>
                      )}
                      {activeTab === 'fees' && (
                        <>
                          <td className="py-2 pr-3 font-medium text-text">
                            {feeView === 'outstanding_by_batch' ? r.batchName : r.key}
                          </td>
                          <td className="py-2 text-right font-semibold tabular-nums">
                            ₹{(((feeView === 'outstanding_by_batch' ? r.totalDue : r.netCollected) || 0) / 100).toFixed(2)}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
