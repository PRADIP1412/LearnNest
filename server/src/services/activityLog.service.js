import { ActivityLog } from '../models/ActivityLog.js';

const FORBIDDEN_KEYS = new Set([
  'password',
  'passwordhash',
  'temporarypassword',
  'temppassword',
  'newpassword',
  'currentpassword',
  'token',
  'resettoken',
  'resettokenhash',
  'resetexpiry',
  'tokenversion',
  'url',
  'downloadurl',
  'secure_url',
  'signature',
  'apikey',
  'api_key',
]);

export function sanitizeAuditValue(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return value;
  if (typeof value.toHexString === 'function') return value.toHexString();

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item));
  }

  const cleaned = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (val === undefined) continue;
    cleaned[key] = sanitizeAuditValue(val);
  }
  return cleaned;
}

/**
 * Computes a diff containing ONLY changed keys between before and after objects,
 * with all passwords, tokens, and document links stripped.
 */
export function computeChangedFields(before, after) {
  const safeBefore = before ? sanitizeAuditValue(before) : undefined;
  const safeAfter = after ? sanitizeAuditValue(after) : undefined;

  if (!safeBefore && !safeAfter) {
    return { before: undefined, after: undefined, hasChanges: false };
  }
  if (!safeBefore) {
    const hasKeys = typeof safeAfter === 'object' && Object.keys(safeAfter).length > 0;
    return { before: undefined, after: safeAfter, hasChanges: hasKeys };
  }
  if (!safeAfter) {
    const hasKeys = typeof safeBefore === 'object' && Object.keys(safeBefore).length > 0;
    return { before: safeBefore, after: undefined, hasChanges: hasKeys };
  }

  const diffBefore = {};
  const diffAfter = {};
  const allKeys = new Set([
    ...Object.keys(safeBefore),
    ...Object.keys(safeAfter),
  ]);

  for (const key of allKeys) {
    const bVal = safeBefore[key];
    const aVal = safeAfter[key];
    if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
      if (bVal !== undefined) diffBefore[key] = bVal;
      if (aVal !== undefined) diffAfter[key] = aVal;
    }
  }

  const hasChanges =
    Object.keys(diffBefore).length > 0 || Object.keys(diffAfter).length > 0;

  return {
    before: hasChanges ? diffBefore : undefined,
    after: hasChanges ? diffAfter : undefined,
    hasChanges,
  };
}

/**
 * Records an activity log entry storing only changed fields and zero secrets/links.
 * Accepts an optional Mongoose transaction session.
 */
export async function recordActivity({
  actorId,
  action,
  entity,
  entityId,
  before,
  after,
  session,
  requireDiff = false,
}) {
  const { before: diffBefore, after: diffAfter, hasChanges } =
    computeChangedFields(before, after);

  if (requireDiff && !hasChanges) {
    return null;
  }

  const payload = {
    actorId,
    action,
    entity,
    entityId,
    before: diffBefore,
    after: diffAfter,
  };

  if (session) {
    const [created] = await ActivityLog.create([payload], { session });
    return created;
  }
  return ActivityLog.create(payload);
}
