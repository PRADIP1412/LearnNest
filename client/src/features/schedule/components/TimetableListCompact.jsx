import { Calendar, Clock } from 'lucide-react';
import { Badge, Card, EmptyState } from '../../../components/ui/index.js';
import { useEventsQuery } from '../api/useSchedule.js';
import { dayShort, formatMinutes12h, getTodayISTClient } from '../utils/time.js';

export function TimetableListCompact({ slots = [], title = 'Weekly Timetable' }) {
  const todayIST = getTodayISTClient();
  const activeSlots = slots
    .filter((s) => !s.validTo || s.validTo >= todayIST)
    .sort((a, b) => a.day - b.day || a.startMin - b.startMin);

  return (
    <Card title={title}>
      {activeSlots.length === 0 ? (
        <EmptyState icon={Clock} title="No timetable slots published yet" />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {activeSlots.map((slot) => (
            <li key={slot._id} className="flex items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-text truncate">{slot.subjectName || 'Subject'}</p>
                <p className="text-xs text-muted">
                  {dayShort(slot.day)} · {formatMinutes12h(slot.startMin)}–{formatMinutes12h(slot.endMin)}
                </p>
              </div>
              <Badge variant="neutral">{dayShort(slot.day)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function UpcomingEventsCompact() {
  const todayIST = getTodayISTClient();
  const eventsQuery = useEventsQuery({ fromDate: todayIST, limit: 10 });
  const events = eventsQuery.data?.events || [];

  if (eventsQuery.isPending || eventsQuery.isError || events.length === 0) {
    return null;
  }

  return (
    <Card title="Upcoming Calendar Events">
      <ul className="space-y-2">
        {events.map((ev) => (
          <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm">
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium text-text truncate">{ev.title}</p>
                <p className="text-xs text-muted">
                  {ev.fromDate === ev.toDate ? ev.fromDate : `${ev.fromDate} → ${ev.toDate}`}
                </p>
              </div>
            </div>
            <div className="flex gap-1.5">
              <Badge variant={ev.kind === 'holiday' ? 'danger' : ev.kind === 'exam' ? 'accent' : 'primary'}>
                {ev.kind.charAt(0).toUpperCase() + ev.kind.slice(1)}
              </Badge>
              {ev.blocksClasses && <Badge variant="neutral">No classes</Badge>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
