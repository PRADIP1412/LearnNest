import { Setting } from '../models/Setting.js';
import { recordActivity } from './activityLog.service.js';

export const DEFAULT_LOW_ATTENDANCE_PERCENT = 75;
export const DEFAULT_LOW_ATTENDANCE_MIN_CLASSES = 5;
export const DEFAULT_DAILY_QUIZ_DURATION_MIN = 10;
export const DEFAULT_DAILY_EMAIL_CAP = 250;
export const DEFAULT_PASSWORD_RESET_EMAIL_RESERVE = 30;

export async function getInstituteSettings() {
  const doc = await Setting.findOne({ key: 'institute' }).lean();
  if (!doc) {
    return {
      instituteName: 'LearnNest Tuition',
      academicYear: '2026-27',
      lowAttendancePercent: DEFAULT_LOW_ATTENDANCE_PERCENT,
      lowAttendanceMinClasses: DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
      dailyQuizDurationMin: DEFAULT_DAILY_QUIZ_DURATION_MIN,
      dailyEmailCap: DEFAULT_DAILY_EMAIL_CAP,
      passwordResetEmailReserve: DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
      aiDailyLimit: 50,
    };
  }
  return {
    instituteName: doc.instituteName,
    academicYear: doc.academicYear,
    lowAttendancePercent: doc.lowAttendancePercent ?? DEFAULT_LOW_ATTENDANCE_PERCENT,
    lowAttendanceMinClasses: doc.lowAttendanceMinClasses ?? DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
    dailyQuizDurationMin: doc.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
    dailyEmailCap: doc.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
    passwordResetEmailReserve: doc.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
    aiDailyLimit: doc.aiDailyLimit ?? 50,
  };
}

/**
 * Updates institute settings.
 * IMPORTANT: Changing `lowAttendancePercent` does NOT send a burst of alerts immediately;
 * the new threshold takes effect on the next attendance change / cancel / restore.
 */
export async function updateInstituteSettings({ actorId, data }) {
  const before = await getInstituteSettings();
  const updates = {};
  if (data.instituteName !== undefined) updates.instituteName = data.instituteName;
  if (data.academicYear !== undefined) updates.academicYear = data.academicYear;
  if (data.lowAttendancePercent !== undefined) {
    updates.lowAttendancePercent = data.lowAttendancePercent;
  }
  if (data.lowAttendanceMinClasses !== undefined) {
    updates.lowAttendanceMinClasses = data.lowAttendanceMinClasses;
  }
  if (data.dailyQuizDurationMin !== undefined) {
    updates.dailyQuizDurationMin = data.dailyQuizDurationMin;
  }
  if (data.dailyEmailCap !== undefined) {
    updates.dailyEmailCap = data.dailyEmailCap;
  }
  if (data.passwordResetEmailReserve !== undefined) {
    updates.passwordResetEmailReserve = data.passwordResetEmailReserve;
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

  await recordActivity({
    actorId,
    action: 'settings.update',
    entity: 'settings',
    entityId: updated._id,
    before: {
      lowAttendancePercent: before.lowAttendancePercent,
      lowAttendanceMinClasses: before.lowAttendanceMinClasses,
      dailyQuizDurationMin: before.dailyQuizDurationMin,
      dailyEmailCap: before.dailyEmailCap,
      passwordResetEmailReserve: before.passwordResetEmailReserve,
    },
    after: {
      lowAttendancePercent: updated.lowAttendancePercent,
      lowAttendanceMinClasses: updated.lowAttendanceMinClasses,
      dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
      dailyEmailCap: updated.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
      passwordResetEmailReserve: updated.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
    },
    requireDiff: true,
  });

  return {
    instituteName: updated.instituteName,
    academicYear: updated.academicYear,
    lowAttendancePercent: updated.lowAttendancePercent,
    lowAttendanceMinClasses: updated.lowAttendanceMinClasses,
    dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
    dailyEmailCap: updated.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
    passwordResetEmailReserve: updated.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
    aiDailyLimit: updated.aiDailyLimit ?? 50,
  };
}
