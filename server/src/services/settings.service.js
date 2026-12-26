import { Setting } from '../models/Setting.js';
import { recordActivity } from './activityLog.service.js';

export const DEFAULT_LOW_ATTENDANCE_PERCENT = 75;
export const DEFAULT_LOW_ATTENDANCE_MIN_CLASSES = 5;
export const DEFAULT_DAILY_QUIZ_DURATION_MIN = 10;

export async function getInstituteSettings() {
  const doc = await Setting.findOne({ key: 'institute' }).lean();
  if (!doc) {
    return {
      instituteName: 'LearnNest Tuition',
      academicYear: '2026-27',
      lowAttendancePercent: DEFAULT_LOW_ATTENDANCE_PERCENT,
      lowAttendanceMinClasses: DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
      dailyQuizDurationMin: DEFAULT_DAILY_QUIZ_DURATION_MIN,
      aiDailyLimit: 50,
    };
  }
  return {
    instituteName: doc.instituteName,
    academicYear: doc.academicYear,
    lowAttendancePercent: doc.lowAttendancePercent ?? DEFAULT_LOW_ATTENDANCE_PERCENT,
    lowAttendanceMinClasses: doc.lowAttendanceMinClasses ?? DEFAULT_LOW_ATTENDANCE_MIN_CLASSES,
    dailyQuizDurationMin: doc.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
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
    },
    after: {
      lowAttendancePercent: updated.lowAttendancePercent,
      lowAttendanceMinClasses: updated.lowAttendanceMinClasses,
      dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
    },
    requireDiff: true,
  });

  return {
    instituteName: updated.instituteName,
    academicYear: updated.academicYear,
    lowAttendancePercent: updated.lowAttendancePercent,
    lowAttendanceMinClasses: updated.lowAttendanceMinClasses,
    dailyQuizDurationMin: updated.dailyQuizDurationMin ?? DEFAULT_DAILY_QUIZ_DURATION_MIN,
    aiDailyLimit: updated.aiDailyLimit ?? 50,
  };
}
