import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import express from 'express';
import { v2 as cloudinary } from 'cloudinary';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { createApp } from '../src/app.js';
import { auth } from '../src/middlewares/auth.js';
import { requireRole } from '../src/middlewares/requireRole.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { sendSuccess } from '../src/utils/response.js';
import { seedAdmin } from '../scripts/seedAdmin.js';
import * as emailUtil from '../src/utils/email.js';
import {
  hashResetToken,
  waitForPendingPasswordResets,
} from '../src/modules/auth/auth.service.js';

const CLIENT_URL = 'http://localhost:5173';
const TEST_PREFIX = 't12_';

async function createTestUser({
  username,
  password = 'Password@123',
  role = 'student',
  name = 'Test User',
  email,
  status = 'active',
  mustChangePassword = false,
  avatar = null,
}) {
  const passwordHash = await bcrypt.hash(password, 4);
  return User.create({
    username: username.toLowerCase(),
    passwordHash,
    role,
    name,
    email: email ? email.toLowerCase() : undefined,
    status,
    mustChangePassword,
    tokenVersion: 0,
    avatar,
  });
}

describe('Section 1.2 — Auth, roles, profile, uploads (integration)', () => {
  const app = createApp({
    clientUrl: CLIENT_URL,
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  beforeAll(async () => {
    const env = getEnv();
    await connectDB(env.MONGODB_URI);
    await User.syncIndexes();
  });

  afterAll(async () => {
    await User.deleteMany({ username: { $regex: `^${TEST_PREFIX}` } });
    await disconnectDB();
  });

  beforeEach(async () => {
    await User.deleteMany({ username: { $regex: `^${TEST_PREFIX}` } });
    vi.restoreAllMocks();
  });

  it('has expected User indexes and allows duplicate email addresses for siblings', async () => {
    const indexes = await User.collection.indexes();
    const indexNames = indexes.map((idx) => JSON.stringify(idx.key));

    expect(indexNames).toContain(JSON.stringify({ username: 1 }));
    expect(indexNames).toContain(JSON.stringify({ 'studentProfile.admissionNo': 1 }));
    expect(indexNames).toContain(JSON.stringify({ role: 1, status: 1 }));
    expect(indexNames).toContain(JSON.stringify({ 'studentProfile.parentIds': 1 }));
    expect(indexNames).toContain(JSON.stringify({ name: 1 }));

    const emailUnique = indexes.find((idx) => idx.key.email && idx.unique);
    expect(emailUnique).toBeUndefined();

    const sharedEmail = `${TEST_PREFIX}parent@example.com`;
    await createTestUser({ username: `${TEST_PREFIX}sib1`, email: sharedEmail });
    await createTestUser({ username: `${TEST_PREFIX}sib2`, email: sharedEmail });

    const count = await User.countDocuments({ email: sharedEmail });
    expect(count).toBe(2);
  });

  it('seedAdmin creates admin with mustChangePassword=true and is idempotent', async () => {
    const username = `${TEST_PREFIX}admin`;
    const first = await seedAdmin({
      username,
      password: 'TempPassword@123',
      email: `${TEST_PREFIX}admin@example.com`,
    });
    expect(first.created).toBe(true);

    const createdDoc = await User.findOne({ username }).select('+passwordHash').lean();
    expect(createdDoc.role).toBe('admin');
    expect(createdDoc.mustChangePassword).toBe(true);
    expect(createdDoc.passwordHash).not.toBe('TempPassword@123');

    // Change password hash manually to confirm re-running seed does NOT overwrite it.
    await User.updateOne({ _id: createdDoc._id }, { $set: { mustChangePassword: false } });
    const second = await seedAdmin({
      username,
      password: 'DifferentPassword@999',
      email: `${TEST_PREFIX}admin2@example.com`,
    });
    expect(second.created).toBe(false);

    const afterSecond = await User.findOne({ username }).lean();
    expect(afterSecond.mustChangePassword).toBe(false);
    expect(afterSecond.email).toBe(`${TEST_PREFIX}admin@example.com`);
  });

  it('handles login case-insensitively, identical wrong-user/password errors, and inactive status', async () => {
    await createTestUser({
      username: `${TEST_PREFIX}alice`,
      password: 'Password@123',
      role: 'student',
      name: 'Alice',
    });
    await createTestUser({
      username: `${TEST_PREFIX}inactive`,
      password: 'Password@123',
      role: 'student',
      status: 'inactive',
    });

    const ok = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `  ${TEST_PREFIX.toUpperCase()}AlIcE `, password: 'Password@123' });

    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
    expect(ok.body.data.token).toBeTruthy();
    expect(ok.body.data.user.username).toBe(`${TEST_PREFIX}alice`);
    expect(ok.body.data.user.passwordHash).toBeUndefined();
    expect(ok.body.data.user.resetTokenHash).toBeUndefined();
    expect(ok.body.data.user.resetExpiry).toBeUndefined();

    const wrongUser = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}missing`, password: 'Password@123' });
    const wrongPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}alice`, password: 'WrongPassword@1' });
    const inactiveWrongPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}inactive`, password: 'WrongPassword@1' });

    expect(wrongUser.status).toBe(401);
    expect(wrongPass.status).toBe(401);
    expect(inactiveWrongPass.status).toBe(401);
    expect(wrongUser.body.error.message).toBe(wrongPass.body.error.message);
    expect(wrongUser.body.error.code).toBe(wrongPass.body.error.code);
    expect(inactiveWrongPass.body.error.message).toBe(wrongPass.body.error.message);

    const inactiveOkPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}inactive`, password: 'Password@123' });
    expect(inactiveOkPass.status).toBe(403);
    expect(inactiveOkPass.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('rate limits login by IP + username together (without locking other users on same IP)', async () => {
    const limitedApp = createApp({
      clientUrl: CLIENT_URL,
      enableRateLimit: false,
      enableAuthRateLimit: true,
      loginRateLimitOptions: { windowMs: 60000, max: 2 },
      forgotPasswordRateLimitOptions: { windowMs: 60000, max: 2 },
    });

    await createTestUser({ username: `${TEST_PREFIX}bob`, password: 'Password@123' });

    const r1 = await request(limitedApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ username: `${TEST_PREFIX}locked`, password: 'bad' });
    const r2 = await request(limitedApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ username: `${TEST_PREFIX}LOCKED`, password: 'bad' });
    const r3 = await request(limitedApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ username: `${TEST_PREFIX}locked`, password: 'bad' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);

    // Different user from the exact same IP can still log in!
    const bob = await request(limitedApp)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ username: `${TEST_PREFIX}bob`, password: 'Password@123' });
    expect(bob.status).toBe(200);

    // Forgot-password rate limiting by IP
    const f1 = await request(limitedApp)
      .post('/api/v1/auth/forgot-password')
      .set('X-Forwarded-For', '203.0.113.20')
      .send({ identifier: 'nobody1' });
    const f2 = await request(limitedApp)
      .post('/api/v1/auth/forgot-password')
      .set('X-Forwarded-For', '203.0.113.20')
      .send({ identifier: 'nobody2' });
    const f3 = await request(limitedApp)
      .post('/api/v1/auth/forgot-password')
      .set('X-Forwarded-For', '203.0.113.20')
      .send({ identifier: 'nobody3' });

    expect(f1.status).toBe(200);
    expect(f2.status).toBe(200);
    expect(f3.status).toBe(429);
  });

  it('enforces mustChangePassword block on non-allowed endpoints and allows /me, change-password, logout-all', async () => {
    await createTestUser({
      username: `${TEST_PREFIX}firstlogin`,
      password: 'TempPassword@123',
      mustChangePassword: true,
    });

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}firstlogin`, password: 'TempPassword@123' });
    const oldToken = login.body.data.token;

    // Allowed: GET /me & PATCH /me
    const getMe = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(getMe.status).toBe(200);
    expect(getMe.body.data.user.mustChangePassword).toBe(true);

    const patchMe = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ name: 'First Login Updated' });
    expect(patchMe.status).toBe(200);

    // Blocked: POST /uploads/sign
    const blocked = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ purpose: 'avatar', mimeType: 'image/png', size: 1024 });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('MUST_CHANGE_PASSWORD');

    // Wrong current password rejected
    const wrongOld = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'wrong', newPassword: 'NewPassword@456' });
    expect(wrongOld.status).toBe(400);

    // Same password rejected
    const samePass = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'TempPassword@123', newPassword: 'TempPassword@123' });
    expect(samePass.status).toBe(400);

    // Short password rejected
    const shortPass = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'TempPassword@123', newPassword: 'short' });
    expect(shortPass.status).toBe(400);

    // Valid change succeeds, clears mustChangePassword, invalidates old token
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'TempPassword@123', newPassword: 'NewPassword@456' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.user.mustChangePassword).toBe(false);
    const newToken = changed.body.data.token;

    const oldTokenCheck = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldTokenCheck.status).toBe(401);
    expect(oldTokenCheck.body.error.code).toBe('TOKEN_REVOKED');

    // Logout-all revokes the new token too
    const logoutAll = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${newToken}`);
    expect(logoutAll.status).toBe(200);

    const afterLogoutAll = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${newToken}`);
    expect(afterLogoutAll.status).toBe(401);
  });

  it('sends separate reset emails with usernames for siblings sharing one email, without blocking response', async () => {
    const sharedEmail = `${TEST_PREFIX}family@example.com`;
    await createTestUser({ username: `${TEST_PREFIX}kid1`, name: 'Kid One', email: sharedEmail });
    await createTestUser({ username: `${TEST_PREFIX}kid2`, name: 'Kid Two', email: sharedEmail });
    await createTestUser({
      username: `${TEST_PREFIX}inactivekid`,
      name: 'Inactive Kid',
      email: sharedEmail,
      status: 'inactive',
    });

    const sentEmails = [];
    const emailSpy = vi.spyOn(emailUtil, 'sendEmail').mockImplementation(async (payload) => {
      await new Promise((r) => setTimeout(r, 80));
      sentEmails.push(payload);
      return { sent: true, skipped: false };
    });

    const unknownRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: `${TEST_PREFIX}nonexistent@example.com` });

    const start = Date.now();
    const knownRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: sharedEmail });
    const elapsedMs = Date.now() - start;

    expect(knownRes.status).toBe(200);
    expect(unknownRes.status).toBe(200);
    expect(knownRes.body.data.message).toBe(unknownRes.body.data.message);
    // Response returned before waiting for the two 80ms simulated email sends.
    expect(elapsedMs).toBeLessThan(150);

    await waitForPendingPasswordResets();

    expect(emailSpy).toHaveBeenCalledTimes(2);
    const texts = sentEmails.map((m) => m.text).join('\n');
    expect(texts).toContain(`${TEST_PREFIX}kid1`);
    expect(texts).toContain(`${TEST_PREFIX}kid2`);
    expect(texts).not.toContain(`${TEST_PREFIX}inactivekid`);

    const tokens = sentEmails.map((m) => {
      const match = m.text.match(/token=([a-f0-9]+)/);
      return match ? match[1] : null;
    });
    expect(tokens[0]).toBeTruthy();
    expect(tokens[1]).toBeTruthy();
    expect(tokens[0]).not.toBe(tokens[1]);

    // DB stores HASHED token, never raw token.
    const kid1Doc = await User.findOne({ username: `${TEST_PREFIX}kid1` })
      .select('+resetTokenHash +resetExpiry')
      .lean();
    expect(kid1Doc.resetTokenHash).not.toBe(tokens[0]);
    expect(kid1Doc.resetTokenHash).toBe(hashResetToken(tokens[0]));
    expect(kid1Doc.resetExpiry.getTime()).toBeGreaterThan(Date.now());

    // Log in before reset to confirm reset invalidates old JWT.
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}kid1`, password: 'Password@123' });
    const oldJwt = oldLogin.body.data.token;

    // Reset with kid1 token succeeds once.
    const resetOk = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokens[0], newPassword: 'BrandNewPassword@1' });
    expect(resetOk.status).toBe(200);

    // Reusing same token fails (single use).
    const resetReuse = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokens[0], newPassword: 'AnotherPassword@2' });
    expect(resetReuse.status).toBe(400);

    // Old JWT is now invalid.
    const oldJwtAfterReset = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${oldJwt}`);
    expect(oldJwtAfterReset.status).toBe(401);

    // Resetting password for an inactive user is rejected.
    await User.updateOne(
      { username: `${TEST_PREFIX}kid2` },
      { $set: { status: 'inactive' } }
    );
    const resetInactive = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokens[1], newPassword: 'AnotherPassword@2' });
    expect(resetInactive.status).toBe(400);
    expect(resetInactive.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    // Resetting password for an expired token is rejected.
    const expiredRaw = 'deadbeef'.repeat(8);
    await createTestUser({ username: `${TEST_PREFIX}expired` });
    await User.updateOne(
      { username: `${TEST_PREFIX}expired` },
      {
        $set: {
          resetTokenHash: hashResetToken(expiredRaw),
          resetExpiry: new Date(Date.now() - 1000),
        },
      }
    );
    const resetExpired = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: expiredRaw, newPassword: 'AnotherPassword@3' });
    expect(resetExpired.status).toBe(400);
  });

  it('rejects reset-password for deleted user and handles Brevo send failure gracefully', async () => {
    const emailSpy = vi.spyOn(emailUtil, 'sendEmail').mockResolvedValue({
      sent: false,
      skipped: false,
      reason: 'HTTP 500: simulated outage',
    });

    const user = await createTestUser({
      username: `${TEST_PREFIX}to_delete`,
      email: `${TEST_PREFIX}del@example.com`,
    });

    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: `${TEST_PREFIX}to_delete` });
    expect(forgot.status).toBe(200);
    await waitForPendingPasswordResets();
    // Central email sender retries once on transient HTTP 5xx failures.
    expect(emailSpy).toHaveBeenCalledTimes(2);

    const rawToken = 'cafebabe'.repeat(8);
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          resetTokenHash: hashResetToken(rawToken),
          resetExpiry: new Date(Date.now() + 30 * 60 * 1000),
        },
      }
    );
    await User.deleteOne({ _id: user._id });

    const resetDeleted = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, newPassword: 'NewPassword@999' });
    expect(resetDeleted.status).toBe(400);
    expect(resetDeleted.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('PATCH /me rejects protected fields and verifies avatars via Cloudinary API before saving/replacing', async () => {
    const user = await createTestUser({
      username: `${TEST_PREFIX}prof`,
      role: 'student',
      avatar: {
        url: 'https://res.cloudinary.com/demo/image/upload/old.png',
        publicId: `learnnest/learnnest_test/avatars/old_${TEST_PREFIX}`,
        type: 'image/png',
        name: 'old.png',
        size: 12000,
      },
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: `${TEST_PREFIX}prof`, password: 'Password@123' });
    const token = login.body.data.token;

    // Cannot change role, username, status, tokenVersion, etc.
    for (const payload of [
      { role: 'admin' },
      { username: 'hacked' },
      { status: 'inactive' },
      { mustChangePassword: true },
      { tokenVersion: 99 },
    ]) {
      const bad = await request(app)
        .patch('/api/v1/me')
        .set('Authorization', `Bearer ${token}`)
        .send(payload);
      expect(bad.status).toBe(400);
    }

    // Reject signing oversized or non-image upload.
    const badMime = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ purpose: 'avatar', mimeType: 'application/pdf', size: 1000 });
    expect(badMime.status).toBe(400);

    const badSize = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ purpose: 'avatar', mimeType: 'image/png', size: 5 * 1024 * 1024 });
    expect(badSize.status).toBe(400);

    // Sign valid avatar upload.
    const signRes = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ purpose: 'avatar', mimeType: 'image/png', size: 20000 });
    expect(signRes.status).toBe(200);
    expect(signRes.body.data.folder).toBe(`learnnest/learnnest_test/avatars/${user._id}`);
    expect(signRes.body.data.signature).toBeTruthy();

    // Reject avatar owned by another user.
    const foreign = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        avatar: { publicId: 'learnnest/avatars/someone_else/avatar_123' },
      });
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('AVATAR_FORBIDDEN');

    // Reject if Cloudinary reports file too large (even if client claimed small size!).
    const newPublicId = `learnnest/learnnest_test/avatars/${user._id}/avatar_oversize`;
    vi.spyOn(cloudinary.api, 'resource').mockResolvedValueOnce({
      public_id: newPublicId,
      secure_url: 'https://res.cloudinary.com/demo/image/upload/big.png',
      format: 'png',
      bytes: 4 * 1024 * 1024,
    });
    const destroySpy = vi
      .spyOn(cloudinary.uploader, 'destroy')
      .mockResolvedValue({ result: 'ok' });

    const oversizeRes = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatar: { publicId: newPublicId, name: 'fake-small.png' } });
    expect(oversizeRes.status).toBe(400);
    expect(oversizeRes.body.error.code).toBe('FILE_TOO_LARGE');
    expect(destroySpy).toHaveBeenCalledWith(newPublicId, {
      resource_type: 'image',
      type: 'upload',
    });

    // Accept valid asset, store Cloudinary metadata, and delete OLD avatar after save.
    destroySpy.mockClear();
    const validPublicId = `learnnest/learnnest_test/avatars/${user._id}/avatar_good`;
    vi.spyOn(cloudinary.api, 'resource').mockResolvedValueOnce({
      public_id: validPublicId,
      secure_url: 'https://res.cloudinary.com/demo/image/upload/good.webp',
      format: 'webp',
      bytes: 42310,
    });

    const saved = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatar: { publicId: validPublicId, name: 'photo.webp' } });
    expect(saved.status).toBe(200);
    expect(saved.body.data.user.avatar).toEqual({
      url: 'https://res.cloudinary.com/demo/image/upload/good.webp',
      publicId: validPublicId,
      type: 'image/webp',
      name: 'photo.webp',
      size: 42310,
    });
    expect(destroySpy).toHaveBeenCalledWith(`learnnest/learnnest_test/avatars/old_${TEST_PREFIX}`, {
      resource_type: 'image',
      type: 'upload',
    });

    // Clearing avatar deletes the current Cloudinary asset.
    destroySpy.mockClear();
    const cleared = await request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ avatar: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.user.avatar).toBeNull();
    expect(destroySpy).toHaveBeenCalledWith(validPublicId, {
      resource_type: 'image',
      type: 'upload',
    });
  });

  it('enforces role guard and rejects expired JWT tokens', async () => {
    const student = await createTestUser({
      username: `${TEST_PREFIX}role_s`,
      role: 'student',
    });
    const admin = await createTestUser({
      username: `${TEST_PREFIX}role_a`,
      role: 'admin',
    });

    const roleApp = express();
    roleApp.get('/admin-only', auth, requireRole('admin'), (_req, res) =>
      sendSuccess(res, { ok: true })
    );
    roleApp.use(errorHandler);

    const sLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: student.username, password: 'Password@123' });
    const aLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: admin.username, password: 'Password@123' });

    const forbidden = await request(roleApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${sLogin.body.data.token}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const allowed = await request(roleApp)
      .get('/admin-only')
      .set('Authorization', `Bearer ${aLogin.body.data.token}`);
    expect(allowed.status).toBe(200);

    const expiredJwt = jwt.sign(
      { sub: String(admin._id), role: 'admin', tv: 0 },
      getEnv().JWT_SECRET,
      { expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('TOKEN_INVALID');
  });
});
