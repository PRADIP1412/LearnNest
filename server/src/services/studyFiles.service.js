import { v2 as cloudinary } from 'cloudinary';
import { getEnv } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getDbFolderPrefix, isAssetInCurrentDbFolder } from '../utils/cloudinary.js';
import {
  detectRealStudyFileType,
  sanitizeDownloadFilename,
} from '../utils/zipCheck.js';

export const STUDY_FILE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const QUESTION_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const STUDY_FILES_MAX_COUNT = 5;
export const STUDY_LINK_TTL_SEC = 10 * 60; // 10 minutes
export const QUESTION_IMAGE_LINK_TTL_SEC = 15 * 60; // 15 minutes (refreshed automatically on long tests)
export const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

export const QUESTION_IMAGE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png'];
export const CHAT_FILE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
export const CHAT_FILE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const DOUBT_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export const STUDY_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];

const MIME_TO_EXT = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

let overrideAdapter = null;
export function setStudyFileAdapterOverride(adapter) {
  overrideAdapter = adapter || null;
}

function ensureConfigured() {
  const env = getEnv();
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError('Upload service is not configured.', {
      statusCode: 503,
      code: 'UPLOAD_UNAVAILABLE',
    });
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return env;
}

function getScopeSegment(scope = 'study') {
  if (scope === 'submission') return 'submissions';
  if (scope === 'question') return 'questions';
  if (scope === 'doubt') return 'doubts';
  if (scope === 'chat') return 'chat';
  if (scope === 'book') return 'books';
  if (scope === 'syllabus-unit') return 'syllabus-units';
  return 'study';
}

export function getStudyFolder(ownerId, scope = 'study', dbName) {
  return `${getDbFolderPrefix(dbName)}/${getScopeSegment(scope)}/${String(ownerId)}`;
}

export function isStudyFileOwnedByUser(publicId, userId, scope = 'study') {
  if (typeof publicId !== 'string' || !publicId.trim()) return false;
  const trimmed = publicId.trim();
  if (trimmed.includes('..')) return false;
  const currentPrefix = `${getStudyFolder(userId, scope)}/`;
  // Keep legacy unprefixed `learnnest/<scope>/<userId>/` files working safely!
  const legacyPrefix = `learnnest/${getScopeSegment(scope)}/${String(userId)}/`;
  return (
    (trimmed.startsWith(currentPrefix) && trimmed.length > currentPrefix.length) ||
    (trimmed.startsWith(legacyPrefix) && trimmed.length > legacyPrefix.length)
  );
}

