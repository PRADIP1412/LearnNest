import { v2 as cloudinary } from 'cloudinary';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const AVATAR_ALLOWED_FORMATS = ['jpg', 'jpeg', 'png', 'webp'];
export const AVATAR_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
];

// Correction #4: Institute logo is strictly PNG or JPG only (no WebP).
export const LOGO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const LOGO_ALLOWED_FORMATS = ['jpg', 'jpeg', 'png'];
export const LOGO_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png'];

export const DOC_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const DOC_ALLOWED_FORMATS = ['pdf', 'jpg', 'jpeg', 'png'];
export const DOC_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
];
export const DOC_LINK_TTL_SEC = 10 * 60; // 10 minutes

export const SYLLABUS_PDF_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const SYLLABUS_PDF_ALLOWED_MIME_TYPES = ['application/pdf'];

function ensureConfigured() {
  const env = getEnv();
  if (
    !env.CLOUDINARY_CLOUD_NAME ||
    !env.CLOUDINARY_API_KEY ||
    !env.CLOUDINARY_API_SECRET
  ) {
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

/**
 * Returns the database-scoped Cloudinary root prefix: `learnnest/<dbName>`.
 * Prevents test cleanups or one DB environment from ever deleting another DB's files.
 */
export function getDbFolderPrefix(dbNameOverride) {
  let raw = dbNameOverride || mongoose.connection?.name || '';
  if (!raw) {
    try {
      const uri = process.env.MONGODB_URI || '';
      raw = uri.split('?')[0].split('/').pop() || '';
    } catch {
      raw = '';
    }
  }
  const safe = String(raw || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  return `learnnest/${safe || 'default'}`;
}

/**
 * Strict central safety guard (Section 8.1 #1):
 * Only assets strictly inside the current database's folder (`learnnest/<dbName>/...`)
 * may ever be deleted. Refuses other databases' files, legacy unprefixed files, and `..` traversals.
 */
export function isAssetInCurrentDbFolder(publicId, dbNameOverride) {
  if (typeof publicId !== 'string' || !publicId.trim()) return false;
  const trimmed = publicId.trim();
  if (trimmed.includes('..')) return false;
  const prefix = `${getDbFolderPrefix(dbNameOverride)}/`;
  return trimmed.startsWith(prefix) && trimmed.length > prefix.length;
}

export function getAvatarFolder(userId, dbName) {
  return `${getDbFolderPrefix(dbName)}/avatars/${String(userId)}`;
}

export function getStudentDocFolder(studentId, dbName) {
  return `${getDbFolderPrefix(dbName)}/documents/${String(studentId)}`;
}

export function getSyllabusFolder(subjectId, dbName) {
  return `${getDbFolderPrefix(dbName)}/syllabus/${String(subjectId)}`;
}

export function getSyllabusUnitFolder(subjectId, dbName) {
  return `${getDbFolderPrefix(dbName)}/syllabus-units/${String(subjectId)}`;
}

export function getSubjectBookFolder(subjectId, dbName) {
  return `${getDbFolderPrefix(dbName)}/books/${String(subjectId)}`;
}

export function getLogoFolder(dbName) {
  return `${getDbFolderPrefix(dbName)}/branding/logo`;
}

export function isLogoOwnedByInstitute(publicId) {
  return matchesOwnedPrefixes(publicId, [getLogoFolder()]);
}

export function signInstituteLogoUpload() {
  const env = ensureConfigured();
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = getLogoFolder();
  const publicId = `logo_${timestamp}`;
  const paramsToSign = { timestamp, folder, public_id: publicId };
  const signature = cloudinary.utils.api_sign_request(paramsToSign, env.CLOUDINARY_API_SECRET);
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    timestamp,
    signature,
    folder,
    publicId,
    fullPublicId: `${folder}/${publicId}`,
    type: 'upload',
    resourceType: 'image',
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    maxBytes: LOGO_MAX_BYTES,
    allowedMimeTypes: LOGO_ALLOWED_MIME_TYPES,
  };
}

export async function verifyUploadedInstituteLogo(publicId) {
  ensureConfigured();
  if (!isLogoOwnedByInstitute(publicId)) {
    throw new AppError('Invalid logo upload reference.', {
      statusCode: 403,
      code: 'LOGO_FORBIDDEN',
    });
  }
  let resource;
  try {
    resource = await cloudinary.api.resource(publicId, { resource_type: 'image', type: 'upload' });
  } catch {
    throw new AppError('Uploaded logo could not be found.', {
      statusCode: 400,
      code: 'UPLOAD_NOT_FOUND',
    });
  }
  const format = String(resource.format || '').toLowerCase();
  if (!LOGO_ALLOWED_FORMATS.includes(format)) {
    await deleteCloudinaryAsset(publicId, { resourceType: 'image', type: 'upload' });
    throw new AppError('Logo must be a PNG or JPG image.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }
  const bytes = Number(resource.bytes) || 0;
  if (bytes <= 0 || bytes > LOGO_MAX_BYTES) {
    await deleteCloudinaryAsset(publicId, { resourceType: 'image', type: 'upload' });
    throw new AppError('Logo must be 2 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }
  return {
    publicId: resource.public_id || publicId,
    url: resource.secure_url || resource.url || '',
  };
}

function matchesOwnedPrefixes(publicId, prefixes = []) {
  if (typeof publicId !== 'string' || !publicId.trim()) return false;
  const trimmed = publicId.trim();
  if (trimmed.includes('..')) return false;
  return prefixes.some((p) => {
    const withSlash = p.endsWith('/') ? p : `${p}/`;
    return trimmed.startsWith(withSlash) && trimmed.length > withSlash.length;
  });
}

// Accept both current DB-scoped folders AND legacy unprefixed `learnnest/<kind>/<id>/` so existing files stay working!
export function isSyllabusPdfOwnedBySubject(publicId, subjectId) {
  const sid = String(subjectId);
  return matchesOwnedPrefixes(publicId, [
    getSyllabusFolder(sid),
    getSyllabusUnitFolder(sid),
    getSubjectBookFolder(sid),
    `learnnest/syllabus/${sid}`,
  ]);
}

export function isAvatarOwnedByUser(publicId, userId) {
  const uid = String(userId);
  return matchesOwnedPrefixes(publicId, [
    getAvatarFolder(uid),
    `learnnest/avatars/${uid}`,
  ]);
}

export function isStudentDocOwnedByStudent(publicId, studentId) {
  const sid = String(studentId);
  return matchesOwnedPrefixes(publicId, [
    getStudentDocFolder(sid),
    `learnnest/documents/${sid}`,
  ]);
}

/**
 * Generates a signed direct-upload payload for Cloudinary scoped to the user's folder.
 */
export function signAvatarUpload({ userId }) {
  const env = ensureConfigured();
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = getAvatarFolder(userId);
  const publicId = `avatar_${timestamp}`;

  const paramsToSign = {
    folder,
    public_id: publicId,
    timestamp,
    allowed_formats: AVATAR_ALLOWED_FORMATS.join(','),
  };

  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    env.CLOUDINARY_API_SECRET
  );

  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    timestamp,
    signature,
    folder,
    publicId,
    fullPublicId: `${folder}/${publicId}`,
    resourceType: 'image',
    allowedFormats: AVATAR_ALLOWED_FORMATS,
    maxFileSize: AVATAR_MAX_BYTES,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
  };
}

/**
 * Generates a signed PRIVATE (type=authenticated) upload payload for student documents.
 * PDFs, JPGs, and PNGs are uploaded with resource_type='image' and type='authenticated'
 * so Cloudinary blocks public CDN delivery and enforces expiring private_download_url links.
 */
export function signStudentDocumentUpload({ studentId, mimeType }) {
  const env = ensureConfigured();
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = getStudentDocFolder(studentId);
  const publicId = `doc_${timestamp}`;
  const isPdf = mimeType === 'application/pdf';
  const resourceType = isPdf ? 'raw' : 'image';
  const type = 'authenticated';

  // Include type='authenticated' in signed parameters so the client cannot downgrade to public upload.
  const paramsToSign = isPdf
    ? { folder, public_id: publicId, timestamp, type }
    : {
        folder,
        public_id: publicId,
        timestamp,
        type,
        allowed_formats: DOC_ALLOWED_FORMATS.join(','),
      };

  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    env.CLOUDINARY_API_SECRET
  );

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
    allowedFormats: DOC_ALLOWED_FORMATS,
    maxFileSize: DOC_MAX_BYTES,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`,
  };
}

/**
 * Generates a signed PRIVATE (raw + type=authenticated) upload payload for subject syllabus PDFs.
 */
export function signSyllabusPdfUpload({ subjectId }) {
  const env = ensureConfigured();
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = getSyllabusFolder(subjectId);
  const publicId = `syllabus_${timestamp}.pdf`;
  const resourceType = 'raw';
  const type = 'authenticated';

  const paramsToSign = { folder, public_id: publicId, timestamp, type };
  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    env.CLOUDINARY_API_SECRET
  );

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
    allowedFormats: ['pdf'],
    maxFileSize: SYLLABUS_PDF_MAX_BYTES,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/raw/upload`,
  };
}

/**
 * Verifies an uploaded avatar directly with Cloudinary Admin API.
 * Never trusts client-supplied URL, type, or size.
 */
export async function verifyUploadedAvatar({ publicId, userId, originalName = 'avatar' }) {
  if (!isAvatarOwnedByUser(publicId, userId)) {
    throw new AppError('Avatar does not belong to this account.', {
      statusCode: 403,
      code: 'AVATAR_FORBIDDEN',
    });
  }

  ensureConfigured();

  let asset;
  try {
    asset = await cloudinary.api.resource(publicId.trim(), {
      resource_type: 'image',
    });
  } catch {
    throw new AppError('Uploaded avatar could not be verified.', {
      statusCode: 400,
      code: 'AVATAR_NOT_FOUND',
    });
  }

  const format = String(asset?.format || '').toLowerCase();
  const bytes = Number(asset?.bytes || 0);

  if (!AVATAR_ALLOWED_FORMATS.includes(format)) {
    await deleteCloudinaryAsset(asset.public_id, { resourceType: 'image' });
    throw new AppError('Avatar must be a JPG, PNG, or WebP image.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > AVATAR_MAX_BYTES) {
    await deleteCloudinaryAsset(asset.public_id, { resourceType: 'image' });
    throw new AppError('Avatar must be 2 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }

  const mimeType = format === 'jpg' ? 'image/jpeg' : `image/${format}`;
  const cleanName = String(originalName || 'avatar').trim().slice(0, 120) || 'avatar';

  return {
    url: asset.secure_url,
    publicId: asset.public_id,
    type: mimeType,
    name: cleanName,
    size: bytes,
  };
}

/**
 * Verifies an uploaded private student document directly via Cloudinary Admin API.
 * Enforces ownership, authenticated delivery type, PDF/JPG/PNG type, and 5 MB max size.
 */
export async function verifyUploadedStudentDocument({
  publicId,
  studentId,
  originalName = 'document',
}) {
  if (!isStudentDocOwnedByStudent(publicId, studentId)) {
    throw new AppError('Document does not belong to this student.', {
      statusCode: 403,
      code: 'DOCUMENT_FORBIDDEN',
    });
  }

  ensureConfigured();
  const trimmedId = publicId.trim();

  let asset;
  let resourceType = 'image';
  try {
    asset = await cloudinary.api.resource(trimmedId, {
      resource_type: 'image',
      type: 'authenticated',
    });
  } catch {
    try {
      asset = await cloudinary.api.resource(trimmedId, {
        resource_type: 'raw',
        type: 'authenticated',
      });
      resourceType = 'raw';
    } catch {
      throw new AppError('Uploaded document could not be verified as a private asset.', {
        statusCode: 400,
        code: 'DOCUMENT_NOT_FOUND',
      });
    }
  }

  const bytes = Number(asset?.bytes || 0);
  const rawFormat = String(
    asset?.format || (resourceType === 'raw' ? trimmedId.split('.').pop() || '' : '')
  ).toLowerCase();

  if (!DOC_ALLOWED_FORMATS.includes(rawFormat)) {
    await deleteCloudinaryAsset(asset.public_id, {
      resourceType,
      type: 'authenticated',
    });
    throw new AppError('Document must be a PDF, JPG, or PNG file.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > DOC_MAX_BYTES) {
    await deleteCloudinaryAsset(asset.public_id, {
      resourceType,
      type: 'authenticated',
    });
    throw new AppError('Document must be 5 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }

  const mimeType =
    rawFormat === 'pdf'
      ? 'application/pdf'
      : rawFormat === 'jpg'
        ? 'image/jpeg'
        : `image/${rawFormat}`;

  const cleanName = String(originalName || 'document').trim().slice(0, 120) || 'document';

  return {
    // Store non-public reference marker; expiring download URLs are generated on demand.
    url: `authenticated://${resourceType}/${asset.public_id}`,
    publicId: asset.public_id,
    type: mimeType,
    name: cleanName,
    size: bytes,
    _format: rawFormat,
    _resourceType: resourceType,
  };
}

/**
 * Verifies an uploaded private syllabus PDF directly via Cloudinary Admin API.
 * Enforces ownership, raw + authenticated type, PDF extension/format, and 10 MB max size.
 */
export async function verifyUploadedSyllabusPdf({ publicId, subjectId, originalName = 'syllabus.pdf' }) {
  if (!isSyllabusPdfOwnedBySubject(publicId, subjectId)) {
    throw new AppError('Syllabus PDF does not belong to this subject.', {
      statusCode: 403,
      code: 'SYLLABUS_FILE_FORBIDDEN',
    });
  }

  ensureConfigured();
  const trimmedId = publicId.trim();

  let asset;
  try {
    asset = await cloudinary.api.resource(trimmedId, {
      resource_type: 'raw',
      type: 'authenticated',
    });
  } catch {
    throw new AppError('Uploaded syllabus PDF could not be verified as a private file.', {
      statusCode: 400,
      code: 'SYLLABUS_FILE_NOT_FOUND',
    });
  }

  const bytes = Number(asset?.bytes || 0);
  const ext = String(asset?.format || trimmedId.split('.').pop() || '').toLowerCase();

  if (ext !== 'pdf') {
    await deleteCloudinaryAsset(asset.public_id, { resourceType: 'raw', type: 'authenticated' });
    throw new AppError('Syllabus file must be a PDF.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > SYLLABUS_PDF_MAX_BYTES) {
    await deleteCloudinaryAsset(asset.public_id, { resourceType: 'raw', type: 'authenticated' });
    throw new AppError('Syllabus PDF must be 10 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }

  const cleanName = String(originalName || 'syllabus.pdf').trim().slice(0, 120) || 'syllabus.pdf';

  return {
    url: `authenticated://raw/${asset.public_id}`,
    publicId: asset.public_id,
    type: 'application/pdf',
    name: cleanName,
    size: bytes,
  };
}

/**
 * Generates a truly expiring download URL via Cloudinary's private_download_url API.
 * Assets delivered this way bypass CDN caching and fail after expires_at.
 */
export function getExpiringDocumentUrl({
  publicId,
  mimeType,
  urlMarker = '',
  ttlSec = DOC_LINK_TTL_SEC,
  attachment = false,
}) {
  ensureConfigured();
  const isPdf = mimeType === 'application/pdf';
  const resourceType = urlMarker.startsWith('authenticated://raw/')
    ? 'raw'
    : urlMarker.startsWith('authenticated://image/')
      ? 'image'
      : isPdf
        ? 'raw'
        : 'image';
  const format = isPdf
    ? 'pdf'
    : mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/webp'
        ? 'webp'
        : 'jpg';
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;

  // For raw assets, Cloudinary stores format inside public_id extension when uploaded raw.
  const downloadFormat = resourceType === 'raw' ? '' : format;

  return {
    url: cloudinary.utils.private_download_url(publicId, downloadFormat, {
      resource_type: resourceType,
      type: 'authenticated',
      expires_at: expiresAt,
      attachment,
    }),
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  };
}

/**
 * Safely deletes an uploaded asset from Cloudinary.
 * Strictly refuses any publicId outside the current database's folder prefix (`learnnest/<dbName>/...`).
 * Logs sanitized errors and never throws.
 */
export async function deleteCloudinaryAsset(
  publicId,
  { resourceType = 'image', type = 'upload', dbNameOverride } = {}
) {
  if (!publicId || typeof publicId !== 'string') return { deleted: false };
  const prefix = getDbFolderPrefix(dbNameOverride);
  if (!isAssetInCurrentDbFolder(publicId, dbNameOverride)) {
    console.warn(`[cloudinary] Refused to delete asset outside current DB folder (${prefix}/)`);
    return { deleted: false, refused: true, reason: 'outside_db_folder' };
  }
  try {
    ensureConfigured();
    const res = await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      type,
    });
    return { deleted: res?.result === 'ok', result: res?.result };
  } catch (err) {
    console.warn('[cloudinary] Failed to delete asset:', err?.message || 'unknown');
    return { deleted: false };
  }
}

export function deleteCloudinaryImage(publicId) {
  return deleteCloudinaryAsset(publicId, { resourceType: 'image', type: 'upload' });
}
