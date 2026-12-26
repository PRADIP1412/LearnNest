import cron from 'node-cron';
import { runFeeReminders } from '../services/feeReminder.service.js';

let scheduledTask = null;

/**
 * Starts daily fee reminder cron job (09:00 IST every day).
 * Safe to run twice because `runFeeReminders` enforces 7-day dedupe per invoice + stage.
 */
export function startFeeReminderJob() {
  if (process.env.NODE_ENV === 'test' || scheduledTask) return null;

  scheduledTask = cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        const report = await runFeeReminders({ stage: 'all' });
        console.log('[cron:fee-reminders] completed:', JSON.stringify(report));
      } catch (err) {
        console.error('[cron:fee-reminders] failed:', err?.message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  return scheduledTask;
}

export function stopFeeReminderJob() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
