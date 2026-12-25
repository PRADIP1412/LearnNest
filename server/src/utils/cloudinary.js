import { v2 as cloudinary } from 'cloudinary';
import { getEnv } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const AVATAR_ALLOWED_FORMATS = ['jpg', 'jpeg', 'png', 'webp'];
export const AVATAR_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
];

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

export function getAvatarFolder(userId) {
  return `learnnest/avatars/${String(userId)}`;
}

export function isAvatarOwnedByUser(publicId, userId) {
  if (typeof publicId !== 'string' || !publicId.trim()) return false;
  const prefix = `${getAvatarFolder(userId)}/`;
  const trimmed = publicId.trim();
  return (
    trimmed.startsWith(prefix) &&
    !trimmed.includes('..') &&
    trimmed.length > prefix.length
  );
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
    await deleteCloudinaryImage(asset.public_id);
    throw new AppError('Avatar must be a JPG, PNG, or WebP image.', {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
    });
  }

  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > AVATAR_MAX_BYTES) {
    await deleteCloudinaryImage(asset.public_id);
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
 * Safely deletes a previously uploaded image asset from Cloudinary.
 * Logs sanitized errors and never throws.
 */
export async function deleteCloudinaryImage(publicId) {
  if (!publicId || typeof publicId !== 'string') return { deleted: false };
  try {
    ensureConfigured();
    const res = await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
    });
    return { deleted: res?.result === 'ok', result: res?.result };
  } catch (err) {
    console.warn('[cloudinary] Failed to delete old asset:', err?.message || 'unknown');
    return { deleted: false };
  }
}
