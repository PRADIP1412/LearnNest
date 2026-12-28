import { Counter } from '../models/Counter.js';
import { Setting } from '../models/Setting.js';
import { sendEmail } from '../utils/email.js';
import { getNow, getTodayIST } from '../utils/clock.js';

export const EMAIL_CATEGORIES = [
  'announcements',
  'classes',
  'attendance',
  'study',
  'tests',
  'fees',
  'doubts',
  'chat',
];

export const DEFAULT_DAILY_EMAIL_CAP = 250;
export const DEFAULT_PASSWORD_RESET_RESERVE = 30;
export const DEFAULT_PASSWORD_RESET_PER_ACCOUNT_PER_HOUR = 3;

let _emailTransportOverride = null;
let _retryDelayMs = 250;

export function setEmailTransportForTests(fn, { retryDelayMs = 0 } = {}) {
  _emailTransportOverride = fn;
  _retryDelayMs = retryDelayMs;
}

export function resetEmailTransportForTests() {
  _emailTransportOverride = null;
  _retryDelayMs = 250;
}

/**
 * Maps any notification type string (including dynamic `fee_reminder:<stage>:<invId>`)
 * to a preference category in `user.notificationPrefs.categories`.
 */
export function mapNotificationTypeToCategory(rawType = '') {
  const type = String(rawType || '').replace(/^email_only:/, '');
  if (type.startsWith('announcement')) return 'announcements';
  if (type.startsWith('fee_') || type.startsWith('fee_reminder:')) return 'fees';
  if (type.startsWith('attendance_') || type === 'low_attendance') return 'attendance';
  if (type.startsWith('material_') || type.startsWith('assignment_')) return 'study';
  if (
    type.startsWith('test_') ||
    type.startsWith('offline_exam_') ||
    type === 'auto_quiz_skipped'
  ) {
    return 'tests';
  }
  if (type.startsWith('doubt_')) return 'doubts';
  if (type.startsWith('chat_')) return 'chat';
  if (
    type.startsWith('class_') ||
    type.startsWith('cover_') ||
    type.startsWith('live_class_') ||
    type.startsWith('recording_') ||
    type.startsWith('leave_')
  ) {
    return 'classes';
  }
  if (type.startsWith('ticket_')) return 'announcements';
  return 'announcements';
}

export function userAllowsEmailCategory(user, category) {
  if (!user) return false;
  if (category === 'security') return true; // Security mail ALWAYS sends
  if (!user.email) return false;
  if (user.notificationPrefs?.email === false) return false;
  if (category && user.notificationPrefs?.categories?.[category] === false) {
    return false;
  }
  return true;
}

export async function getEmailCapSettings() {
  const s = await Setting.findOne({ key: 'institute' })
    .select('dailyEmailCap passwordResetEmailReserve')
    .lean();
  const cap = Number.isFinite(s?.dailyEmailCap) ? Math.max(1, s.dailyEmailCap) : DEFAULT_DAILY_EMAIL_CAP;
  const reserveRaw = Number.isFinite(s?.passwordResetEmailReserve)
    ? Math.max(0, s.passwordResetEmailReserve)
    : DEFAULT_PASSWORD_RESET_RESERVE;
  const reserve = Math.min(reserveRaw, cap);
  return { dailyEmailCap: cap, passwordResetEmailReserve: reserve };
}

function getExpiryDate(days = 7) {
  // MongoDB's TTL monitor always compares against real wall-clock time, so never use a past mocked clock date.
  const baseMs = Math.max(Date.now(), getNow().getTime());
  return new Date(baseMs + days * 24 * 60 * 60 * 1000);
}

/**
 * Reserves one slot atomically from the shared daily email counter (`email_daily:YYYY-MM-DD`).
 * - Normal mail: capped at `dailyEmailCap - passwordResetEmailReserve`.
 * - Security mail (`category === 'security'`): can use reserved slots up to `dailyEmailCap`.
 */
export async function reserveDailyEmailSlot({ category = 'announcements', todayIST } = {}) {
  const day = todayIST || getTodayIST();
  const { dailyEmailCap, passwordResetEmailReserve } = await getEmailCapSettings();
  const limit = category === 'security' ? dailyEmailCap : Math.max(0, dailyEmailCap - passwordResetEmailReserve);

  if (limit <= 0) {
    return { allowed: false, reason: 'daily_cap_reached', limit, dailyEmailCap, reserve: passwordResetEmailReserve };
  }

  const key = `email_daily:${day}`;
  const doc = await Counter.findOneAndUpdate(
    {
      key,
      $or: [{ value: { $lt: limit } }, { value: { $exists: false } }],
    },
    {
      $inc: { value: 1 },
      $setOnInsert: { expiresAt: getExpiryDate(7) },
    },
    { upsert: true, returnDocument: 'after' }
  )
    .lean()
    .catch((err) => {
      if (err?.code === 11000) return null;
      throw err;
    });

  if (!doc) {
    return { allowed: false, reason: 'daily_cap_reached', limit, dailyEmailCap, reserve: passwordResetEmailReserve };
  }
  return { allowed: true, used: doc.value, limit, dailyEmailCap, reserve: passwordResetEmailReserve };
}

