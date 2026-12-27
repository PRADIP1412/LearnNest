import { Setting } from '../models/Setting.js';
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
      aiEnabled: DEFAULT_AI_ENABLED,
      aiDailyLimit: 50,
      aiChatStudentDailyLimit: DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT,
      aiChatGlobalDailyLimit: DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT,
      aiQuestionGenDailyLimit: DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT,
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
    aiEnabled: Boolean(doc.aiEnabled ?? DEFAULT_AI_ENABLED),
    aiDailyLimit: doc.aiDailyLimit ?? 50,
    aiChatStudentDailyLimit: doc.aiChatStudentDailyLimit ?? DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT,
    aiChatGlobalDailyLimit: doc.aiChatGlobalDailyLimit ?? DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT,
    aiQuestionGenDailyLimit: doc.aiQuestionGenDailyLimit ?? DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT,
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
  if (data.aiEnabled !== undefined) {
    updates.aiEnabled = Boolean(data.aiEnabled);
  }
  if (data.aiDailyLimit !== undefined) {
    updates.aiDailyLimit = data.aiDailyLimit;
  }
  if (data.aiChatStudentDailyLimit !== undefined) {
    updates.aiChatStudentDailyLimit = data.aiChatStudentDailyLimit;
  }
  if (data.aiChatGlobalDailyLimit !== undefined) {
    updates.aiChatGlobalDailyLimit = data.aiChatGlobalDailyLimit;
  }
  if (data.aiQuestionGenDailyLimit !== undefined) {
    updates.aiQuestionGenDailyLimit = data.aiQuestionGenDailyLimit;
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
      aiEnabled: before.aiEnabled,
      aiChatStudentDailyLimit: before.aiChatStudentDailyLimit,
      aiChatGlobalDailyLimit: before.aiChatGlobalDailyLimit,
      aiQuestionGenDailyLimit: before.aiQuestionGenDailyLimit,
    },
    after: {
      lowAttendancePercent: updated.lowAttendancePercent,
      lowAttendanceMinClasses: updated.lowAttendanceMinClasses,
      dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
      dailyEmailCap: updated.dailyEmailCap ?? DEFAULT_DAILY_EMAIL_CAP,
      passwordResetEmailReserve: updated.passwordResetEmailReserve ?? DEFAULT_PASSWORD_RESET_EMAIL_RESERVE,
      aiEnabled: Boolean(updated.aiEnabled ?? DEFAULT_AI_ENABLED),
      aiChatStudentDailyLimit: updated.aiChatStudentDailyLimit ?? DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT,
      aiChatGlobalDailyLimit: updated.aiChatGlobalDailyLimit ?? DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT,
      aiQuestionGenDailyLimit: updated.aiQuestionGenDailyLimit ?? DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT,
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
    aiEnabled: Boolean(updated.aiEnabled ?? DEFAULT_AI_ENABLED),
    aiDailyLimit: updated.aiDailyLimit ?? 50,
    aiChatStudentDailyLimit: updated.aiChatStudentDailyLimit ?? DEFAULT_AI_CHAT_STUDENT_DAILY_LIMIT,
    aiChatGlobalDailyLimit: updated.aiChatGlobalDailyLimit ?? DEFAULT_AI_CHAT_GLOBAL_DAILY_LIMIT,
    aiQuestionGenDailyLimit: updated.aiQuestionGenDailyLimit ?? DEFAULT_AI_QUESTION_GEN_DAILY_LIMIT,
  };
}
