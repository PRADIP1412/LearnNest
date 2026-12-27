import { z } from 'zod';

export const ACADEMIC_YEAR_RE = /^(\d{4})-(\d{2})$/;
// Matches letters plus Gujarati/Hindi/Unicode combining vowel marks (matras).
export const HAS_LETTER_RE = /[\p{L}\p{M}]/u;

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

/**
 * Trims leading/trailing whitespace and collapses internal runs of whitespace to a single space.
 */
export function normalizeDisplayName(value) {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Canonical key for case-insensitive, whitespace-normalized equality checks.
 */
export function normalizeKey(value) {
  return normalizeDisplayName(value).toLowerCase();
}

export function hasLetter(value) {
  // Require at least one base Unicode letter (supports Latin, Gujarati, Devanagari with vowel marks).
  return /\p{L}/u.test(String(value ?? '').normalize('NFC'));
}

export function makeAcademicEntityNameSchema(label = 'Name') {
  return z
    .string({ error: `${label} is required` })
    .transform((val) => normalizeDisplayName(val))
    .refine((val) => val.length >= 2, {
      error: `${label} must be between 2 and 60 characters`,
    })
    .refine((val) => val.length <= 60, {
      error: `${label} must be between 2 and 60 characters`,
    })
    .refine((val) => hasLetter(val), {
      error: `${label} must contain at least one letter`,
    });
}

export function makeOptionalStreamSchema() {
  return z
    .string()
    .transform((val) => normalizeDisplayName(val))
    .refine((val) => val === '' || (val.length >= 2 && val.length <= 60), {
      error: 'Stream must be empty or between 2 and 60 characters',
    })
    .refine((val) => val === '' || hasLetter(val), {
      error: 'Stream must contain at least one letter',
    });
}

export function makeSyllabusTitleSchema(label = 'Title') {
  return z
    .string({ error: `${label} is required` })
    .transform((val) => normalizeDisplayName(val))
    .refine((val) => val.length >= 2, {
      error: `${label} must be between 2 and 200 characters`,
    })
    .refine((val) => val.length <= 200, {
      error: `${label} must be between 2 and 200 characters`,
    })
    .refine((val) => hasLetter(val), {
      error: `${label} must contain at least one letter`,
    });
}
