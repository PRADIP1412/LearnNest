import cron from 'node-cron';
import {
  runAssignmentReminderSweep,
  runOrphanUploadCleanupSweep,
} from '../services/assignments.service.js';
import { runAutoSubmitAttemptsSweep } from '../services/tests.service.js';

let reminderTask = null;
let orphanTask = null;
let autoSubmitTask = null;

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
}
