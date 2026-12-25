export const IST_TIMEZONE = 'Asia/Kolkata';

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istDisplayDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const istDisplayDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const DAY_STRING_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns current UTC Date object. */
export function nowUTC() {
  return new Date();
}

/** Converts a Date or ISO string to an IST YYYY-MM-DD day string. */
export function toISTDateString(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date passed to toISTDateString');
  }
  return istDateFormatter.format(date);
}

/** Returns today's date in Asia/Kolkata as YYYY-MM-DD. */
export function getISTToday(now = new Date()) {
  return toISTDateString(now);
}

/**
 * Converts an IST YYYY-MM-DD day string into UTC start/end Date bounds.
 * IST is UTC+05:30 with no daylight saving time.
 */
export function getISTDayBoundsUTC(dayString) {
  if (!DAY_STRING_RE.test(dayString)) {
    throw new RangeError('dayString must be in YYYY-MM-DD format');
  }
  const start = new Date(`${dayString}T00:00:00.000+05:30`);
  const end = new Date(`${dayString}T23:59:59.999+05:30`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new RangeError('Invalid calendar date passed to getISTDayBoundsUTC');
  }
  return { start, end };
}

export function isValidDateString(dayString) {
  if (!DAY_STRING_RE.test(String(dayString || ''))) return false;
  try {
    const { start } = getISTDayBoundsUTC(dayString);
    return toISTDateString(start) === dayString;
  } catch {
    return false;
  }
}

export function formatISTDate(input) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return istDisplayDateFormatter.format(date);
}

export function formatISTDateTime(input) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return istDisplayDateTimeFormatter.format(date);
}
