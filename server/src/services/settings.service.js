import { Setting } from '../models/Setting.js';
import { deleteCloudinaryAsset, verifyUploadedInstituteLogo } from '../utils/cloudinary.js';
import { recordActivity } from './activityLog.service.js';

export const DEFAULT_LOW_ATTENDANCE_PERCENT = 75;
export const DEFAULT_LOW_ATTENDANCE_MIN_CLASSES = 5;
export const DEFAULT_DAILY_QUIZ_DURATION_MIN = 10;
export const DEFAULT_DAILY_EMAIL_CAP = 250;
export const DEFAULT_PASSWORD_RESET_EMAIL_RESERVE = 30;
export const DEFAULT_AI_ENABLED = false;
export const DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT = 20;
export const DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT = 200;
export const DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT = 20;

function shapeSettings(doc) {
  return {
    instituteName: doc?.instituteName || 'LearnNest Tuition',
    logo: doc?.logo?.publicId ? { publicId: doc.logo.publicId, url: doc.logo.url || '' } : null,
    address: doc?.address || '',
    contactPhone: doc?.contactPhone || '',
    contactEmail: doc?.contactEmail || '',
    websiteTagline: doc?.websiteTagline || '',
    aboutText: doc?.aboutText || '',
    timingsText: doc?.timingsText || '',
    academicYear: doc?.academicYear || '2026-27',
    lowAttendancePercent: doc?.lowAttendancePercent ?? DEFAULT_LOW_ATTENDANCE_PERCENT,
    lowAttendanceMinClasses: doc?.lowAttendanceMinClasses ?? DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
    dailyQuizDurationMin: doc?.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
    dailyEmailCap: doc?.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
    passwordResetEmailReserve: doc?.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
    aiEnabled: Boolean(doc?.aiEnabled ?? DEFAULT_AI_ENABLED),
    aiDailyLimit: doc?.aiDailyLimit ?? 50,
    aiChatStudentDailyLimit: doc?.aiChatStudentDailyLimit ?? DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT,
    aiChatGlobalDailyLimit: doc?.aiChatGlobalDailyLimit ?? DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT,
    aiQuestionGenDailyLimit: doc?.aiQuestionGenDailyLimit ?? DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT,
  };
}

export async function getInstituteSettings() {
  const doc = await Setting.findOne({ key: 'institute' }).lean();
  return shapeSettings(doc);
}

/**
 * Updates institute settings.
 * - Changing `lowAttendancePercent` does NOT send a burst of alerts immediately.
 * - Logo is PNG/JPG only, server-verified; old logo is deleted ONLY AFTER the new one saves (Correction #4).
 */
export async function updateInstituteSettings({ actorId, data, deps = {} }) {
  const verifyLogoFn = deps.verifyUploadedInstituteLogo || verifyUploadedInstituteLogo;
  const deleteAssetFn = deps.deleteCloudinaryAsset || deleteCloudinaryAsset;

  const before = await getInstituteSettings();
  const prevLogoPublicId = before.logo?.publicId || null;

  const updates = {};
  for (const field of [
    'instituteName',
    'address',
    'contactPhone',
    'contactEmail',
    'websiteTagline',
    'aboutText',
    'timingsText',
    'academicYear',
    'lowAttendancePercent',
    'lowAttendanceMinClasses',
    'dailyQuizDurationMin',
    'dailyEmailCap',
    'passwordResetEmailReserve',
    'aiDailyLimit',
    'aiChatStudentDailyLimit',
    'aiChatGlobalDailyLimit',
    'aiQuestionGenDailyLimit',
  ]) {
    if (data[field] !== undefined) updates[field] = data[field];
  }
  if (data.aiEnabled !== undefined) {
    updates.aiEnabled = Boolean(data.aiEnabled);
  }

  let newLogoPublicId = prevLogoPublicId;
  if (data.logo === null) {
    updates.logo = null;
    newLogoPublicId = null;
  } else if (data.logo?.publicId) {
    if (data.logo.publicId !== prevLogoPublicId) {
      const verified = await verifyLogoFn(data.logo.publicId);
      updates.logo = verified;
      newLogoPublicId = verified.publicId;
    }
  }

  const nextCap = updates.dailyEmailCap ?? before.dailyEmailCap;
  const nextReserve = updates.passwordResetEmailReserve ?? before.passwordResetEmailReserve;
  if (nextReserve > nextCap) {
    updates.passwordResetEmailReserve = nextCap;
  }

  const updated = await Setting.findOneAndUpdate(
    { key: 'institute' },
    { $set: updates, $setOnInsert: { key: 'institute' } },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  // Delete OLD logo strictly AFTER the new one has been saved to MongoDB (Correction #4)!
  if (prevLogoPublicId && prevLogoPublicId !== newLogoPublicId) {
    await deleteAssetFn(prevLogoPublicId, { resourceType: 'image', type: 'upload' }).catch(() => {});
  }

  await recordActivity({
    actorId,
    action: 'settings.update',
    entity: 'settings',
    entityId: updated._id,
    before: {
      instituteName: before.instituteName,
      hasLogo: Boolean(before.logo?.publicId),
      academicYear: before.academicYear,
      lowAttendancePercent: before.lowAttendancePercent,
      lowAttendanceMinClasses: before.lowAttendanceMinClasses,
      dailyQuizDurationMin: before.dailyQuizDurationMin,
      dailyEmailCap: before.dailyEmailCap,
      passwordResetEmailReserve: before.passwordResetEmailReserve,
      aiEnabled: before.aiEnabled,
    },
    after: {
      instituteName: updated.instituteName,
      hasLogo: Boolean(updated.logo?.publicId),
      academicYear: updated.academicYear,
      lowAttendancePercent: updated.lowAttendancePercent,
      lowAttendanceMinClasses: updated.lowAttendanceMinClasses ?? DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
      dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
      dailyEmailCap: updated.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
      passwordResetEmailReserve: updated.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
      aiEnabled: Boolean(updated.aiEnabled ?? DEFAULT_AI_ENABLED),
    },
    requireDiff: true,
  });

  return shapeSettings(updated);
}
