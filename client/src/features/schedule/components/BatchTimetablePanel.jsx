import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  useToast,
} from '../../../components/ui/index.js';
import { useSaveBatchSlotsMutation } from '../api/useSchedule.js';
import {
  DAY_OPTIONS,
  dayLabel,
  formatMinutes12h,
  getTodayISTClient,
  minutesToTimeInput,
  timeInputToMinutes,
} from '../utils/time.js';

export function BatchTimetablePanel({ batch, onReload }) {
  const { toast } = useToast();
  const saveSlots = useSaveBatchSlotsMutation(batch.id);
  const todayIST = getTodayISTClient();

  const [effectiveFrom, setEffectiveFrom] = useState(todayIST);
  const [rows, setRows] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [conflictMsg, setConflictMsg] = useState('');

  const teaching = batch.teaching || [];

  useEffect(() => {
    const activeSlots = (batch.slots || []).filter(
      (s) => !s.validTo || s.validTo >= todayIST
    );
    setRows(
      activeSlots.map((s) => ({
        _id: s._id,
        localKey: s._id,
        day: String(s.day),
        startTime: minutesToTimeInput(s.startMin),
        endTime: minutesToTimeInput(s.endMin),
        subjectId: s.subjectId,
        validFrom: s.validFrom,
      }))
    );
  }, [batch.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const closedSlots = (batch.slots || []).filter(
    (s) => s.validTo && s.validTo < todayIST
  );

  const addRow = () => {
    const firstSubj = teaching[0]?.subjectId || '';
    setRows((prev) => [
      ...prev,
      {
        _id: undefined,
        localKey: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        day: '1',
        startTime: '09:00',
        endTime: '10:00',
        subjectId: firstSubj,
      },
    ]);
  };

  const handleSave = async () => {
    setConflictMsg('');
    try {
      const res = await saveSlots.mutateAsync({
        expectedRevision: batch.revision ?? 0,
        effectiveFrom,
        slots: rows.map((r) => ({
          ...(r._id ? { _id: r._id } : {}),
          day: Number(r.day),
          startMin: timeInputToMinutes(r.startTime),
          endMin: timeInputToMinutes(r.endTime),
          subjectId: r.subjectId,
        })),
      });
      setWarnings(res.warnings || []);
      toast({
        tone: res.warnings?.length ? 'warning' : 'success',
        title: 'Timetable saved',
        message: res.warnings?.length
          ? `${res.warnings.length} teacher availability warning(s) shown below.`
          : 'Past and already-started classes today keep their original schedule.',
      });
    } catch (err) {
      if (err?.code === 'REVISION_CONFLICT') {
        setConflictMsg(err.message);
      } else {
        toast({ tone: 'error', title: 'Cannot save timetable', message: err?.message });
      }
    }
  };

  return (
    <Card
      title="Weekly Timetable"
      description="Changes close old slots and create new ones from the effective date forward. Past classes and already-started classes today never change."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" leftIcon={Plus} disabled={teaching.length === 0 || batch.status !== 'active'} onClick={addRow}>
            Add Slot
          </Button>
          <Button size="sm" leftIcon={Save} loading={saveSlots.isPending} disabled={batch.status !== 'active'} onClick={handleSave}>
            Save Timetable
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {conflictMsg && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            <span>{conflictMsg}</span>
            <Button size="sm" variant="secondary" leftIcon={RefreshCw} onClick={onReload}>Reload</Button>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-xs text-text space-y-1">
            <p className="font-semibold inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              Availability warnings (saved, review recommended):
            </p>
            {warnings.map((w, i) => (
              <p key={i} className="text-muted">• {w.message}</p>
            ))}
          </div>
        )}

        <div className="max-w-xs">
          <Input
            label="Effective from (IST)"
            type="date"
            min={todayIST}
            value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            hint="Cannot be in the past."
          />
        </div>

        {teaching.length === 0 ? (
          <EmptyState
            title="Assign teachers first"
            description="Every timetable slot requires a subject with an assigned teacher in this batch."
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No timetable slots yet"
            description="Click Add Slot to set the weekly class schedule."
          />
        ) : (
          <div className="space-y-2.5">
            {rows.map((row, idx) => (
              <div
                key={row.localKey}
                className="grid gap-2 rounded-input border border-border bg-bg/50 p-3 sm:grid-cols-[140px_1fr_115px_115px_auto] sm:items-end"
              >
                <Select
                  label={idx === 0 ? 'Day' : undefined}
                  aria-label="Day of week"
                  value={row.day}
                  options={DAY_OPTIONS.map((d) => ({ value: d.value, label: d.label }))}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, day: e.target.value } : r)))
                  }
                />
                <Select
                  label={idx === 0 ? 'Subject' : undefined}
                  aria-label="Subject"
                  value={row.subjectId}
                  options={teaching.map((t) => ({
                    value: t.subjectId,
                    label: `${t.subjectName} (${t.teacherName})`,
                  }))}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, subjectId: e.target.value } : r)))
                  }
                />
                <Input
                  label={idx === 0 ? 'Start' : undefined}
                  aria-label="Start time"
                  type="time"
                  value={row.startTime}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, startTime: e.target.value } : r)))
                  }
                />
                <Input
                  label={idx === 0 ? 'End' : undefined}
                  aria-label="End time"
                  type="time"
                  value={row.endTime}
                  onChange={(e) =>
                    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, endTime: e.target.value } : r)))
                  }
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Remove slot"
                  className="text-danger hover:bg-danger/10"
                  onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        )}

        {closedSlots.length > 0 && (
          <div className="border-t border-border pt-3 space-y-1.5">
            <p className="text-xs font-semibold uppercase text-muted">Closed slot history</p>
            <div className="flex flex-wrap gap-2">
              {closedSlots.map((s) => (
                <Badge key={s._id} variant="neutral">
                  {dayLabel(s.day)} {formatMinutes12h(s.startMin)}–{formatMinutes12h(s.endMin)} · {s.subjectName} ({s.validFrom} to {s.validTo})
                </Badge>
              ))}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
