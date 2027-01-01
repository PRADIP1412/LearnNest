/**
 * Unicode-safe tokenizer & similarity scorer for similar solved doubts (FE7).
 * - Supports English, Gujarati, and Hindi (preserves combining marks / matras via \p{M}).
 * - Pure JS, zero AI, zero external packages.
 */
const STOPWORDS = new Set([
  // English
  'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might',
  'must', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'into', 'like',
  'through', 'after', 'over', 'between', 'out', 'against', 'during', 'without', 'before',
  'under', 'around', 'among', 'and', 'but', 'or', 'nor', 'so', 'yet', 'both', 'either',
  'neither', 'not', 'only', 'own', 'same', 'than', 'too', 'very', 'just', 'about', 'how',
  'what', 'why', 'when', 'where', 'which', 'who', 'whom', 'whose', 'this', 'that', 'these',
  'those', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'me', 'you', 'us', 'them',
  'please', 'help', 'explain', 'doubt', 'question', 'tell', 'know', 'need', 'find', 'get',
  'an', 'it', 'if', 'we', 'he', 'she', 'they',
  // Gujarati common filler words
  'અને', 'પણ', 'તો', 'કે', 'શું', 'છે', 'છો', 'છું', 'હતું', 'હતી', 'હતા', 'હોય', 'નથી',
  'આ', 'તે', 'એ', 'માં', 'થી', 'પર', 'માટે', 'સાથે', 'દ્વારા', 'કરો', 'કરી', 'કરવું',
  'કેમ', 'કેવી', 'કેવું', 'કેવા', 'ક્યારે', 'ક્યાં', 'કોણ', 'મને', 'તમે', 'આપણે', 'એક',
  // Hindi common filler words
  'का', 'की', 'के', 'को', 'से', 'में', 'पर', 'है', 'हैं', 'था', 'थी', 'थे', 'हो', 'होता',
  'होती', 'होते', 'नहीं', 'और', 'या', 'तो', 'भी', 'कि', 'यह', 'वह', 'इस', 'उस', 'इन', 'उन',
  'क्या', 'क्यों', 'कैसे', 'कब', 'कहाँ', 'कहां', 'कौन', 'मुझे', 'मेरा', 'मेरी', 'मेरे',
  'आप', 'हम', 'करें', 'करना', 'एक', 'लिए', 'साथ', 'द्वारा', 'बताओ', 'समझाओ',
]);

const NON_WORD_RE = /[^\p{L}\p{M}\p{N}]+/gu;

/**
 * Extracts unique meaningful normalized tokens (NFC, lowercase, >= 2 chars, stopwords removed).
 */
export function tokenizeForDoubtMatch(...parts) {
  const joined = parts
    .filter((p) => typeof p === 'string' && p.trim())
    .join(' ')
    .normalize('NFC')
    .toLowerCase();

  if (!joined) return [];
  const raw = joined.split(NON_WORD_RE).filter(Boolean);
  const out = new Set();
  for (const w of raw) {
    if (w.length < 2) continue;
    if (STOPWORDS.has(w)) continue;
    out.add(w);
  }
  return [...out];
}

/**
 * Scores candidate solved doubts against a query.
 * Requirement (Addition #5): a match needs the SAME TOPIC or AT LEAST 2 shared meaningful words.
 */
export function scoreDoubtMatch({
  queryTopicId,
  queryTokens,
  candidateTopicId,
  candidateTokens,
}) {
  const sameTopic =
    Boolean(queryTopicId) &&
    Boolean(candidateTopicId) &&
    String(queryTopicId) === String(candidateTopicId);

  const qSet = new Set(queryTokens || []);
  const cSet = new Set(candidateTokens || []);
  let sharedCount = 0;
  for (const t of qSet) {
    if (cSet.has(t)) sharedCount += 1;
  }

  // Strict gate: same topic OR at least 2 shared meaningful words!
  if (!sameTopic && sharedCount < 2) {
    return null;
  }

  const unionSize = qSet.size + cSet.size - sharedCount;
  const jaccard = unionSize > 0 ? sharedCount / unionSize : 0;
  const score = Number(((sameTopic ? 3 : 0) + sharedCount * 0.75 + jaccard).toFixed(4));

  return {
    score,
    sameTopic,
    sharedCount,
    matchReason:
      sameTopic && sharedCount >= 2
        ? 'Same topic & matching keywords'
        : sameTopic
          ? 'Same topic'
          : 'Matching keywords',
  };
}
