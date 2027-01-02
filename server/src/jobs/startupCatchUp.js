import { Counter } from '../models/Counter.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { ensureAutoDailyQuizzesForDate } from '../services/quizzesAndOffline.service.js';
import { runAutoResolveDoubtsSweep } from '../services/doubts.service.js';
import { runFeeReminders } from '../services/feeReminder.service.js';
import { runDatabaseBackup } from '../services/backup.service.js';

const CLAIM_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const istTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Returns current IST minutes since midnight (0..1439), honoring test clock overrides. */
export function getMinutesIST(date = getNow()) {
  const parts = istTimeFormatter.formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  const hour = rawHour === 24 ? 0 : rawHour;
  return hour * 60 + minute;
}

/**
 * Atomically claims a daily job slot in MongoDB (`Counter` collection).
 * Prevents duplicate execution across restarts or multiple servers racing at once.
 */
export async function claimDailyJobRun(jobName, dayIST = getTodayIST()) {
  const key = `job_run:${jobName}:${dayIST}`;
  const expiresAt = new Date(Date.now() + CLAIM_TTL_MS);
  try {
    await Counter.create({ key, value: 1, expiresAt });
    return { claimed: true, key };
  } catch (err) {
    if (err?.code === 11000) {
      return { claimed: false, key };
    }
    throw err;
  }
}

/** Releases a daily job claim if execution threw so a subsequent retry can catch up safely. */
async function releaseDailyJobClaim(key) {
  try {
    await Counter.deleteOne({ key });
  } catch {
    // Non-fatal
  }
}

/**
 * Runs a daily job strictly once per IST day across all servers & restarts.
 * If `requireAfterMinutes` is set, skips when current IST time is before the job's normal run time.
 */
export async function runDailyJobOnce({
  name,
  scheduledMinutesIST = 0,
  requireAfterTime = true,
  runner,
  now = getNow(),
}) {
  const dayIST = getTodayIST();
  const minutesIST = getMinutesIST(now);

  if (requireAfterTime && minutesIST < scheduledMinutesIST) {
    return { name, dayIST, ran: false, reason: 'before_scheduled_time' };
  }

  const claim = await claimDailyJobRun(name, dayIST);
  if (!claim.claimed) {
    return { name, dayIST, ran: false, reason: 'already_ran_today' };
  }

  try {
    const result = await runner({ dayIST });
    return { name, dayIST, ran: true, result };
  } catch (err) {
    await releaseDailyJobClaim(claim.key);
    throw err;
  }
}

/**
 * Daily jobs eligible for startup catch-up after sleeping on free hosting.
 * IMPORTANT: Orphan file cleanup is STRICTLY EXCLUDED from startup catch-up.
 */
export function getDailyCatchUpJobs() {
  return [
    {
      name: 'dailyQuiz',
      scheduledMinutesIST: 5, // 00:05 IST
      runner: ({ dayIST }) => ensureAutoDailyQuizzesForDate(dayIST),
    },
    {
      name: 'doubtAutoResolve',
      scheduledMinutesIST: 2 * 60 + 45, // 02:45 IST
      runner: () => runAutoResolveDoubtsSweep(),
    },
    {
      name: 'feeReminders',
      scheduledMinutesIST: 9 * 60, // 09:00 IST
      runner: () => runFeeReminders({ stage: 'all' }),
    },
    {
      name: 'dbBackup',
      scheduledMinutesIST: 3 * 60, // 03:00 IST (no-op unless BACKUP_ENABLED=true)
      runner: () => runDatabaseBackup({ trigger: 'catchup' }),
    },
  ];
}

/**
 * Non-blocking startup catch-up for daily jobs ONLY.
 * - Strictly excludes orphan file cleanup.
 * - Each daily job runs ONLY after its normal IST time and strictly ONCE per IST day (DB-locked).
 */
export async function runStartupCatchUp({ jobs = getDailyCatchUpJobs() } = {}) {
  const now = getNow();
  const summary = [];

  for (const job of jobs) {
    if (job.name === 'orphanCleanup') {
      summary.push({ name: job.name, ran: false, reason: 'excluded_from_startup' });
      continue;
    }
    try {
      const outcome = await runDailyJobOnce({
        name: job.name,
        scheduledMinutesIST: job.scheduledMinutesIST,
        requireAfterTime: true,
        runner: job.runner,
        now,
      });
      summary.push(outcome);
      if (outcome.ran) {
        console.log(`[startup-catchup] ${job.name} completed for ${outcome.dayIST}`);
      }
    } catch (err) {
      summary.push({ name: job.name, ran: false, reason: 'error', message: err?.message || 'failed' });
      console.error(`[startup-catchup] ${job.name} failed:`, err?.message || err);
    }
  }

  return summary;
}
