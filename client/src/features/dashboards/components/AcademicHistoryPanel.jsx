import { Calendar, CheckCircle2, GraduationCap, MessageSquare } from 'lucide-react';
import { Badge, Card, EmptyState } from '../../../components/ui/index.js';

const KIND_LABELS = {
  test: 'Test',
  daily: 'Daily Quiz',
  dpp: 'DPP',
  offline: 'Offline Exam',
};

const RESULT_BADGES = {
  attempted: { label: 'Attempted', variant: 'success' },
  marking_pending: { label: 'Marking pending', variant: 'accent' },
  absent: { label: 'Absent', variant: 'danger' },
  missed: { label: 'Missed', variant: 'danger' },
  optional: { label: 'Optional', variant: 'neutral' },
  not_scored: { label: 'Not scored', variant: 'neutral' },
};

export function AcademicHistoryPanel({ data }) {
  if (!data) return null;
  const years = data.years || [];
  const overall = data.overallAttendance || {};

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <p className="text-xs font-medium text-muted">Overall Attendance</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text tabular-nums">
            {overall.percentage !== null && overall.percentage !== undefined
              ? `${overall.percentage}%`
              : 'No classes yet'}
          </p>
          {overall.total > 0 && (
            <p className="mt-0.5 text-xs text-muted">
              {overall.present} present · {overall.absent} absent ({overall.total} classes)
            </p>
          )}
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Quiz Streak</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text tabular-nums">
            {data.streaks?.currentStreak ?? 0} days
          </p>
          <p className="mt-0.5 text-xs text-muted">
            Longest: {data.streaks?.longestStreak ?? 0} days
          </p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Academic Years</p>
          <p className="mt-1 font-heading text-2xl font-bold text-text tabular-nums">
            {years.length}
          </p>
          {data.scopedToTeacherSubjects && (
            <p className="mt-0.5 text-xs text-accent">Scoped to subjects you currently teach</p>
          )}
        </Card>
      </div>

      {years.length === 0 ? (
        <Card>
          <EmptyState
            icon={GraduationCap}
            title="No academic history yet"
            description="Batches, attendance, and closed test or exam results will appear here across academic years."
          />
        </Card>
      ) : (
        years.map((year) => (
          <Card
            key={year.academicYear}
            title={`Academic Year ${year.academicYear}`}
            description={
              year.attendance?.percentage !== null && year.attendance?.percentage !== undefined
                ? `Attendance: ${year.attendance.percentage}% (${year.attendance.present}/${year.attendance.total})`
                : 'No marked classes yet'
            }
          >
            <div className="space-y-5">
              {/* Batches */}
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  Batches
                </h3>
                {year.enrollments.length === 0 ? (
                  <p className="text-sm text-muted">No batch records.</p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {year.enrollments.map((enr) => (
                      <div key={enr.id} className="rounded-input border border-border bg-bg/50 p-3 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-sm text-text">{enr.batchName}</p>
                          <Badge variant={enr.status === 'active' ? 'success' : 'neutral'}>
                            {enr.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted">
                          {[enr.courseName, enr.courseStream, enr.courseMedium].filter(Boolean).join(' · ')}
                        </p>
                        <p className="text-xs text-muted">
                          From {enr.from} {enr.to ? `to ${enr.to}` : '(ongoing)'}
                        </p>
                        {enr.subjects?.length > 0 && (
                          <p className="text-xs text-text">Subjects: {enr.subjects.join(', ')}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Attendance by subject */}
              {year.attendance?.bySubject?.length > 0 && (
                <div className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Attendance by Subject
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {year.attendance.bySubject.map((sub) => (
                      <div key={sub.subjectId} className="flex items-center justify-between gap-2 rounded-input border border-border bg-bg/40 px-3 py-2 text-sm">
                        <span className="text-text font-medium truncate">{sub.subjectName}</span>
                        <span className="text-xs font-semibold tabular-nums text-text shrink-0">
                          {sub.percentage}% ({sub.present}/{sub.total})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Closed Tests & Exams */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Tests &amp; Exams (Closed / Published Only)
                </h3>
                {year.assessments.length === 0 ? (
                  <p className="text-sm text-muted">No closed tests or exams recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="border-b border-border text-muted">
                          <th className="py-2 pr-3 font-medium">Assessment</th>
                          <th className="py-2 pr-3 font-medium">Subject</th>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Score</th>
                          <th className="py-2 text-right font-medium">Rank</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {year.assessments.map((a) => {
                          const badge = RESULT_BADGES[a.status] || { label: a.status, variant: 'neutral' };
                          return (
                            <tr key={a.id}>
                              <td className="py-2 pr-3 font-medium text-text">{a.title}</td>
                              <td className="py-2 pr-3 text-muted">{a.subjectName}</td>
                              <td className="py-2 pr-3">
                                <Badge variant="neutral">{KIND_LABELS[a.kind] || a.kind}</Badge>
                              </td>
                              <td className="py-2 pr-3 text-muted tabular-nums">{a.date}</td>
                              <td className="py-2 pr-3">
                                {a.status === 'attempted' ? (
                                  <span className="font-semibold tabular-nums text-text">
                                    {a.score} / {a.maxMarks}
                                    {a.percentage !== null ? ` (${a.percentage}%)` : ''}
                                  </span>
                                ) : (
                                  <Badge variant={badge.variant}>{badge.label}</Badge>
                                )}
                              </td>
                              <td className="py-2 text-right tabular-nums text-muted">
                                {a.rank ? `#${a.rank} / ${a.rankedCount}` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </Card>
        ))
      )}

      {/* Remarks (omitted by server for students; visibleToParent only for parents) */}
      {Array.isArray(data.remarks) && data.remarks.length > 0 && (
        <Card
          title="Remarks & Feedback"
          description="Shared notes from faculty and administration."
        >
          <ul className="divide-y divide-border">
            {data.remarks.map((r, idx) => (
              <li key={`${r.id || 'rem'}-${idx}`} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0 text-sm">
                <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-text">{r.text}</p>
                  <p className="text-xs text-muted">
                    {r.byName}
                    {r.at ? ` · ${new Date(r.at).toLocaleDateString('en-IN')}` : ''}
                    {!r.visibleToParent ? ' · Internal (staff only)' : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
