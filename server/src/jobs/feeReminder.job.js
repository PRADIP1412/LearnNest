import cron from 'node-cron';
import { runFeeReminders } from '../services/feeReminder.service.js';
import { runDailyJobOnce } from './startupCatchUp.js';

let scheduledTask = null;

/**
 * Starts daily fee reminder cron job (09:00 IST every day).
 * Guarded by both daily DB claim (once/day across restarts/servers) and 7-day invoice dedupe.
 */
export function startFeeReminderJob() {
  if (process.env.NODE_ENV === 'test' || scheduledTask) return null;

  scheduledTask = cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        const outcome = await runDailyJobOnce({
          name: 'feeReminders',
          scheduledMinutesIST: 9 * 60,
          requireAfterTime: true,
          runner: () => runFeeReminders({ stage: 'all' }),
        });
        if (outcome.ran) {
          console.log('[cron:fee-reminders] completed:', JSON.stringify(outcome.result));
        }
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
