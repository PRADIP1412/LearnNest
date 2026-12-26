/**
 * Safe file-type detection using magic bytes and ZIP central-directory header inspection.
 * NEVER extracts or decompresses ZIP contents (immune to zip bombs).
 * Rejects macro-enabled Office files (vbaProject.bin / .docm / .pptm).
 */

const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const MAX_CENTRAL_DIR_ENTRIES = 5000;

/**
 * Reads entry filenames ONLY from a ZIP buffer's Central Directory (no decompression!).
 * Falls back to scanning Local File Headers if the buffer is truncated before EOCD.
 */
export function listZipEntryNamesSafe(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 30) return [];
  const names = [];

  // Try End of Central Directory (EOCD) signature 0x06054b50 from end (max comment 65535 + 22 bytes)
  const searchStart = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = Math.min(MAX_CENTRAL_DIR_ENTRIES, buf.readUInt16LE(eocdOffset + 10));
    let cdOffset = buf.readUInt32LE(eocdOffset + 16);
    for (let i = 0; i < totalEntries && cdOffset + 46 <= buf.length; i += 1) {
      if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
      const nameLen = buf.readUInt16LE(cdOffset + 28);
      const extraLen = buf.readUInt16LE(cdOffset + 30);
      const commentLen = buf.readUInt16LE(cdOffset + 32);
      const nameStart = cdOffset + 46;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > buf.length) break;
      names.push(buf.subarray(nameStart, nameEnd).toString('utf8'));
      cdOffset = nameEnd + extraLen + commentLen;
    }
    if (names.length > 0) return names;
  }

  // Fallback: walk Local File Headers (0x04034b50) safely without decompressing payloads.
  let off = 0;
  let guard = 0;
  while (off + 30 <= buf.length && guard < MAX_CENTRAL_DIR_ENTRIES) {
    if (buf.readUInt32LE(off) !== 0x04034b50) break;
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const nameStart = off + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) break;
    names.push(buf.subarray(nameStart, nameEnd).toString('utf8'));
    const nextOff = nameEnd + extraLen + compSize;
    if (nextOff <= off) break;
    off = nextOff;
    guard += 1;
  }

  return names;
}

/**
 * Detects real file format from Buffer contents ONLY (never trusts extension or declared MIME).
 * Returns { ok: true, format: 'pdf'|'jpg'|'png'|'docx'|'pptx', mimeType } or { ok: false, reason }.
 */
export function detectRealStudyFileType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) {
    return { ok: false, reason: 'File is empty or corrupted.' };
  }

  if (buf.subarray(0, 5).equals(PDF_MAGIC)) {
    return { ok: true, format: 'pdf', mimeType: 'application/pdf' };
  }
  if (buf.subarray(0, 3).equals(JPG_MAGIC)) {
    return { ok: true, format: 'jpg', mimeType: 'image/jpeg' };
  }
  if (buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return { ok: true, format: 'png', mimeType: 'image/png' };
  }

  if (buf.subarray(0, 4).equals(ZIP_MAGIC)) {
    const entries = listZipEntryNamesSafe(buf).map((n) => n.toLowerCase().replace(/\\/g, '/'));
    if (!entries.length) {
      return { ok: false, reason: 'Invalid or unreadable Office archive.' };
    }
    // Reject macro-enabled Office files (docm, pptm, xlsm, embedded VBA macros)!
    const hasMacros = entries.some(
      (n) => n.endsWith('vbaproject.bin') || n.includes('vba') && n.endsWith('.bin') || n.endsWith('.docm') || n.endsWith('.pptm')
    );
    if (hasMacros) {
      return { ok: false, reason: 'Macro-enabled files are not allowed.' };
    }

    const hasContentTypes = entries.includes('[content_types].xml');
    if (hasContentTypes && entries.some((n) => n === 'word/document.xml')) {
      return {
        ok: true,
        format: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    }
    if (hasContentTypes && entries.some((n) => n === 'ppt/presentation.xml')) {
      return {
        ok: true,
        format: 'pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      };
    }
    return { ok: false, reason: 'Only PDF, JPG, PNG, DOCX, and PPTX files are allowed.' };
  }

  return { ok: false, reason: 'Only PDF, JPG, PNG, DOCX, and PPTX files are allowed.' };
}

/**
 * Produces a safe download filename with no path traversal, control chars, or mismatched extensions.
 */
export function sanitizeDownloadFilename(originalName, verifiedFormat) {
  const safeExt = ['pdf', 'jpg', 'png', 'docx', 'pptx'].includes(verifiedFormat)
    ? verifiedFormat
    : 'bin';
  const base = String(originalName || 'file')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.[^.]+$/, '') // Strip untrusted extension
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 80);
  return `${base || 'file'}.${safeExt}`;
}

/**
 * Validates marks: finite, at most 2 decimal places.
 */
export function hasAtMostTwoDecimals(value) {
  if (!Number.isFinite(value)) return false;
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}
