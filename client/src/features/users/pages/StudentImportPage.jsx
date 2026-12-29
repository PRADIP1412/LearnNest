import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  PageHeader,
  Select,
  useToast,
} from '../../../components/ui/index.js';
import { apiClient } from '../../../lib/axios.js';
import { formatCourseLabel, useBatchesQuery } from '../../academics/api/useAcademics.js';

const CHUNK_SIZE = 25;

function escapeCsvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export default function StudentImportPage() {
  const { toast } = useToast();
  const batchesQuery = useBatchesQuery({ status: 'active', limit: 500 });
  const batches = batchesQuery.data?.batches || [];

  const [batchId, setBatchId] = useState('');
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState(null);
  const [allowDuplicateRows, setAllowDuplicateRows] = useState([]);
  const [sendEmail, setSendEmail] = useState(false); // Strictly OFF by default!

  const [previewLoading, setPreviewLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [nextChunkIdx, setNextChunkIdx] = useState(0);

  // Kept strictly in client memory for one-time download!
  const [credentials, setCredentials] = useState([]);
  const [needsPasswordReset, setNeedsPasswordReset] = useState([]);
  const [failedRows, setFailedRows] = useState([]);
  const [summary, setSummary] = useState(null);

  const handleDownloadTemplate = async () => {
    try {
      const res = await apiClient.get('/users/import/template', { responseType: 'blob' });
      const url = URL.createObjectURL(res instanceof Blob ? res : new Blob([res]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'learnnest-students-template.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({ tone: 'error', title: 'Could not download template', message: err?.message });
    }
  };

  const handleFilePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      toast({ tone: 'error', title: 'Please select a .csv file.' });
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsvText(text);
    setPreview(null);
    setAllowDuplicateRows([]);
    setCredentials([]);
    setNeedsPasswordReset([]);
    setFailedRows([]);
    setSummary(null);
    setProgress({ done: 0, total: 0 });
    setNextChunkIdx(0);
  };

  const handlePreview = async () => {
    if (!csvText) return;
    setPreviewLoading(true);
    try {
      const res = await apiClient.post('/users/import/preview', {
        csvText,
        batchId: batchId || null,
      });
      setPreview(res.data);
      setAllowDuplicateRows([]);
      setCredentials([]);
      setNeedsPasswordReset([]);
      setFailedRows([]);
      setSummary(null);
      setNextChunkIdx(0);
    } catch (err) {
      toast({ tone: 'error', title: 'Preview failed', message: err?.message });
    } finally {
      setPreviewLoading(false);
    }
  };

  const toggleAllowDup = (rowIndex) => {
    setAllowDuplicateRows((prev) =>
      prev.includes(rowIndex) ? prev.filter((x) => x !== rowIndex) : [...prev, rowIndex]
    );
  };

  const runChunkedCommit = async (startFromIdx = 0) => {
    if (!preview) return;
    const rowsToCommit = preview.rows.filter(
      (r) =>
        r.status === 'valid' ||
        (r.status === 'duplicate_warning' && allowDuplicateRows.includes(r.rowIndex))
    );
    if (!rowsToCommit.length) {
      toast({ tone: 'warning', title: 'No valid rows selected to import.' });
      return;
    }

    setCommitting(true);
    setProgress({ done: startFromIdx * CHUNK_SIZE, total: rowsToCommit.length });

    let totalCreated = summary?.createdCount || 0;
    let totalSkipped = summary?.skippedCount || 0;
    let totalFailed = summary?.failedCount || 0;
    const chunks = [];
    for (let i = 0; i < rowsToCommit.length; i += CHUNK_SIZE) {
      chunks.push(rowsToCommit.slice(i, i + CHUNK_SIZE));
    }

    try {
      for (let idx = startFromIdx; idx < chunks.length; idx += 1) {
        const res = await apiClient.post('/users/import/commit', {
          rows: chunks[idx],
          batchId: batchId || null,
          allowDuplicateRowIndices: allowDuplicateRows,
          sendEmail,
        });
        const d = res.data;
        totalCreated += d.createdCount || 0;
        totalSkipped += d.skippedCount || 0;
        totalFailed += d.failedCount || 0;

        setCredentials((prev) => [...prev, ...(d.credentials || [])]);
        setNeedsPasswordReset((prev) => [...prev, ...(d.needsPasswordReset || [])]);
        setFailedRows((prev) => [...prev, ...(d.failed || [])]);
        setNextChunkIdx(idx + 1);
        setProgress({
          done: Math.min(rowsToCommit.length, (idx + 1) * CHUNK_SIZE),
          total: rowsToCommit.length,
        });
        setSummary({ createdCount: totalCreated, skippedCount: totalSkipped, failedCount: totalFailed });
      }
      toast({ tone: 'success', title: 'Import complete', message: `${totalCreated} created, ${totalSkipped} skipped.` });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Connection interrupted',
        message: 'Progress saved. Click Resume Import to finish safely without creating duplicates.',
      });
    } finally {
      setCommitting(false);
    }
  };

  const handleDownloadCredentials = () => {
    if (!credentials.length) return;
    const headers = ['Row', 'Role', 'Name', 'Username', 'Admission No', 'Temporary Password', 'Batch'];
    const lines = [
      headers.join(','),
      ...credentials.map((c) =>
        [c.rowIndex, c.role, c.name, c.username, c.admissionNo, c.temporaryPassword, c.batchName]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'learnnest-temporary-passwords.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const validSelectedCount = preview
    ? preview.rows.filter(
        (r) =>
          r.status === 'valid' ||
          (r.status === 'duplicate_warning' && allowDuplicateRows.includes(r.rowIndex))
      ).length
    : 0;

  const hasRemainingChunks =
    preview && nextChunkIdx > 0 && progress.done < progress.total && !committing;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import Students (CSV)"
        description="Upload up to 500 students per CSV. Preview errors and duplicates before importing."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" leftIcon={Download} onClick={handleDownloadTemplate}>
              Download Template
            </Button>
            <Link
              to="/admin/users"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Users</span>
            </Link>
          </div>
        }
      />

      <Card title="1. Select CSV & Optional Batch" description="UTF-8 CSV (supports Gujarati and Hindi names).">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="csv-student-file" className="block text-sm font-medium text-text">
                CSV File (max 500 rows)
              </label>
              <input
                id="csv-student-file"
                type="file"
                accept=".csv,text/csv"
                onChange={handleFilePick}
                disabled={committing}
                className="block w-full min-w-0 max-w-full text-sm text-text file:mr-3 file:rounded-input file:border file:border-border file:bg-bg file:px-3 file:py-2 file:text-sm file:font-medium file:text-text hover:file:border-primary/50"
              />
              {fileName && <p className="text-xs text-muted">Selected: {fileName}</p>}
            </div>

            <Select
              label="Enroll into batch (optional)"
              value={batchId}
              disabled={committing}
              onChange={(e) => setBatchId(e.target.value)}
              options={[
                { value: '', label: 'Do not enroll now' },
                ...batches.map((b) => ({
                  value: b.id,
                  label: `${b.name} (${formatCourseLabel(b.course)}) — ${Math.max(0, b.capacity - (b.activeCount || 0))} seats left`,
                })),
              ]}
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-text cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={sendEmail}
              disabled={committing}
              onChange={(e) => setSendEmail(e.target.checked)}
            />
            <span>Also send welcome emails (off by default to avoid bulk email bursts)</span>
          </label>

          <Button leftIcon={Upload} loading={previewLoading} disabled={!csvText || committing} onClick={handlePreview}>
            Preview CSV
          </Button>
        </div>
      </Card>

      {preview && (
        <Card title="2. Preview Results" description="Fix errors in your CSV, or explicitly allow duplicates to create anyway.">
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-input border border-border bg-bg p-3">
                <p className="text-xs text-muted">Total Rows</p>
                <p className="text-xl font-bold text-text tabular-nums">{preview.totalRows}</p>
              </div>
              <div className="rounded-input border border-border bg-bg p-3">
                <p className="text-xs text-muted">Valid</p>
                <p className="text-xl font-bold text-success tabular-nums">{preview.validCount}</p>
              </div>
              <div className="rounded-input border border-border bg-bg p-3">
                <p className="text-xs text-muted">Duplicate Warnings</p>
                <p className="text-xl font-bold text-accent tabular-nums">{preview.duplicateCount}</p>
              </div>
              <div className="rounded-input border border-border bg-bg p-3">
                <p className="text-xs text-muted">Errors</p>
                <p className="text-xl font-bold text-danger tabular-nums">{preview.errorCount}</p>
              </div>
            </div>

            {preview.batch && !preview.capacitySufficient && (
              <div role="alert" className="flex items-start gap-2 rounded-input border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Selected batch <strong>{preview.batch.name}</strong> has only{' '}
                  <strong>{preview.batch.remainingSeats}</strong> seat(s) left for {preview.validCount} valid student(s).
                </span>
              </div>
            )}

            <div className="max-h-80 overflow-auto rounded-input border border-border">
              <table className="w-full text-sm text-left">
                <thead className="sticky top-0 bg-bg border-b border-border text-muted">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Student</th>
                    <th className="py-2 px-3">Parent Match</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {preview.rows.map((r) => (
                    <tr key={r.rowIndex}>
                      <td className="py-2 px-3 text-muted tabular-nums">{r.rowIndex}</td>
                      <td className="py-2 px-3">
                        <p className="font-medium text-text">{r.name || '—'}</p>
                        <p className="text-xs text-muted">{[r.dob, r.phone, r.email].filter(Boolean).join(' · ')}</p>
                      </td>
                      <td className="py-2 px-3 text-xs text-muted">
                        {r.matchingParents?.length > 0
                          ? `Link existing: ${r.matchingParents[0].name}`
                          : r.parentName
                            ? `Create: ${r.parentName}`
                            : '—'}
                      </td>
                      <td className="py-2 px-3">
                        {r.status === 'valid' && <Badge variant="success">Valid</Badge>}
                        {r.status === 'duplicate_warning' && (
                          <div className="space-y-1">
                            <Badge variant="accent">Duplicate warning</Badge>
                            <p className="text-xs text-muted">
                              {r.csvDuplicateOf ? `Same as CSV row #${r.csvDuplicateOf}` : 'Matches existing student (name + DOB)'}
                            </p>
                          </div>
                        )}
                        {r.status === 'error' && (
                          <div className="space-y-1">
                            <Badge variant="danger">Error</Badge>
                            <p className="text-xs text-danger">{r.errors.join('; ')}</p>
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        {r.status === 'duplicate_warning' && (
                          <label className="inline-flex items-center gap-1.5 text-xs text-text cursor-pointer whitespace-nowrap">
                            <input
                              type="checkbox"
                              className="h-3.5 w-3.5 accent-primary"
                              checked={allowDuplicateRows.includes(r.rowIndex)}
                              onChange={() => toggleAllowDup(r.rowIndex)}
                            />
                            <span>Create anyway</span>
                          </label>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {progress.total > 0 && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-muted">
                  <span>{committing ? 'Importing chunk...' : 'Import progress'}</span>
                  <span className="tabular-nums">{progress.done} / {progress.total}</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full border border-border bg-bg">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!hasRemainingChunks ? (
                <Button
                  leftIcon={CheckCircle2}
                  loading={committing}
                  disabled={validSelectedCount === 0}
                  onClick={() => runChunkedCommit(0)}
                >
                  Import {validSelectedCount} Student(s)
                </Button>
              ) : (
                <Button leftIcon={RefreshCw} onClick={() => runChunkedCommit(nextChunkIdx)}>
                  Resume Import
                </Button>
              )}
              {credentials.length > 0 && (
                <Button variant="secondary" leftIcon={Download} onClick={handleDownloadCredentials}>
                  Download Temporary Passwords CSV ({credentials.length})
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {summary && (
        <Card title="Import Summary">
          <div className="space-y-3 text-sm">
            <p className="text-text">
              Created: <strong className="text-success">{summary.createdCount}</strong> · Skipped:{' '}
              <strong className="text-accent">{summary.skippedCount}</strong> · Failed:{' '}
              <strong className="text-danger">{summary.failedCount}</strong>
            </p>
            {credentials.length > 0 && (
              <p className="text-xs text-accent">
                Download the temporary passwords CSV now — passwords are kept only in this tab and are never saved or logged on the server.
              </p>
            )}
            {needsPasswordReset.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <p className="text-xs font-semibold uppercase text-muted">
                  Existing Accounts Skipped — Reset Password If Needed ({needsPasswordReset.length})
                </p>
                <ul className="space-y-1 text-xs">
                  {needsPasswordReset.map((acc) => (
                    <li key={acc.id} className="flex items-center justify-between gap-2">
                      <span>{acc.name} ({acc.admissionNo || acc.username})</span>
                      <Link to={`/admin/users/${acc.id}`} className="text-primary hover:underline">
                        Open user
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {failedRows.length > 0 && (
              <div className="space-y-1 border-t border-border pt-3 text-xs text-danger">
                {failedRows.map((f, i) => (
                  <p key={i}>Row #{f.rowIndex} ({f.name}): {f.reason}</p>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
