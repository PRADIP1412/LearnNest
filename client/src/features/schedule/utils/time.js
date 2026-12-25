export const DAY_OPTIONS = [
  { value: '1', label: 'Monday', short: 'Mon' },
  { value: '2', label: 'Tuesday', short: 'Tue' },
  { value: '3', label: 'Wednesday', short: 'Wed' },
  { value: '4', label: 'Thursday', short: 'Thu' },
  { value: '5', label: 'Friday', short: 'Fri' },
  { value: '6', label: 'Saturday', short: 'Sat' },
  { value: '7', label: 'Sunday', short: 'Sun' },
];

export function dayLabel(day) {
  return DAY_OPTIONS.find((d) => Number(d.value) === Number(day))?.label || `Day ${day}`;
}

export function dayShort(day) {
  return DAY_OPTIONS.find((d) => Number(d.value) === Number(day))?.short || `D${day}`;
}

export function minutesToTimeInput(minutes) {
  const total = Math.max(0, Math.min(1439, Number(minutes) || 0));
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function timeInputToMinutes(str) {
  if (!str || !String(str).includes(':')) return 540;
  const [hh, mm] = String(str).split(':').map(Number);
  return Math.max(0, Math.min(1440, (hh || 0) * 60 + (mm || 0)));
}

export function formatMinutes12h(minutes) {
  const total = Math.max(0, Math.min(1440, Number(minutes) || 0));
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function getTodayISTClient() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function forecastBadgeVariant(status) {
  if (status === 'completed' || status === 'on_track') return 'success';
  if (status === 'at_risk') return 'danger';
  if (status === 'no_schedule') return 'accent';
  return 'neutral';
}

export function topicStatusBadgeVariant(status) {
  if (status === 'completed') return 'success';
  if (status === 'partial') return 'accent';
  return 'neutral';
}

export function topicStatusLabel(status) {
  if (status === 'completed') return 'Completed';
  if (status === 'partial') return 'Partial';
  return 'Pending';
}
