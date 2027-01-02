import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { Counter } from '../src/models/Counter.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import {
  getDailyCatchUpJobs,
  getMinutesIST,
  runStartupCatchUp,
} from '../src/jobs/startupCatchUp.js';

const PREFIX = 'job_run:test82_';

describe('Stage 1 (8.2) — Startup catch-up daily jobs', () => {
  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI_TEST);
    }
    await Counter.createIndexes();
  });

  afterEach(async () => {
    resetClock();
    await Counter.deleteMany({ key: { $regex: `^${PREFIX}` } });
  });

  afterAll(async () => {
    resetClock();
    await Counter.deleteMany({ key: { $regex: `^${PREFIX}` } });
  });

  it('strictly excludes orphan file cleanup from startup catch-up jobs', () => {
    const names = getDailyCatchUpJobs().map((j) => j.name);
    expect(names).toEqual(['dailyQuiz', 'doubtAutoResolve', 'feeReminders', 'dbBackup']);
    expect(names).not.toContain('orphanCleanup');
  });

  it('computes IST minutes accurately across midnight UTC boundary', () => {
    // 2026-12-30T18:35:00Z = 2026-12-31 00:05 IST -> 5 minutes
    expect(getMinutesIST(new Date('2026-12-30T18:35:00Z'))).toBe(5);
    // 2026-12-30T03:29:00Z = 2026-12-30 08:59 IST -> 539 minutes
    expect(getMinutesIST(new Date('2026-12-30T03:29:00Z'))).toBe(539);
    // 2026-12-30T03:30:00Z = 2026-12-30 09:00 IST -> 540 minutes
    expect(getMinutesIST(new Date('2026-12-30T03:30:00Z'))).toBe(540);
  });

  it('runs a daily job ONLY after its normal IST time and strictly ONCE per day (restarts + concurrent servers)', async () => {
    const spy = vi.fn().mockResolvedValue({ ok: true });
    const orphanSpy = vi.fn().mockResolvedValue({ ok: true });

    const jobs = [
      { name: 'test82_feeReminders', scheduledMinutesIST: 9 * 60, runner: spy },
      { name: 'orphanCleanup', scheduledMinutesIST: 0, runner: orphanSpy },
    ];

    // 08:59 IST -> must NOT run yet
    setClock('2026-12-30T03:29:00Z');
    const early = await runStartupCatchUp({ jobs });
    expect(early.find((r) => r.name === 'test82_feeReminders')?.reason).toBe('before_scheduled_time');
    expect(early.find((r) => r.name === 'orphanCleanup')?.reason).toBe('excluded_from_startup');
    expect(spy).not.toHaveBeenCalled();
    expect(orphanSpy).not.toHaveBeenCalled();

    // 09:00 IST -> two servers start concurrently -> EXACTLY ONE runs!
    setClock('2026-12-30T03:30:00Z');
    const [r1, r2] = await Promise.all([
      runStartupCatchUp({ jobs }),
      runStartupCatchUp({ jobs }),
    ]);
    const ranCount = [r1, r2].filter((res) => res.find((x) => x.name === 'test82_feeReminders')?.ran).length;
    expect(ranCount).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(orphanSpy).not.toHaveBeenCalled();

    // Restart later the same IST day (20:00 IST) -> still does NOT repeat
    setClock('2026-12-30T14:30:00Z');
    const repeat = await runStartupCatchUp({ jobs });
    expect(repeat.find((r) => r.name === 'test82_feeReminders')?.reason).toBe('already_ran_today');
    expect(spy).toHaveBeenCalledTimes(1);

    // Next IST day at 09:05 IST -> runs once again cleanly
    setClock('2026-12-31T03:35:00Z');
    const nextDay = await runStartupCatchUp({ jobs });
    expect(nextDay.find((r) => r.name === 'test82_feeReminders')?.ran).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('releases claim on thrown error so a subsequent retry can catch up', async () => {
    setClock('2026-12-30T04:00:00Z'); // 09:30 IST
    const failing = vi.fn().mockRejectedValueOnce(new Error('transient db glitch')).mockResolvedValueOnce({ ok: true });
    const jobs = [{ name: 'test82_retry', scheduledMinutesIST: 9 * 60, runner: failing }];

    const first = await runStartupCatchUp({ jobs });
    expect(first[0].ran).toBe(false);
    expect(first[0].reason).toBe('error');

    const second = await runStartupCatchUp({ jobs });
    expect(second[0].ran).toBe(true);
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
