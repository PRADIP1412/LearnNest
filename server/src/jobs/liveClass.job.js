import cron from 'node-cron';
import { runAutoEndSweep } from '../services/liveClass.service.js';
import { runRecordingReminderSweep } from '../services/recordings.service.js';

let liveSweepTask = null;
let reminderSweepTask = null;

export function startLiveClassJobs() {
  if (process.env.NODE_ENV === 'test') return;
  if (!liveSweepTask) {
    // Check live presence, re-kick blocked/ineligible users, and auto-end abandoned classes every minute.
    liveSweepTask = cron.schedule('* * * * *', () => {
      runAutoEndSweep().catch((err) => {
        console.error('[liveClass.job] sweep failed:', err?.message || err);
      });
    });
  }
  if (!reminderSweepTask) {
    // Hourly check for ended live classes missing recording links after 24 hours.
    reminderSweepTask = cron.schedule('5 * * * *', () => {
      runRecordingReminderSweep().catch((err) => {
        console.error('[liveClass.job] reminder failed:', err?.message || err);
      });
    });
  }
}

export function stopLiveClassJobs() {
  if (liveSweepTask) {
    liveSweepTask.stop();
    liveSweepTask = null;
  }
  if (reminderSweepTask) {
    reminderSweepTask.stop();
    reminderSweepTask = null;
  }
}
