/**
 * Pure, dependency-free helpers for FE5 question types:
 * - Numerical: exact BigInt scaled decimal arithmetic (ZERO float errors!)
 * - Fill-in-the-blank: Unicode NFC normalization (Gujarati & Hindi safe, preserves ZWJ/ZWNJ)
 * - Descriptive: plain text length / blank checks + partial-credit correctness rule
 */

export const NUMERICAL_SCALE = 6;
export const NUMERICAL_FACTOR = 10n ** BigInt(NUMERICAL_SCALE);
export const NUMERICAL_MAX_LEN = 20;
export const NUMERICAL_FORMAT_HINT = 'Enter a number (optional - sign, up to 6 decimals, max 20 chars). Example: -12.50';

const STRICT_DECIMAL_RE = /^[+-]?\d+(?:\.\d{1,6})?$/;
const NON_NEG_DECIMAL_RE = /^\d+(?:\.\d{1,6})?$/;

/**
 * Parses a decimal string into a scaled BigInt (`value * 10^6`).
 * Returns null if incomplete or invalid (e.g. "-", "3.", "abc", ">6 decimals").
 */
export function parseDecimalToScaled(input, { allowNegative = true } = {}) {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw || raw.length > NUMERICAL_MAX_LEN) return null;
  const re = allowNegative ? STRICT_DECIMAL_RE : NON_NEG_DECIMAL_RE;
  if (!re.test(raw)) return null;

  const neg = raw.startsWith('-');
  const unsigned = raw.startsWith('-') || raw.startsWith('+') ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(NUMERICAL_SCALE, '0');
  const mag = BigInt(intPart) * NUMERICAL_FACTOR + BigInt(paddedFrac);
  return neg && mag !== 0n ? -mag : mag;
}

export function isValidNumericalString(input, { allowNegative = true } = {}) {
  return parseDecimalToScaled(input, { allowNegative }) !== null;
}

/**
 * Exact BigInt comparison for numerical answers.
 * Returns null if student input is blank/incomplete/invalid (treated as unanswered — NO negative marks!).
 */
export function compareNumericalAnswer({ studentInput, target, tolerance = '0' }) {
  const sScaled = parseDecimalToScaled(studentInput, { allowNegative: true });
  if (sScaled === null) return null;
  const tScaled = parseDecimalToScaled(target, { allowNegative: true });
  const tolScaled = parseDecimalToScaled(tolerance ?? '0', { allowNegative: false }) ?? 0n;
  if (tScaled === null) return null;
  const diff = sScaled >= tScaled ? sScaled - tScaled : tScaled - sScaled;
  return diff <= tolScaled;
}

/**
 * Unicode NFC normalization safe for English, Gujarati, and Hindi.
 * Preserves Indic vowel marks (matras) and ZWJ/ZWNJ joiners.
 */
export function normalizeBlankAnswer(input, { caseSensitive = false } = {}) {
  if (input === null || input === undefined) return '';
  const nfc = String(input).normalize('NFC').replace(/\s+/gu, ' ').trim();
  return caseSensitive ? nfc : nfc.toLowerCase();
}

export function matchesFillBlankAnswer({ studentInput, acceptedAnswers = [], caseSensitive = false }) {
  const norm = normalizeBlankAnswer(studentInput, { caseSensitive });
  if (!norm) return null;
  const allowed = new Set(
    (acceptedAnswers || [])
      .map((a) => normalizeBlankAnswer(a, { caseSensitive }))
      .filter(Boolean)
  );
  return allowed.has(norm);
}

/**
 * Determines whether an answer row counts as "answered" across ALL question types.
 */
export function isAnswerProvided(ans) {
  if (!ans) return false;
  if (Array.isArray(ans.selected) && ans.selected.length > 0) return true;
  if (typeof ans.numericAnswer === 'string' && ans.numericAnswer.trim() !== '') return true;
  if (typeof ans.textAnswer === 'string' && ans.textAnswer.trim() !== '') return true;
  return false;
}

/**
 * Descriptive correctness mapping (Answer #1):
 * - full marks (marksCents >= maxMarksCents) -> true
 * - strictly below half (marksCents * 2 < maxMarksCents) -> false (counts as wrong in Revision Loop)
 * - anything between (half <= marks < full) -> null
 */
export function descriptiveIsCorrect(marksCents, maxMarksCents) {
  if (marksCents === null || marksCents === undefined || maxMarksCents <= 0) return null;
  if (marksCents >= maxMarksCents) return true;
  if (marksCents * 2 < maxMarksCents) return false;
  return null;
}

export function isAttemptMarkingPending(attempt) {
  return attempt?.gradingStatus === 'pending';
}