/**
 * Addition #2: Per-account password reset email limiter so one account cannot drain the reserve.
 */
export async function reservePasswordResetAccountSlot(userId, maxPerHour = DEFAULT_PASSWORD_RESET_PER_ACCOUNT_PER_HOUR) {
  const now = getNow();
  // Hourly bucket in UTC ISO: YYYY-MM-DDTHH
  const hourBucket = now.toISOString().slice(0, 13);
  const key = `pw_reset_acct:${String(userId)}:${hourBucket}`;
  const doc = await Counter.findOneAndUpdate(
    {
      key,
      $or: [{ value: { $lt: maxPerHour } }, { value: { $exists: false } }],
    },
    {
      $inc: { value: 1 },
      $setOnInsert: { expiresAt: new Date(Math.max(Date.now(), now.getTime()) + 2 * 60 * 60 * 1000) },
    },
    { upsert: true, returnDocument: 'after' }
  )
    .lean()
    .catch((err) => {
      if (err?.code === 11000) return null;
      throw err;
    });
  return Boolean(doc);
}

/**
 * Addition #1: At most 1 public acknowledgement email per address per IST day.
 */
export async function reservePublicAckEmailSlot(email, todayIST) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  const day = todayIST || getTodayIST();
  const key = `pub_ack:${clean}:${day}`;
  try {
    await Counter.create({
      key,
      value: 1,
      expiresAt: getExpiryDate(3),
    });
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}

async function claimEmailDedupeKey(dedupeKey) {
  if (!dedupeKey) return true;
  const key = `email_dedupe:${dedupeKey}`;
  try {
    await Counter.create({
      key,
      value: 1,
      expiresAt: getExpiryDate(14),
    });
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}

function isTransientFailure(res) {
  if (!res || res.sent || res.skipped) return false;
  const reason = String(res.reason || '').toLowerCase();
  if (/\bhttp\s+(400|401|403|404|422)\b/.test(reason)) return false;
  return (
    /\bhttp\s+(429|5\d\d)\b/.test(reason) ||
    reason.includes('timeout') ||
    reason.includes('abort') ||
    reason.includes('network') ||
    reason.includes('econnreset') ||
    reason.includes('fetch failed') ||
    reason.includes('temporary')
  );
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * ONE central email sender for the entire app.
 * - Checks category preferences unless `category === 'security'`.
 * - Enforces atomic dedupe key (if provided).
 * - Enforces atomic daily cap with reserved pool for `security` emails.
 * - Retries ONCE on transient failures (429, 5xx, timeout, network).
 * - Never throws — failed emails are safely logged/reported and never break the caller.
 */
export async function sendCentralEmail({
  to,
  subject,
  html,
  text,
  category = 'announcements',
  user = null,
  dedupeKey = null,
  skipCap = false,
}) {
  try {
    if (!to) return { sent: false, skipped: true, reason: 'no_recipient' };

    if (user && !userAllowsEmailCategory(user, category)) {
      return { sent: false, skipped: true, reason: 'preference_disabled' };
    }

    if (dedupeKey) {
      const claimed = await claimEmailDedupeKey(dedupeKey);
      if (!claimed) {
        return { sent: false, skipped: true, reason: 'duplicate' };
      }
    }

    if (!skipCap) {
      const slot = await reserveDailyEmailSlot({ category });
      if (!slot.allowed) {
        return { sent: false, skipped: true, reason: slot.reason || 'daily_cap_reached' };
      }
    }

    const inst = await Setting.findOne({ key: 'institute' })
      .select('instituteName address contactPhone contactEmail academicYear')
      .lean();
    const instName = inst?.instituteName || 'LearnNest Tuition';
    const instMeta = [inst?.address, inst?.contactPhone, inst?.contactEmail].filter(Boolean).join(' · ');
    const safeHtmlFooter = `<hr style="border:none;border-top:1px solid #e3e0d8;margin:20px 0 12px;" /><p style="font-size:12px;color:#5b6770;margin:0;">${String(instName).replace(/[<>&]/g, '')}${instMeta ? ` — ${String(instMeta).replace(/[<>&]/g, '')}` : ''}</p>`;
    const safeTextFooter = `\n\n-- \n${instName}${instMeta ? ` — ${instMeta}` : ''}`;

    const transport = _emailTransportOverride || sendEmail;
    let res = await transport({
      to,
      subject,
      html: `${html || `<p>${text || subject}</p>`}${safeHtmlFooter}`,
      text: `${text || subject}${safeTextFooter}`,
    });

    if (isTransientFailure(res)) {
      await sleep(_retryDelayMs);
      res = await transport({
        to,
        subject,
        html: `${html || `<p>${text || subject}</p>`}${safeHtmlFooter}`,
        text: `${text || subject}${safeTextFooter}`,
      });
      if (res?.sent) return { ...res, retried: true };
      return { ...res, retried: true };
    }

    return res || { sent: false, skipped: false, reason: 'empty_response' };
  } catch (err) {
    console.error('[email.service] central send error:', String(err?.message || 'unknown').slice(0, 200));
    return { sent: false, skipped: false, reason: 'unexpected_error' };
  }
}
