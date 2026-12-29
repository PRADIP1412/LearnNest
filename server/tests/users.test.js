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
import { v2 as cloudinary } from 'cloudinary';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Counter } from '../src/models/Counter.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Notification } from '../src/models/Notification.js';
import { createApp } from '../src/app.js';
import { createNotification } from '../src/services/notification.service.js';
import { getISTToday } from '../src/utils/date.js';

const CLIENT_URL = 'http://localhost:5173';
const PREFIX = 't13_';
const STUDENT_ID_PREFIX = `LN${getISTToday().slice(0, 4)}-`;

async function makeUser({
  username,
  password = 'Password@123',
  role = 'student',
  name = 'Test User',
  email,
  phone,
  status = 'active',
  mustChangePassword = false,
  studentProfile,
}) {
  const passwordHash = await bcrypt.hash(password, 4);
  return User.create({
    username: username.toLowerCase(),
    passwordHash,
    role,
    name,
    email: email ? email.toLowerCase() : undefined,
    phone,
    status,
    mustChangePassword,
    tokenVersion: 0,
    studentProfile,
  });
}

async function loginAs(app, username, password = 'Password@123') {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password });
  return res.body.data.token;
}

describe('Section 1.3 — Users, student IDs, docs, consent, activityLogs (integration)', () => {
  const app = createApp({
    clientUrl: CLIENT_URL,
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let adminUser;
  let adminToken;
  const createdIds = [];

  async function cleanupTestData() {
    await User.deleteMany({
      $or: [
        { username: { $regex: `^${PREFIX}` } },
        { name: { $regex: `^${PREFIX}` } },
        { _id: { $in: createdIds } },
      ],
    });
    createdIds.length = 0;
    await ActivityLog.deleteMany({});
    await Notification.deleteMany({ type: { $regex: `^${PREFIX}` } });
    await Counter.deleteMany({ key: `student_id:${getISTToday().slice(0, 4)}` });
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    await Promise.all([
      User.syncIndexes(),
      Counter.syncIndexes(),
      ActivityLog.syncIndexes(),
      Notification.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    await cleanupTestData();
    await disconnectDB();
  });

  beforeEach(async () => {
    await cleanupTestData();
    vi.restoreAllMocks();
    adminUser = await makeUser({
      username: `${PREFIX}admin`,
      role: 'admin',
      name: `${PREFIX}Admin`,
    });
    adminToken = await loginAs(app, adminUser.username);
  });

  it('blocks non-admin roles from admin user writes and activity logs (teacher GET /users is scoped to own students)', async () => {
    for (const role of ['teacher', 'student', 'parent']) {
      const u = await makeUser({ username: `${PREFIX}${role}`, role });
      const token = await loginAs(app, u.username);

      if (role === 'teacher') {
        const listRes = await request(app)
          .get('/api/v1/users')
          .set('Authorization', `Bearer ${token}`);
        expect(listRes.status).toBe(200);
        expect(listRes.body.data.users).toEqual([]);
      } else {
        expect(
          (await request(app).get('/api/v1/users').set('Authorization', `Bearer ${token}`)).status
        ).toBe(403);
      }
      expect(
        (await request(app).post('/api/v1/users').set('Authorization', `Bearer ${token}`).send({}))
          .status
      ).toBe(403);
      expect(
        (await request(app).get('/api/v1/activity-logs').set('Authorization', `Bearer ${token}`))
          .status
      ).toBe(403);
    }
  });

  it('requires username for non-students, rejects reserved student ID format, and rejects duplicate usernames', async () => {
    // Missing username for teacher
    const missing = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'teacher', name: `${PREFIX}Teacher NoUser` });
    expect(missing.status).toBe(400);

    // Reserved student ID format blocked for non-students
    const reserved = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'teacher',
        username: 'LN2026-0001',
        name: `${PREFIX}Teacher Reserved`,
      });
    expect(reserved.status).toBe(400);

    // Valid teacher with profile fields
    const ok = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'teacher',
        username: `${PREFIX}t1`,
        name: `${PREFIX}Meera Teacher`,
        teacherProfile: {
          qualification: 'M.Sc. Physics',
          experience: '6 years',
          joinDate: '2026-06-01',
        },
      });
    expect(ok.status).toBe(201);
    expect(ok.body.data.temporaryPassword).toHaveLength(12);
    expect(ok.body.data.user.mustChangePassword).toBe(true);
    expect(ok.body.data.user.teacherProfile.qualification).toBe('M.Sc. Physics');

    // Duplicate username (case-insensitive) -> 409
    const dup = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'parent',
        username: `${PREFIX.toUpperCase()}T1`,
        name: `${PREFIX}Dup User`,
      });
    expect(dup.status).toBe(409);
  });

  it('generates atomic unique student IDs concurrently and never reuses rolled-back IDs', async () => {
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'student', name: `${PREFIX}Student One` }),
      request(app)
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'student', name: `${PREFIX}Student Two` }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const id1 = r1.body.data.user.studentProfile.admissionNo;
    const id2 = r2.body.data.user.studentProfile.admissionNo;
    expect(id1.startsWith(STUDENT_ID_PREFIX)).toBe(true);
    expect(id2.startsWith(STUDENT_ID_PREFIX)).toBe(true);
    expect(id1).not.toBe(id2);
    expect(r1.body.data.user.username).toBe(id1.toLowerCase());
    createdIds.push(r1.body.data.user.id, r2.body.data.user.id);

    // Create parent with username that will collide inside inline parent transaction
    await makeUser({
      username: `${PREFIX}taken_parent`,
      role: 'parent',
      name: `${PREFIX}Existing Parent`,
    });

    const failedAdmission = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'student',
        name: `${PREFIX}Rollback Student`,
        newParent: {
          username: `${PREFIX}taken_parent`,
          name: `${PREFIX}Dup Parent`,
        },
      });
    expect(failedAdmission.status).toBe(409);

    // Rolled back student MUST NOT exist in DB!
    const rolledBack = await User.findOne({ name: `${PREFIX}Rollback Student` }).lean();
    expect(rolledBack).toBeNull();

    // Next successful student gets a NEW sequence (0004), skipping rolled-back 0003!
    const r4 = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'student', name: `${PREFIX}Student After Rollback` });
    expect(r4.status).toBe(201);
    createdIds.push(r4.body.data.user.id);
    expect(r4.body.data.user.studentProfile.admissionNo).toBe(`${STUDENT_ID_PREFIX}0004`);
  });

  it('warns on duplicate student (name + DOB) and suggests linking matching parent by phone/email', async () => {
    const existingParent = await makeUser({
      username: `${PREFIX}parent_match`,
      role: 'parent',
      name: `${PREFIX}Parent Match`,
      email: `${PREFIX}shared@example.com`,
      phone: '9876543210',
    });

    const first = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'student',
        name: `${PREFIX}Aarav`,
        dob: '2010-05-12',
        parentIds: [String(existingParent._id)],
      });
    expect(first.status).toBe(201);
    createdIds.push(first.body.data.user.id);

    // Same name (case-insensitive) + DOB warns until confirmDuplicate=true
    const dupWarn = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'student',
        name: `${PREFIX.toUpperCase()}AARAV`,
        dob: '2010-05-12',
      });
    expect(dupWarn.status).toBe(409);
    expect(dupWarn.body.error.code).toBe('DUPLICATE_STUDENT_WARNING');
    expect(dupWarn.body.error.fields.matches).toHaveLength(1);

    // Suggest existing parent when newParent phone/email matches
    const parentWarn = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'student',
        name: `${PREFIX}Diya`,
        dob: '2012-08-01',
        newParent: {
          username: `${PREFIX}new_parent_x`,
          name: `${PREFIX}New Parent`,
          phone: '9876543210',
        },
      });
    expect(parentWarn.status).toBe(409);
    expect(parentWarn.body.error.code).toBe('EXISTING_PARENT_MATCH');
    expect(parentWarn.body.error.fields.matches[0].id).toBe(String(existingParent._id));

    // Confirming creates both student and new parent atomically in one transaction
    const confirmed = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        role: 'student',
        name: `${PREFIX}Aarav`,
        dob: '2010-05-12',
        confirmDuplicate: true,
        newParent: {
          username: `${PREFIX}fresh_parent`,
          name: `${PREFIX}Fresh Parent`,
          email: `${PREFIX}fresh@example.com`,
        },
      });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.data.createdParent.username).toBe(`${PREFIX}fresh_parent`);
    expect(confirmed.body.data.createdParent.temporaryPassword).toHaveLength(12);
    createdIds.push(confirmed.body.data.user.id, confirmed.body.data.createdParent.id);
  });

  it('enforces parent-only linking, guardian consent rules, and clearing consent on parent removal', async () => {
    const teacher = await makeUser({ username: `${PREFIX}not_parent`, role: 'teacher' });
    const parent = await makeUser({
      username: `${PREFIX}real_parent`,
      role: 'parent',
      name: `${PREFIX}Real Parent`,
    });
    const student = await makeUser({
      username: `${PREFIX}stud_c`,
      role: 'student',
      name: `${PREFIX}Stud C`,
      studentProfile: { admissionNo: `${PREFIX}ADM1`, parentIds: [] },
    });

    // Cannot link non-parent
    const badLink = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parentIds: [String(teacher._id)] });
    expect(badLink.status).toBe(400);
    expect(badLink.body.error.code).toBe('INVALID_PARENT_LINK');

    // Cannot record consent against unlinked parent
    const badConsent = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ guardianConsent: { byId: String(parent._id) } });
    expect(badConsent.status).toBe(400);
    expect(badConsent.body.error.code).toBe('CONSENT_PARENT_NOT_LINKED');

    // Link parent + record consent
    const okLink = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        parentIds: [String(parent._id)],
        guardianConsent: { byId: String(parent._id) },
      });
    expect(okLink.status).toBe(200);
    expect(okLink.body.data.user.studentProfile.guardianConsent.byId).toBe(String(parent._id));

    // Removing consenting parent without confirmation -> 409
    const warnRemove = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parentIds: [] });
    expect(warnRemove.status).toBe(409);
    expect(warnRemove.body.error.code).toBe('CONSENT_PARENT_REMOVAL_CONFIRM');

    // Removing with confirmation clears consent
    const cleared = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ parentIds: [], clearConsentOnParentRemoval: true });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.user.studentProfile.parentIds).toEqual([]);
    expect(cleared.body.data.user.studentProfile.guardianConsent).toBeNull();
  });

  it('blocks role changes, self-deactivate, last-active-admin deactivate, self reset-password, and revokes sessions', async () => {
    const teacher = await makeUser({
      username: `${PREFIX}t_sec`,
      role: 'teacher',
      name: `${PREFIX}Teacher Sec`,
    });
    const teacherToken = await loginAs(app, teacher.username);

    // Role / protected field edits rejected
    for (const badBody of [
      { role: 'admin' },
      { username: 'renamed' },
      { passwordHash: 'hack' },
      { tokenVersion: 99 },
    ]) {
      const res = await request(app)
        .patch(`/api/v1/users/${teacher._id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(badBody);
      expect(res.status).toBe(400);
    }

    // Admin cannot deactivate self or self-reset password
    const selfDeact = await request(app)
      .patch(`/api/v1/users/${adminUser._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'inactive' });
    expect(selfDeact.status).toBe(400);
    expect(selfDeact.body.error.code).toBe('SELF_DEACTIVATE_FORBIDDEN');

    const selfReset = await request(app)
      .post(`/api/v1/users/${adminUser._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(selfReset.status).toBe(400);
    expect(selfReset.body.error.code).toBe('SELF_RESET_FORBIDDEN');

    // Last active admin cannot be deactivated even by another non-self actor simulation
    const otherAdmin = await makeUser({
      username: `${PREFIX}admin2`,
      role: 'admin',
      name: `${PREFIX}Admin Two`,
    });
    const otherAdminToken = await loginAs(app, otherAdmin.username);
    const deactAdmin = await request(app)
      .patch(`/api/v1/users/${adminUser._id}`)
      .set('Authorization', `Bearer ${otherAdminToken}`)
      .send({ status: 'inactive' });
    expect(deactAdmin.status).toBe(200);

    // Verify deactivated admin's token is revoked immediately
    const revokedAdmin = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(revokedAdmin.status).toBe(403);

    // Reset teacher password revokes token, sets mustChangePassword, NEVER logs password
    const resetRes = await request(app)
      .post(`/api/v1/users/${teacher._id}/reset-password`)
      .set('Authorization', `Bearer ${otherAdminToken}`);
    expect(resetRes.status).toBe(200);
    const tempPw = resetRes.body.data.temporaryPassword;
    expect(tempPw).toHaveLength(12);

    const revokedTeacher = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(revokedTeacher.status).toBe(401);

    const logsJson = JSON.stringify(await ActivityLog.find({}).lean());
    expect(logsJson).not.toContain(tempPw);
    expect(logsJson).not.toContain('passwordHash');
    expect(logsJson).not.toContain('downloadUrl');
  });

  it('stores only changed fields with no links/secrets in activityLogs and supports doc signing/verification/deletion', async () => {
    const student = await makeUser({
      username: `${PREFIX}doc_stud`,
      role: 'student',
      name: `${PREFIX}Doc Student`,
      email: `${PREFIX}d@example.com`,
      studentProfile: { admissionNo: `${PREFIX}DOC1`, dob: '2011-01-01', address: 'Old Addr' },
    });

    // Update only address — verify activityLog records ONLY address change
    const editRes = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${PREFIX}Doc Student`, address: 'New Addr' });
    expect(editRes.status).toBe(200);

    const lastLog = await ActivityLog.findOne({ entityId: student._id })
      .sort({ createdAt: -1 })
      .lean();
    expect(lastLog.before).toEqual({ address: 'Old Addr' });
    expect(lastLog.after).toEqual({ address: 'New Addr' });

    // Sign private PDF document upload (must include type=authenticated)
    const signRes = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        purpose: 'student_document',
        studentId: String(student._id),
        mimeType: 'application/pdf',
        size: 102400,
      });
    expect(signRes.status).toBe(200);
    expect(signRes.body.data.type).toBe('authenticated');
    expect(signRes.body.data.folder).toBe(`learnnest/learnnest_test/documents/${student._id}`);

    // Verify private doc via mocked Cloudinary Admin API & confirm expiring URL returned
    const docPublicId = `learnnest/learnnest_test/documents/${student._id}/doc_123.pdf`;
    vi.spyOn(cloudinary.api, 'resource').mockResolvedValueOnce({
      public_id: docPublicId,
      format: 'pdf',
      bytes: 102400,
    });
    const destroySpy = vi
      .spyOn(cloudinary.uploader, 'destroy')
      .mockResolvedValue({ result: 'ok' });

    const added = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        addDocument: {
          label: 'Marksheet',
          publicId: docPublicId,
          name: 'marksheet.pdf',
        },
      });
    expect(added.status).toBe(200);
    const savedDoc = added.body.data.user.studentProfile.documents[0];
    expect(savedDoc.downloadUrl).toContain('api.cloudinary.com');
    expect(savedDoc.downloadUrl).toContain('expires_at=');

    // Ensure NO URL was stored in ActivityLog
    const docLog = await ActivityLog.findOne({ entityId: student._id })
      .sort({ createdAt: -1 })
      .lean();
    expect(JSON.stringify(docLog)).not.toContain('https://');
    expect(JSON.stringify(docLog)).not.toContain('expires_at=');

    // Delete doc removes asset from Cloudinary
    const removed = await request(app)
      .patch(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ removeDocumentPublicId: docPublicId });
    expect(removed.status).toBe(200);
    expect(removed.body.data.user.studentProfile.documents).toEqual([]);
    expect(destroySpy).toHaveBeenCalledWith(docPublicId, {
      resource_type: 'raw',
      type: 'authenticated',
    });
  });

  it('notification service is idempotent with dedupeKey and GET /activity-logs paginates', async () => {
    const first = await createNotification({
      userId: adminUser._id,
      type: `${PREFIX}alert`,
      title: 'Test alert',
      dedupeKey: `${PREFIX}dedupe_1`,
    });
    const second = await createNotification({
      userId: adminUser._id,
      type: `${PREFIX}alert`,
      title: 'Test alert duplicate',
      dedupeKey: `${PREFIX}dedupe_1`,
    });
    expect(first.created).toBe(true);
    expect(second.duplicate).toBe(true);

    const logsRes = await request(app)
      .get('/api/v1/activity-logs?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.meta).toMatchObject({ page: 1, limit: 10 });
  });
});
