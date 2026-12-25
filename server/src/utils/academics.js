export const ACADEMIC_YEAR_RE = /^(\d{4})-(\d{2})$/;

export function isValidAcademicYear(value) {
  const match = String(value || '').trim().match(ACADEMIC_YEAR_RE);
  if (!match) return false;
  const startYear = Number.parseInt(match[1], 10);
  const endShort = Number.parseInt(match[2], 10);
  return endShort === (startYear + 1) % 100;
}

export function getAcademicStartYear(value) {
  const match = String(value || '').trim().match(ACADEMIC_YEAR_RE);
  if (!match) return NaN;
  return Number.parseInt(match[1], 10);
}

export function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
