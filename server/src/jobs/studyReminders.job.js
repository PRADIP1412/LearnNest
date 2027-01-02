import cron from 'node-cron';
import {
  runAssignmentReminderSweep,
  runOrphanUploadCleanupSweep,
} from '../services/assignments.service.js';
import { runAutoSubmitAttemptsSweep } from '../services/tests.service.js';
import { ensureAutoDailyQuizzesForDate } from '../services/quizzesAndOffline.service.js';
import { runAutoResolveDoubtsSweep } from '../services/doubts.service.js';
import { runDatabaseBackup } from '../services/backup.service.js';
import { runDailyJobOnce } from './startupCatchUp.js';

let reminderTask = null;
let orphanTask = null;
let autoSubmitTask = null;
let dailyQuizTask = null;
let doubtResolveTask = null;
let backupTask = null;

export function startStudyJobs() {
  if (process.env.NODE_ENV === 'test') return;
  if (!reminderTask) {
    reminderTask = cron.schedule('15 * * * *', () => {
      runAssignmentReminderSweep().catch((err) => {
        console.error('[studyReminders.job] failed:', err?.message || err);
      });
    });
  }
  if (!orphanTask) {
    orphanTask = cron.schedule('30 3 * * *', () => {
      runOrphanUploadCleanupSweep().catch((err) => {
        console.error('[orphanCleanup.job] failed:', err?.message || err);
      });
    });
  }
  if (!autoSubmitTask) {
    autoSubmitTask = cron.schedule('* * * * *', () => {
      runAutoSubmitAttemptsSweep().catch((err) => {
        console.error('[autoSubmitAttempts.job] failed:', err?.message || err);
      });
    });
  }
  if (!dailyQuizTask) {
    dailyQuizTask = cron.schedule('5 0 * * *', () => {
      runDailyJobOnce({
        name: 'dailyQuiz',
        scheduledMinutesIST: 5,
        requireAfterTime: true,
        runner: ({ dayIST }) => ensureAutoDailyQuizzesForDate(dayIST),
      }).catch((err) => {
        console.error('[dailyQuiz.job] failed:', err?.message || err);
      });
    }, { timezone: 'Asia/Kolkata' });
  }
  if (!doubtResolveTask) {
    doubtResolveTask = cron.schedule('45 2 * * *', () => {
      runDailyJobOnce({
        name: 'doubtAutoResolve',
        scheduledMinutesIST: 2 * 60 + 45,
        requireAfterTime: true,
        runner: () => runAutoResolveDoubtsSweep(),
      }).catch((err) => {
        console.error('[doubtAutoResolve.job] failed:', err?.message || err);
      });
    }, { timezone: 'Asia/Kolkata' });
  }
  if (!backupTask) {
    backupTask = cron.schedule('0 3 * * *', () => {
      runDailyJobOnce({
        name: 'dbBackup',
        scheduledMinutesIST: 3 * 60,
        requireAfterTime: true,
        runner: () => runDatabaseBackup({ trigger: 'scheduled' }),
      }).catch((err) => {
        console.error('[dbBackup.job] failed:', err?.message || err);
      });
    }, { timezone: 'Asia/Kolkata' });
  }
}

export function stopStudyJobs() {
  if (reminderTask) {
    reminderTask.stop();
    reminderTask = null;
  }
  if (orphanTask) {
    orphanTask.stop();
    orphanTask = null;
  }
  if (autoSubmitTask) {
    autoSubmitTask.stop();
    autoSubmitTask = null;
  }
  if (dailyQuizTask) {
    dailyQuizTask.stop();
    dailyQuizTask = null;
  }
  if (doubtResolveTask) {
    doubtResolveTask.stop();
    doubtResolveTask = null;
  }
  if (backupTask) {
    backupTask.stop();
    backupTask = null;
  }
}
