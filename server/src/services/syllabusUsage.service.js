/**
 * Central "is in use" check for syllabus units and topics.
 *
 * Sections 2.3–6 register checkers (lectures, materials, assignments, questions,
 * doubts, revisionItems) here so every syllabus confirm/retire decision uses a
 * single authoritative check.
 */

const usageCheckers = new Map();

export function registerSyllabusUsageChecker(name, fn) {
  if (!name || typeof fn !== 'function') {
    throw new TypeError('Usage checker requires a name and function');
  }
  usageCheckers.set(name, fn);
}

export function unregisterSyllabusUsageChecker(name) {
  usageCheckers.delete(name);
}

export function clearCustomSyllabusUsageCheckers() {
  usageCheckers.clear();
}

/**
 * Checks whether a unit or topic is referenced anywhere in the system.
 * Returns { inUse: boolean, refs: string[] }.
 */
export async function checkSyllabusItemInUse({ subjectId, unitId = null, topicId = null, session = null }) {
  const refs = [];
  for (const [name, checker] of usageCheckers.entries()) {
    const used = await checker({
      subjectId: String(subjectId),
      unitId: unitId ? String(unitId) : null,
      topicId: topicId ? String(topicId) : null,
      session,
    });
    if (used) refs.push(name);
  }
  return {
    inUse: refs.length > 0,
    refs,
  };
}

/**
 * Batch helper that evaluates usage for a list of { unitId, topicId } targets.
 */
export async function checkSyllabusItemsInUse({ subjectId, items = [], session = null }) {
  const result = new Map();
  for (const item of items) {
    const key = item.topicId ? `topic:${item.topicId}` : `unit:${item.unitId}`;
    const status = await checkSyllabusItemInUse({
      subjectId,
      unitId: item.unitId || null,
      topicId: item.topicId || null,
      session,
    });
    result.set(key, status);
  }
  return result;
}
