import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { User } from '../../models/User.js';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { signAuthToken } from '../../middlewares/auth.js';
import { escapeHtml } from '../../utils/email.js';
import {
  reservePasswordResetAccountSlot,
  sendCentralEmail,
} from '../../services/email.service.js';
import { serializeSelfUser } from '../../utils/userSerializer.js';

const BCRYPT_ROUNDS = 12;
const RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FORGOT_GENERIC_MESSAGE =
  'If a matching active account has an email on file, a password reset link has been sent.';

let lastForgotDispatchPromise = Promise.resolve();

/** Used by integration tests to await the background reset-email dispatch cleanly. */
export function waitForPendingPasswordResets() {
  return lastForgotDispatchPromise;
}

export function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function buildResetEmailContent({ username, name, resetUrl }) {
  const safeName = escapeHtml(name || username);
  const safeUsername = escapeHtml(username);
  const safeUrl = escapeHtml(resetUrl);

  const subject = `LearnNest password reset for @${username}`;
  const text = [
    `Hello ${name || username},`,
    '',
    `A password reset was requested for your LearnNest account with username: ${username}`,
    `Reset link (valid for 30 minutes, single use): ${resetUrl}`,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1F2A30;max-width:520px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 12px;color:#0F766E;">LearnNest Password Reset</h2>
      <p>Hello ${safeName},</p>
      <p>A password reset was requested for your LearnNest account with username: <strong>${safeUsername}</strong>.</p>
      <p style="margin:20px 0;">
        <a href="${safeUrl}" style="display:inline-block;background:#0F766E;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">
          Reset Password
        </a>
      </p>
      <p style="font-size:13px;color:#5B6770;">This link is valid for 30 minutes and can only be used once. If you did not request this, ignore this email.</p>
    </div>
  `;

  return { subject, text, html };
}

export async function loginUser({ username, password }) {
  const normalizedUsername = String(username).trim().toLowerCase();

  const user = await User.findOne({ username: normalizedUsername })
    .select('+passwordHash')
    .lean();

  // Always check password before revealing account status; same error for wrong user or wrong password.
  if (!user) {
    throw new AppError('Invalid username or password.', {
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
    });
  }

  const passwordOk = await bcrypt.compare(password, user.passwordHash);
  if (!passwordOk) {
    throw new AppError('Invalid username or password.', {
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
    });
  }

  if (user.status !== 'active') {
    throw new AppError('Account is inactive. Contact the administrator.', {
      statusCode: 403,
      code: 'ACCOUNT_INACTIVE',
    });
  }

  const token = signAuthToken(user);
  return {
    token,
    user: serializeSelfUser(user),
  };
}

async function processForgotPasswordInBackground(identifier) {
  const env = getEnv();
  const normalized = String(identifier).trim().toLowerCase();
  const query = normalized.includes('@')
    ? { email: normalized, status: 'active' }
    : { username: normalized, status: 'active' };

  const users = await User.find(query)
    .select('_id username name email status')
    .lean();

  for (const user of users) {
    if (!user.email) continue;

    // Addition #2: Limit password reset emails per account as well as per IP so one person cannot drain the reserve.
    const accountSlotOk = await reservePasswordResetAccountSlot(user._id);
    if (!accountSlotOk) continue;

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);
    const resetExpiry = new Date(Date.now() + RESET_TTL_MS);

    await User.updateOne(
      { _id: user._id, status: 'active' },
      { $set: { resetTokenHash: tokenHash, resetExpiry } }
    );

    const resetUrl = `${env.CLIENT_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const content = buildResetEmailContent({
      username: user.username,
      name: user.name,
      resetUrl,
    });

    // Security mail always sends (ignores user email preferences and uses reserved pool).
    await sendCentralEmail({
      to: user.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      category: 'security',
    });
  }
}

export function requestPasswordReset({ identifier }) {
  // Schedule DB + email work asynchronously so response latency does not reveal user existence.
  lastForgotDispatchPromise = new Promise((resolve) => {
    setImmediate(async () => {
      try {
        await processForgotPasswordInBackground(identifier);
      } catch (err) {
        console.error('[auth] Password reset dispatch failed:', err?.message || 'unknown');
      } finally {
        resolve();
      }
    });
  });

  return { message: FORGOT_GENERIC_MESSAGE };
}

export async function resetPassword({ token, newPassword }) {
  const tokenHash = hashResetToken(token);
  const now = new Date();

  const user = await User.findOne({
    resetTokenHash: tokenHash,
    resetExpiry: { $gt: now },
  }).select('+passwordHash +resetTokenHash +resetExpiry');

  // Reject missing, expired, used, deleted, or inactive users identically.
  if (!user || user.status !== 'active') {
    throw new AppError('Reset link is invalid or has expired.', {
      statusCode: 400,
      code: 'INVALID_OR_EXPIRED_TOKEN',
    });
  }

  const sameAsOld = await bcrypt.compare(newPassword, user.passwordHash);
  if (sameAsOld) {
    throw new AppError('New password must be different from your current password.', {
      statusCode: 400,
      code: 'SAME_PASSWORD',
      fields: { newPassword: 'Must be different from your current password' },
    });
  }

  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.mustChangePassword = false;
  user.resetTokenHash = undefined;
  user.resetExpiry = undefined;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  return { message: 'Password has been reset. Please sign in with your new password.' };
}

export async function changePassword({ userId, currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');

  if (!user || user.status !== 'active') {
    throw new AppError('Account is not available.', {
      statusCode: 403,
      code: 'ACCOUNT_INACTIVE',
    });
  }

  const currentOk = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!currentOk) {
    throw new AppError('Current password is incorrect.', {
      statusCode: 400,
      code: 'WRONG_PASSWORD',
      fields: { currentPassword: 'Incorrect current password' },
    });
  }

  const sameAsOld = await bcrypt.compare(newPassword, user.passwordHash);
  if (sameAsOld) {
    throw new AppError('New password must be different from your current password.', {
      statusCode: 400,
      code: 'SAME_PASSWORD',
      fields: { newPassword: 'Must be different from your current password' },
    });
  }

  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.mustChangePassword = false;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  const token = signAuthToken(user);
  return {
    token,
    user: serializeSelfUser(user),
  };
}

export async function logoutAllDevices({ userId }) {
  const updated = await User.findByIdAndUpdate(
    userId,
    { $inc: { tokenVersion: 1 } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Account not found.', {
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  }

  return { message: 'Signed out from all devices.' };
}
