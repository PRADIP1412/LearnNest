import { toISTDateString } from './date.js';

let clockFn = () => new Date();

/** Returns current UTC Date (supports test override via setClock). */
export function getNow() {
  const value = clockFn();
  return value instanceof Date ? new Date(value.getTime()) : new Date(value);
}

/** Overrides the clock for deterministic testing across IST boundaries. */
export function setClock(fnOrDate) {
  if (typeof fnOrDate === 'function') {
    clockFn = fnOrDate;
  } else {
    const fixed = fnOrDate instanceof Date ? fnOrDate.getTime() : new Date(fnOrDate).getTime();
    clockFn = () => new Date(fixed);
  }
}

export function resetClock() {
  clockFn = () => new Date();
}

export function getTodayIST() {
  return toISTDateString(getNow());
}

/**
 * Adds delta calendar days to an IST YYYY-MM-DD date string safely.
 */
export function addDaysIST(dayString, deltaDays) {
  const [y, m, d] = String(dayString).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return toISTDateString(dt);
}

/**
 * Returns ISO day of week in Asia/Kolkata: 1 = Monday .. 7 = Sunday.
 */
export function getISTDayOfWeek(dayString) {
  const [y, m, d] = String(dayString).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const jsDay = dt.getUTCDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  return jsDay === 0 ? 7 : jsDay;
}

/**
 * Converts an IST YYYY-MM-DD date + minutes since midnight into a UTC Date.
 */
export function istMinutesToUTC(dayString, minutes) {
  const [y, m, d] = String(dayString).split('-').map(Number);
  // IST = UTC + 5:30 (330 minutes)
  const utcMs = Date.UTC(y, m - 1, d, 0, 0, 0) + (minutes - 330) * 60 * 1000;
  return new Date(utcMs);
}

export function formatMinutes12h(minutes) {
  const clamped = Math.max(0, Math.min(1440, Number(minutes) || 0));
  const h24 = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function minutesOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

export function dateRangesOverlap(startA, endA, startB, endB) {
  const effEndA = endA || '9999-12-31';
  const effEndB = endB || '9999-12-31';
  return startA <= effEndB && startB <= effEndA;
}