export function signStudyFileUpload({ userId, mimeType, scope = 'study' }) {
  const env = ensureConfigured();
  const ext = MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new AppError('Only PDF, JPG, PNG, DOCX, and PPTX files are allowed.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  const isImageOnly = scope === 'question' || scope === 'doubt';
  const isChatFile = scope === 'chat';
  if (isImageOnly && !QUESTION_IMAGE_ALLOWED_MIME_TYPES.includes(mimeType)) {
    throw new AppError('Only JPG and PNG images are allowed.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }
  if (isChatFile && !CHAT_FILE_ALLOWED_MIME_TYPES.includes(mimeType)) {
    throw new AppError('Only JPG, PNG, and PDF files are allowed in chat.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const rand = Math.random().toString(36).slice(2, 8);
  const folder = getStudyFolder(userId, scope);
  const isImage = ext === 'jpg' || ext === 'png';
  const resourceType = isImage ? 'image' : 'raw';
  const type = 'authenticated';
  const publicId = isImage ? `f_${timestamp}_${rand}` : `f_${timestamp}_${rand}.${ext}`;

  const paramsToSign = isImage
    ? { folder, public_id: publicId, timestamp, type, allowed_formats: 'jpg,jpeg,png' }
    : { folder, public_id: publicId, timestamp, type };

  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.CLOUDINARY_API_SECRET);

  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    timestamp,
    signature,
    folder,
    publicId,
    fullPublicId: `${folder}/${publicId}`,
    resourceType,
    type,
    maxFileSize: isImageOnly || isChatFile ? DOUBT_IMAGE_MAX_BYTES : STUDY_FILE_MAX_BYTES,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`,
  };
}

function getResourceTypeFromMarker(urlMarker = '', mimeType = '') {
  if (String(urlMarker).startsWith('authenticated://raw/')) return 'raw';
  if (String(urlMarker).startsWith('authenticated://image/')) return 'image';
  return mimeType === 'image/jpeg' || mimeType === 'image/png' ? 'image' : 'raw';
}

export async function deleteStudyFile(fileObj) {
  if (!fileObj?.publicId) return { deleted: false };
  if (!isAssetInCurrentDbFolder(fileObj.publicId)) {
    console.warn(`[cloudinary] Refused to delete study file outside current DB folder (${getDbFolderPrefix()}/)`);
    return { deleted: false, refused: true, reason: 'outside_db_folder' };
  }
  if (overrideAdapter?.deleteFile) {
    return overrideAdapter.deleteFile(fileObj);
  }
  const resourceType = getResourceTypeFromMarker(fileObj.url, fileObj.type);
  try {
    ensureConfigured();
    const res = await cloudinary.uploader.destroy(fileObj.publicId, {
      resource_type: resourceType,
      type: 'authenticated',
    });
    return { deleted: res?.result === 'ok', result: res?.result };
  } catch (err) {
    console.warn('[cloudinary] Failed to delete study file:', err?.message || 'unknown');
    return { deleted: false };
  }
}

export async function deleteStudyFilesAfterSave(removedFiles = []) {
  for (const f of removedFiles) {
    await deleteStudyFile(f);
  }
}

export function getExpiringStudyDownloadUrl(fileObj, { ttlSec = STUDY_LINK_TTL_SEC, attachment = true } = {}) {
  if (overrideAdapter?.getDownloadUrl) {
    return overrideAdapter.getDownloadUrl(fileObj, { ttlSec, attachment });
  }
  ensureConfigured();
  const resourceType = getResourceTypeFromMarker(fileObj.url, fileObj.type);
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;
  const format =
    resourceType === 'raw'
      ? ''
      : fileObj.type === 'image/png'
        ? 'png'
        : 'jpg';
  const safeName = sanitizeDownloadFilename(
    fileObj.name,
    MIME_TO_EXT[fileObj.type] || 'bin'
  );
  const url = cloudinary.utils.private_download_url(fileObj.publicId, format, {
    resource_type: resourceType,
    type: 'authenticated',
    expires_at: expiresAt,
    attachment: attachment ? safeName : false,
  });
  return {
    url,
    filename: safeName,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  };
}

/**
 * Verifies an uploaded private study file directly from Cloudinary:
 * - Enforces folder ownership (`userId` + `scope`).
 * - Enforces authenticated delivery type & 10 MB max size.
 * - Fetches bytes and checks REAL file signature + safe ZIP header inspection
 *   (no extraction, rejects macro-enabled files!).
 * - Deletes invalid assets immediately from Cloudinary.
 */
export async function verifyUploadedStudyFile({
  publicId,
  userId,
  scope = 'study',
  originalName = 'file',
}) {
  if (!isStudyFileOwnedByUser(publicId, userId, scope)) {
    throw new AppError('File does not belong to your account.', {
      statusCode: 403,
      code: 'FILE_FORBIDDEN',
    });
  }

  if (overrideAdapter?.verifyFile) {
    return overrideAdapter.verifyFile({ publicId, userId, scope, originalName });
  }

  ensureConfigured();
  const trimmedId = publicId.trim();

  let asset;
  let resourceType = 'raw';
  try {
    asset = await cloudinary.api.resource(trimmedId, {
      resource_type: 'raw',
      type: 'authenticated',
    });
    resourceType = 'raw';
  } catch {
    try {
      asset = await cloudinary.api.resource(trimmedId, {
        resource_type: 'image',
        type: 'authenticated',
      });
      resourceType = 'image';
    } catch {
      throw new AppError('Uploaded file could not be verified as a private asset.', {
        statusCode: 400,
        code: 'FILE_NOT_FOUND',
      });
    }
  }

  const bytes = Number(asset?.bytes || 0);
  const is5MbScope = scope === 'question' || scope === 'doubt' || scope === 'chat';
  const maxBytes = is5MbScope ? QUESTION_IMAGE_MAX_BYTES : STUDY_FILE_MAX_BYTES;
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > maxBytes) {
    await deleteStudyFile({ publicId: asset.public_id, url: `authenticated://${resourceType}/${asset.public_id}` });
    throw new AppError(is5MbScope ? 'File must be 5 MB or smaller.' : 'File must be 10 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }

  // Fetch file content via short-lived authenticated download URL to inspect REAL magic bytes & ZIP headers.
  const dlFormat = resourceType === 'raw' ? '' : String(asset.format || 'jpg').toLowerCase();
  const inspectUrl = cloudinary.utils.private_download_url(asset.public_id, dlFormat, {
    resource_type: resourceType,
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 120,
  });

  const resp = await fetch(inspectUrl, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) {
    throw new AppError('Could not inspect uploaded file contents.', {
      statusCode: 400,
      code: 'FILE_INSPECTION_FAILED',
    });
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  const detected = detectRealStudyFileType(buf);
  if (!detected.ok) {
    await deleteStudyFile({ publicId: asset.public_id, url: `authenticated://${resourceType}/${asset.public_id}` });
    throw new AppError(detected.reason || 'Invalid file type.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }
  if ((scope === 'question' || scope === 'doubt') && !QUESTION_IMAGE_ALLOWED_MIME_TYPES.includes(detected.mimeType)) {
    await deleteStudyFile({ publicId: asset.public_id, url: `authenticated://${resourceType}/${asset.public_id}` });
    throw new AppError('Only JPG and PNG images are allowed.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }
  if (scope === 'chat' && !CHAT_FILE_ALLOWED_MIME_TYPES.includes(detected.mimeType)) {
    await deleteStudyFile({ publicId: asset.public_id, url: `authenticated://${resourceType}/${asset.public_id}` });
    throw new AppError('Only JPG, PNG, and PDF files are allowed in chat.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  const safeName = sanitizeDownloadFilename(originalName, detected.format);
  return {
    url: `authenticated://${resourceType}/${asset.public_id}`,
    publicId: asset.public_id,
    type: detected.mimeType,
    name: safeName,
    size: bytes,
  };
}

/**
 * Verifies an array of files (up to 5). Existing saved files (passed by exact publicId
 * matching the current DB record) are kept without re-downloading.
 * Returns { verifiedFiles, newlyUploadedFiles }.
 */
export async function verifyStudyFileList({
  files = [],
  existingFiles = [],
  userId,
  scope = 'study',
}) {
  if (!Array.isArray(files)) {
    throw new AppError('Files must be a list.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  if (files.length > STUDY_FILES_MAX_COUNT) {
    throw new AppError(`Maximum ${STUDY_FILES_MAX_COUNT} files allowed per item.`, {
      statusCode: 400,
      code: 'TOO_MANY_FILES',
    });
  }

  const existingById = new Map(existingFiles.map((f) => [f.publicId, f]));
  const seen = new Set();
  const verifiedFiles = [];
  const newlyUploadedFiles = [];

  for (const raw of files) {
    const pid = String(raw?.publicId || '').trim();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);

    if (existingById.has(pid)) {
      verifiedFiles.push(existingById.get(pid));
    } else {
      const checked = await verifyUploadedStudyFile({
        publicId: pid,
        userId,
        scope,
        originalName: raw?.name || 'file',
      });
      verifiedFiles.push(checked);
      newlyUploadedFiles.push(checked);
    }
  }

  return { verifiedFiles, newlyUploadedFiles };
}

/**
 * Deletes orphaned Cloudinary uploads STRICTLY inside THIS database's folder prefix
 * (`learnnest/<dbName>/...`) older than `maxAgeMs` (default 24h) that are not referenced.
 * Never deletes files belonging to another database or legacy unprefixed folders!
 */
export async function cleanupOrphanedStudyUploads({
  referencedPublicIds,
  maxAgeMs = ORPHAN_MAX_AGE_MS,
  nowMs = Date.now(),
  dbName,
}) {
  let deletedCount = 0;
  let checkedCount = 0;
  const dbRoot = getDbFolderPrefix(dbName);

  const listPrefix = async (prefix, resourceType) => {
    if (overrideAdapter?.listResources) {
      return overrideAdapter.listResources({ prefix, resourceType });
    }
    ensureConfigured();
    const res = await cloudinary.api.resources({
      type: 'authenticated',
      resource_type: resourceType,
      prefix,
      max_results: 500,
    });
    return res?.resources || [];
  };

  const segments = ['study', 'submissions', 'questions', 'doubts', 'chat', 'syllabus-units', 'books'];
  for (const seg of segments) {
    const prefix = `${dbRoot}/${seg}/`;
    for (const resourceType of ['raw', 'image']) {
      let resources = [];
      try {
        resources = await listPrefix(prefix, resourceType);
      } catch {
        continue;
      }
      for (const r of resources) {
        // Double-guard: strictly refuse deleting anything outside this database's folder prefix
        // and NEVER touch database backups!
        const pid = String(r.public_id || '');
        if (!pid.startsWith(prefix)) continue;
        if (pid.includes('/backups/')) continue;
        checkedCount += 1;
        const createdMs = r.created_at ? new Date(r.created_at).getTime() : 0;
        if (!createdMs || nowMs - createdMs < maxAgeMs) continue;
        if (referencedPublicIds.has(r.public_id)) continue;
        const res = await deleteStudyFile({
          publicId: r.public_id,
          url: `authenticated://${resourceType}/${r.public_id}`,
        });
        if (res.deleted) deletedCount += 1;
      }
    }
  }

  return { checkedCount, deletedCount, dbRoot };
}
