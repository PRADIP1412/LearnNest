import { useEffect, useMemo, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import { Table as TableIcon } from 'lucide-react';
import { Button, Card } from '../../../components/ui/index.js';
import { formatPaiseToINR } from './SectionFrame.jsx';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend);

function readThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  return {
    text: pick('--color-text', ''),
    muted: pick('--color-muted', ''),
    border: pick('--color-border', ''),
    primary: pick('--color-primary', ''),
    accent: pick('--color-accent', ''),
    success: pick('--color-success', ''),
    danger: pick('--color-danger', ''),
    surface: pick('--color-surface', ''),
  };
}

/**
 * Lazy-loaded Admin charts panel (Chart.js is loaded ONLY on AdminDashboardPage).
 * - Resolves Calm Study Desk CSS variables dynamically whenever Light/Dark theme toggles.
 * - Attendance chart shows Present and Absent ONLY (Correction #3).
 * - Every chart provides an accessible text/table equivalent.
 */
export default function AdminChartsPanel({ charts }) {
  const [themeVersion, setThemeVersion] = useState(0);
  const [showTables, setShowTables] = useState(false);

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((v) => v + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  const colors = useMemo(() => readThemeColors(), [themeVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const collections = charts?.collectionsByMonth || [];
  const outstanding = charts?.outstandingByBatch || [];
  const attendance = charts?.attendancePresentAbsent || [];

  const commonScale = {
    ticks: { color: colors.muted, font: { size: 11 } },
    grid: { color: colors.border },
  };

  const collectionsData = {
    labels: collections.map((m) => m.month),
    datasets: [
      {
        label: 'Collected (INR)',
        data: collections.map((m) => Math.round((m.collected || 0) / 100)),
        backgroundColor: colors.primary,
        borderRadius: 6,
      },
      {
        label: 'Reversed (INR)',
        data: collections.map((m) => Math.round((m.reversed || 0) / 100)),
        backgroundColor: colors.danger,
        borderRadius: 6,
      },
    ],
  };

  const totalPresent = attendance.reduce((s, d) => s + (d.present || 0), 0);
  const totalAbsent = attendance.reduce((s, d) => s + (d.absent || 0), 0);

  const attendanceBarData = {
    labels: attendance.map((d) => d.date.slice(5)),
    datasets: [
      {
        label: 'Present',
        data: attendance.map((d) => d.present),
        backgroundColor: colors.success,
        borderRadius: 4,
      },
      {
        label: 'Absent',
        data: attendance.map((d) => d.absent),
        backgroundColor: colors.danger,
        borderRadius: 4,
      },
    ],
  };

  const palette = [colors.primary, colors.accent, colors.success, colors.danger, colors.muted];
  const outstandingData = {
    labels: outstanding.map((b) => b.batchName),
    datasets: [
      {
        label: 'Outstanding Due (INR)',
        data: outstanding.map((b) => Math.round((b.totalDue || 0) / 100)),
        backgroundColor: outstanding.map((_, idx) => palette[idx % palette.length]),
        borderColor: colors.surface,
        borderWidth: 2,
      },
    ],
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold text-text">Analytics</h2>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={TableIcon}
          onClick={() => setShowTables((v) => !v)}
        >
          {showTables ? 'Hide data tables' : 'Show data tables'}
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 min-w-0">
        {/* Collections vs Reversals (6 months) */}
        <Card className="min-w-0 overflow-hidden" title="Collections vs Reversals (6 Months)" description="Gross collected and reversals recorded on their own IST date.">
          {collections.every((m) => m.collected === 0 && m.reversed === 0) ? (
            <p className="text-sm text-muted py-6 text-center">No fee collections recorded in the last 6 months.</p>
          ) : (
            <div className="relative h-60 w-full min-w-0 overflow-hidden">
              <Bar
                aria-label="6-month collections versus reversals bar chart"
                data={collectionsData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  resizeDelay: 50,
                  plugins: { legend: { labels: { color: colors.text } } },
                  scales: { x: { ...commonScale, grid: { display: false } }, y: commonScale },
                }}
              />
            </div>
          )}
          <div className={showTables ? 'mt-4 overflow-x-auto' : 'sr-only'}>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="py-1.5 pr-3">Month</th>
                  <th className="py-1.5 pr-3">Collected</th>
                  <th className="py-1.5">Reversed</th>
                </tr>
              </thead>
              <tbody>
                {collections.map((m) => (
                  <tr key={m.month} className="border-b border-border/60">
                    <td className="py-1.5 pr-3">{m.month}</td>
                    <td className="py-1.5 pr-3">{formatPaiseToINR(m.collected)}</td>
                    <td className="py-1.5">{formatPaiseToINR(m.reversed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Attendance 30d (Present vs Absent ONLY) */}
        <Card
          className="min-w-0 overflow-hidden"
          title="Attendance Overview (Last 30 Days)"
          description={`Confirmed non-cancelled classes: ${totalPresent} present, ${totalAbsent} absent.`}
        >
          {totalPresent === 0 && totalAbsent === 0 ? (
            <p className="text-sm text-muted py-6 text-center">No attendance marked in the last 30 days.</p>
          ) : (
            <div className="relative h-60 w-full min-w-0 overflow-hidden">
              <Bar
                aria-label="Last 30 days attendance present and absent bar chart"
                data={attendanceBarData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  resizeDelay: 50,
                  plugins: { legend: { labels: { color: colors.text } } },
                  scales: {
                    x: { ...commonScale, stacked: true, grid: { display: false } },
                    y: { ...commonScale, stacked: true, beginAtZero: true },
                  },
                }}
              />
            </div>
          )}
          <div className={showTables ? 'mt-4 overflow-x-auto' : 'sr-only'}>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="py-1.5 pr-3">Date</th>
                  <th className="py-1.5 pr-3">Present</th>
                  <th className="py-1.5">Absent</th>
                </tr>
              </thead>
              <tbody>
                {attendance.map((d) => (
                  <tr key={d.date} className="border-b border-border/60">
                    <td className="py-1.5 pr-3">{d.date}</td>
                    <td className="py-1.5 pr-3">{d.present}</td>
                    <td className="py-1.5">{d.absent}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Outstanding Fees by Batch */}
      <Card className="min-w-0 overflow-hidden" title="Outstanding Fees by Batch" description="Top batches with pending principal and fine dues.">
        {outstanding.length === 0 ? (
          <p className="text-sm text-muted py-6 text-center">No outstanding fee dues across batches.</p>
        ) : (
          <div className="grid gap-6 md:grid-cols-[260px_1fr] md:items-center min-w-0">
            <div className="relative mx-auto h-56 w-56 max-w-full min-w-0 overflow-hidden">
              <Doughnut
                aria-label="Outstanding fees by batch chart"
                data={outstandingData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  resizeDelay: 50,
                  plugins: { legend: { display: false } },
                }}
              />
            </div>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="py-2 pr-3 font-medium">Batch</th>
                    <th className="py-2 pr-3 font-medium">Students</th>
                    <th className="py-2 text-right font-medium">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {outstanding.map((b) => (
                    <tr key={b.batchName}>
                      <td className="py-2 pr-3 font-medium text-text">{b.batchName}</td>
                      <td className="py-2 pr-3 text-muted tabular-nums">{b.studentCount}</td>
                      <td className="py-2 text-right font-semibold text-text tabular-nums">
                        {formatPaiseToINR(b.totalDue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
