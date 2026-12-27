import { useEffect, useState } from 'react';
import { Eye, EyeOff, MessageSquarePlus, Plus, Save, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Select,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import {
  formatCourseLabel,
  useAddRemarkMutation,
  useSubjectsQuery,
} from '../../academics/api/useAcademics.js';

const DAYS = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 7, label: 'Sunday' },
];

function minToTime(min = 0) {
  const h = String(Math.floor(min / 60)).padStart(2, '0');
  const m = String(min % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function timeToMin(str = '00:00') {
  const [h, m] = String(str).split(':').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function TeacherAcademicCard({ user, updateMutation }) {
  const { toast } = useToast();
  const subjectsQuery = useSubjectsQuery({ limit: 500 });
  const [subjectIds, setSubjectIds] = useState([]);
  const [availability, setAvailability] = useState([]);
  const [mediumFilter, setMediumFilter] = useState('');
  const [standardFilter, setStandardFilter] = useState('');

  useEffect(() => {
    setSubjectIds(user.teacherProfile?.subjectIds || []);
    setAvailability(user.teacherProfile?.availability || []);
  }, [user]);

  const allSubjects = subjectsQuery.data?.subjects || [];
  const standardOptions = Array.from(
    new Set(allSubjects.map((s) => s.course?.name).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const selectableSubjects = allSubjects.filter((s) => {
    if (s.status !== 'active' && !subjectIds.includes(s.id)) return false;
    if (mediumFilter && (s.course?.medium || 'English') !== mediumFilter) return false;
    if (standardFilter && s.course?.name !== standardFilter) return false;
    return true;
  });

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync({
        teacherProfile: {
          subjectIds,
          availability: availability.map((a) => ({
            day: Number(a.day),
            startMin: Number(a.startMin),
            endMin: Number(a.endMin),
          })),
        },
      });
      toast({ tone: 'success', title: 'Teacher subjects & availability saved' });
    } catch (err) {
      toast({ tone: 'error', title: 'Save failed', message: err?.message });
    }
  };

  return (
    <Card
      title="Qualified Subjects & Availability"
      description="Teachers can only be assigned to batch subjects listed here. Availability helps prevent clashes in Section 2.2."
    >
      <div className="space-y-5">
        <fieldset className="space-y-2.5">
          <legend className="text-sm font-medium text-text">
            Qualified Subjects ({subjectIds.length} selected)
          </legend>
          <div className="grid gap-2 sm:grid-cols-2 max-w-md">
            <Select
              aria-label="Filter subjects by medium"
              value={mediumFilter}
              onChange={(e) => setMediumFilter(e.target.value)}
              options={[
                { value: '', label: 'All mediums' },
                { value: 'English', label: 'English' },
                { value: 'Gujarati', label: 'Gujarati' },
              ]}
            />
            <Select
              aria-label="Filter subjects by standard"
              value={standardFilter}
              onChange={(e) => setStandardFilter(e.target.value)}
              options={[
                { value: '', label: 'All standards' },
                ...standardOptions.map((st) => ({ value: st, label: st })),
              ]}
            />
          </div>
          {selectableSubjects.length === 0 ? (
            <p className="text-sm text-muted">No matching subjects. Adjust the filters or add subjects in Academics first.</p>
          ) : (
            <div className="flex flex-wrap gap-2.5 pt-1 max-h-64 overflow-y-auto">
              {selectableSubjects.map((s) => (
                <label
                  key={s.id}
                  className="flex items-center gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm text-text cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={subjectIds.includes(s.id)}
                    onChange={(e) => {
                      setSubjectIds((prev) =>
                        e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)
                      );
                    }}
                  />
                  <span>
                    {s.name}
                    {s.course ? ` (${formatCourseLabel(s.course)})` : ''}
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <div className="space-y-2.5">
          <p className="text-sm font-medium text-text">Weekly Availability</p>
          {availability.map((slot, idx) => (
            <div key={idx} className="grid gap-2.5 sm:grid-cols-[1fr_130px_130px_auto] sm:items-end">
              <Select
                aria-label="Day"
                value={slot.day}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setAvailability((prev) =>
                    prev.map((a, i) => (i === idx ? { ...a, day: val } : a))
                  );
                }}
                options={DAYS}
              />
              <input
                type="time"
                aria-label="Start time"
                value={minToTime(slot.startMin)}
                onChange={(e) => {
                  const val = timeToMin(e.target.value);
                  setAvailability((prev) =>
                    prev.map((a, i) => (i === idx ? { ...a, startMin: val } : a))
                  );
                }}
                className="h-10 rounded-input border border-border bg-surface px-3 text-sm text-text"
              />
              <input
                type="time"
                aria-label="End time"
                value={minToTime(slot.endMin)}
                onChange={(e) => {
                  const val = timeToMin(e.target.value);
                  setAvailability((prev) =>
                    prev.map((a, i) => (i === idx ? { ...a, endMin: val } : a))
                  );
                }}
                className="h-10 rounded-input border border-border bg-surface px-3 text-sm text-text"
              />
              <Button
                variant="ghost"
                size="sm"
                className="h-10 text-danger hover:bg-danger/10"
                aria-label="Remove slot"
                onClick={() => setAvailability((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              leftIcon={Plus}
              onClick={() =>
                setAvailability((prev) => [...prev, { day: 1, startMin: 540, endMin: 720 }])
              }
            >
              Add Slot
            </Button>
            <Button
              type="button"
              size="sm"
              leftIcon={Save}
              loading={updateMutation.isPending}
              onClick={handleSave}
            >
              Save Academic Profile
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

export function AdminStudentRemarksCard({ student }) {
  const { toast } = useToast();
  const addRemark = useAddRemarkMutation(student.id);
  const [text, setText] = useState('');
  const [visibleToParent, setVisibleToParent] = useState(false);
  const remarks = student.studentProfile?.remarks || [];

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await addRemark.mutateAsync({ text: text.trim(), visibleToParent });
      setText('');
      setVisibleToParent(false);
      toast({ tone: 'success', title: 'Remark added' });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  return (
    <Card title="Teacher Remarks" description="Students never see remarks. Parents see only remarks marked visible.">
      <div className="space-y-4">
        <form onSubmit={handleAdd} className="space-y-3">
          <Textarea
            label="Add remark"
            required
            rows={2}
            placeholder="Write a remark..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={visibleToParent}
                onChange={(e) => setVisibleToParent(e.target.checked)}
              />
              <span>Visible to parent</span>
            </label>
            <Button type="submit" size="sm" leftIcon={MessageSquarePlus} loading={addRemark.isPending}>
              Add Remark
            </Button>
          </div>
        </form>

        {remarks.length === 0 ? (
          <p className="text-sm text-muted">No remarks recorded yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {remarks.map((r, idx) => (
              <li key={idx} className="rounded-input border border-border bg-bg p-3 text-sm space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-text">
                    {r.teacherName || 'Staff'} ({r.teacherRole || 'staff'})
                  </span>
                  <Badge
                    variant={r.visibleToParent ? 'success' : 'neutral'}
                    icon={r.visibleToParent ? Eye : EyeOff}
                  >
                    {r.visibleToParent ? 'Parent visible' : 'Internal only'}
                  </Badge>
                </div>
                <p className="text-text">{r.text}</p>
                <p className="text-xs text-muted">
                  {new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
