import { Counter } from '../models/Counter.js';
import { getISTToday } from '../utils/date.js';

export const RESERVED_STUDENT_ID_RE = /^ln\d{4}-\d{4,}$/i;

export function isReservedStudentIdFormat(value) {
  return RESERVED_STUDENT_ID_RE.test(String(value || '').trim());
}

/**
 * Atomically increments and returns the next sequence number for a key.
 * Omit session for permanent sequences (like student IDs) so rolled-back
 * transactions never reuse an allocated ID.
 */
export async function nextSequence(key, { session, expiresAt } = {}) {
  const update = { $inc: { value: 1 } };
  if (expiresAt) {
    update.$setOnInsert = { expiresAt };
  }

  const options = {
    upsert: true,
    returnDocument: 'after',
  };
  if (session) {
    options.session = session;
  }

  const doc = await Counter.findOneAndUpdate({ key }, update, options).lean();
  return doc.value;
}

/**
 * Generates a unique, permanent student admission ID (e.g. LN2026-0001).
 * Intentionally runs outside user-creation transactions so failed admissions
 * never cause an ID to be reused.
 */
export async function generateStudentAdmissionNo(now = new Date()) {
  const year = getISTToday(now).slice(0, 4);
  const seq = await nextSequence(`student_id:${year}`);
  return `LN${year}-${String(seq).padStart(4, '0')}`;
}
