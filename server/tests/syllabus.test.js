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
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Setting } from '../src/models/Setting.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Counter } from '../src/models/Counter.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { runSyllabusV2Migration } from '../scripts/migrateSyllabusV2.js';
import {
  assertValidPdfBuffer,
  balanceUnitTopicEstimates,
  extractSyllabusFromPdfBuffer,
} from '../src/services/syllabusAi.service.js';
import {
  clearCustomSyllabusUsageCheckers,
  registerSyllabusUsageChecker,
} from '../src/services/syllabusUsage.service.js';
import {
  confirmSyllabusDraft,
  discardSyllabusDraft,
  extractSyllabusDraft,
} from '../src/modules/subjects/subjects.service.js';

const PREFIX = 't22_';
const MINIMAL_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

async function makeUser({ username, role, name, studentProfile, teacherProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
    teacherProfile,
  });
}

async function login(app, username) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 2.2 — Step 0 reconciliation & Smart Syllabus', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

  async function cleanup() {
    clearCustomSyllabusUsageCheckers();
    await Promise.all([
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      ActivityLog.deleteMany({}),
      Counter.deleteMany({ key: /^ai_syllabus:/ }),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    // Drop old non-collated unique indexes if present, then sync collated indexes.
    for (const model of [Course, Subject, Batch]) {
      const idxs = await model.collection.indexes().catch(() => []);
      for (const idx of idxs) {
        if (idx.name !== '_id_' && idx.unique && !idx.collation) {
          await model.collection.dropIndex(idx.name).catch(() => {});
        }
      }
    }
    await Promise.all([
      User.syncIndexes(),
      Course.syncIndexes(),
      Subject.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      Counter.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 22' });
    adminToken = await login(app, admin.username);
  });

  it('enforces name normalization, 2-60 length, letter requirement, and case-insensitive uniqueness', async () => {
    // Only digits/symbols -> rejected
    const noLetter = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '11-22-33' });
    expect(noLetter.status).toBe(400);

    // >60 chars -> rejected
    const tooLong = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Class ${'A'.repeat(60)}` });
    expect(tooLong.status).toBe(400);

    // Whitespace collapsed on create
    const c1 = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '  Class   11  ', stream: '  Science  ' });
    expect(c1.status).toBe(201);
    expect(c1.body.data.course.name).toBe('Class 11');
    expect(c1.body.data.course.stream).toBe('Science');

    // Case-insensitive duplicate course -> 409
    const cDup = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'class 11', stream: 'science' });
    expect(cDup.status).toBe(409);

    const courseId = c1.body.data.course.id;

    // Subject duplicate case-insensitive -> 409
    const s1 = await request(app)
      .post('/api/v1/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: '  Data   Mining  ' });
    expect(s1.status).toBe(201);
    expect(s1.body.data.subject.name).toBe('Data Mining');

    const sDup = await request(app)
      .post('/api/v1/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: 'data mining' });
    expect(sDup.status).toBe(409);

    // Batch duplicate case-insensitive -> 409
    const b1 = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: '  Morning   A ', academicYear: '2026-27', capacity: 10 });
    expect(b1.status).toBe(201);
    expect(b1.body.data.batch.name).toBe('Morning A');

    const bDup = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: 'morning a', academicYear: '2026-27', capacity: 10 });
    expect(bDup.status).toBe(409);
  });

  it('migrates legacy topics into General unit idempotently and stops without deleting duplicates', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const legacyTopicId = new mongoose.Types.ObjectId();

    // Insert raw legacy subject directly into Mongo collection
    const insertRes = await mongoose.connection.db.collection('subjects').insertOne({
      courseId: course._id,
      name: 'Chemistry',
      topics: [{ _id: legacyTopicId, name: '  Solid   State  ', order: 0 }],
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const noopLogger = { log: vi.fn(), error: vi.fn() };
    const run1 = await runSyllabusV2Migration({ logger: noopLogger });
    expect(run1.ok).toBe(true);
    expect(run1.subjectsMigrated).toBe(1);
    expect(run1.topicsMoved).toBe(1);

    const migrated = await Subject.findById(insertRes.insertedId).lean();
    expect(migrated.topics).toBeUndefined();
    expect(migrated.units).toHaveLength(1);
    expect(migrated.units[0].title).toBe('General');
    expect(String(migrated.units[0].topics[0]._id)).toBe(String(legacyTopicId));
    expect(migrated.units[0].topics[0].name).toBe('Solid State');
    expect(migrated.units[0].topics[0].estimatedClasses).toBe(1);

    // Running again is idempotent
    const run2 = await runSyllabusV2Migration({ logger: noopLogger });
    expect(run2.ok).toBe(true);
    expect(run2.subjectsMigrated).toBe(0);

    // Duplicate detection stops WITHOUT deleting existing records
    // (simulate legacy pre-collation DB index so duplicate can exist before migration).
    await Course.collection.dropIndex('name_1_stream_1').catch(() => {});
    try {
      await mongoose.connection.db.collection('courses').insertOne({
        name: 'class 12',
        stream: 'SCIENCE',
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const runDup = await runSyllabusV2Migration({ logger: noopLogger });
      expect(runDup.ok).toBe(false);
      expect(runDup.stoppedForDuplicates).toBe(true);
      expect(runDup.duplicates.courses).toHaveLength(1);
      // Nothing deleted!
      expect(await mongoose.connection.db.collection('courses').countDocuments({})).toBe(2);
    } finally {
      await Course.deleteMany({});
      await Course.syncIndexes();
    }
  });

  it('divides printed unit hours across topics, allows /Encrypt header PDFs, handles AI errors & retries', async () => {
    // Readable PDF containing /Encrypt token MUST NOT be rejected by buffer check
    const encReadable = Buffer.from('%PDF-1.4\n<< /Encrypt 10 0 R >>\n%%EOF\n');
    expect(() => assertValidPdfBuffer(encReadable)).not.toThrow();

    // Non-PDF rejected
    expect(() => assertValidPdfBuffer(Buffer.from('not a pdf at all'))).toThrow();

    // Printed hours divided across topics (never duplicated per topic!)
    const balanced = balanceUnitTopicEstimates([
      {
        title: 'Unit 1: Introduction',
        printedHours: 12,
        topics: [
          { name: 'Data Warehouse', estimatedClasses: 12, printedHours: 12 },
          { name: 'OLAP Operations', estimatedClasses: 12, printedHours: 12 },
          { name: 'Star Schema', estimatedClasses: 12, printedHours: 12 },
          { name: 'Data Cubes', estimatedClasses: 12, printedHours: 12 },
        ],
      },
    ]);
    const estSum = balanced[0].topics.reduce((s, t) => s + t.estimatedClasses, 0);
    const hrsSum = balanced[0].topics.reduce((s, t) => s + t.printedHours, 0);
    expect(estSum).toBe(12);
    expect(Math.round(hrsSum)).toBe(12);
    expect(balanced[0].topics.every((t) => t.estimatedClasses === 3)).toBe(true);

    // 503 retry succeeds on 2nd attempt
    let calls = 0;
    const mockRetryAi = {
      models: {
        generateContent: vi.fn(async () => {
          calls += 1;
          if (calls === 1) {
            const err = new Error('503 UNAVAILABLE');
            err.status = 503;
            throw err;
          }
          return {
            text: JSON.stringify({
              matchStatus: 'found',
              detectedSubjects: ['Physics'],
              warnings: [],
              units: [
                {
                  title: 'Kinematics',
                  printedHours: 6,
                  topics: [
                    { name: 'Speed & Velocity', estimatedClasses: 6, printedHours: 6 },
                    { name: 'Acceleration', estimatedClasses: 6, printedHours: 6 },
                  ],
                },
              ],
            }),
          };
        }),
      },
    };

    // AI is OFF by default in settings; verify syllabus extraction is blocked before enabling.
    await Setting.deleteMany({ key: 'institute' });
    await expect(
      extractSyllabusFromPdfBuffer({
        pdfBuffer: MINIMAL_PDF_BUFFER,
        subjectName: 'Physics',
        courseName: 'Class 11',
        aiClient: mockRetryAi,
        retryDelaysMs: [1, 1],
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_DISABLED' });
    expect(calls).toBe(0);

    await Setting.create({ key: 'institute', aiEnabled: true });

    const res = await extractSyllabusFromPdfBuffer({
      pdfBuffer: MINIMAL_PDF_BUFFER,
      subjectName: 'Physics',
      courseName: 'Class 11',
      aiClient: mockRetryAi,
      retryDelaysMs: [1, 1],
    });
    expect(calls).toBe(2);
    expect(res.matchStatus).toBe('found');
    expect(res.units[0].topics.reduce((s, t) => s + t.estimatedClasses, 0)).toBe(6);

    // Timeout -> 504 AI_TIMEOUT and quota refunded
    const mockTimeout = {
      models: {
        generateContent: vi.fn(async () => {
          const e = new Error('Request timed out');
          e.name = 'AbortError';
          throw e;
        }),
      },
    };
    await expect(
      extractSyllabusFromPdfBuffer({
        pdfBuffer: MINIMAL_PDF_BUFFER,
        subjectName: 'Physics',
        courseName: 'Class 11',
        aiClient: mockTimeout,
        dailyLimit: 2,
      })
    ).rejects.toMatchObject({ statusCode: 504, code: 'AI_TIMEOUT' });

    // Daily limit enforced (429 AI_DAILY_LIMIT)
    const mockOk = {
      models: {
        generateContent: vi.fn(async () => ({
          text: JSON.stringify({
            matchStatus: 'found',
            detectedSubjects: ['Physics'],
            warnings: [],
            units: [],
          }),
        })),
      },
    };
    await extractSyllabusFromPdfBuffer({
      pdfBuffer: MINIMAL_PDF_BUFFER,
      subjectName: 'Physics',
      courseName: 'Class 11',
      aiClient: mockOk,
      dailyLimit: 2,
    });
    await expect(
      extractSyllabusFromPdfBuffer({
        pdfBuffer: MINIMAL_PDF_BUFFER,
        subjectName: 'Physics',
        courseName: 'Class 11',
        aiClient: mockOk,
        dailyLimit: 2,
      })
    ).rejects.toMatchObject({ statusCode: 429, code: 'AI_DAILY_LIMIT' });
  });

  it('handles draft lifecycle, revision 409, empty confirm guard, retire/delete/reactivate same ID, and PDF cleanup', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const subject = await Subject.create({
      courseId: course._id,
      name: 'Data Mining',
      units: [],
      revision: 0,
    });

    const deletedAssets = [];
    const deps = (publicId, extractionOverride) => ({
      verifyUploadedSyllabusPdf: async () => ({
        url: `authenticated://raw/${publicId}`,
        publicId,
        type: 'application/pdf',
        name: 'v.pdf',
        size: MINIMAL_PDF_BUFFER.length,
      }),
      fetchPdfBuffer: async () => MINIMAL_PDF_BUFFER,
      extractSyllabusFromPdfBuffer: async () => extractionOverride,
      deleteCloudinaryAsset: async (pid) => {
        deletedAssets.push(pid);
        return { deleted: true };
      },
    });

    // Extract v1 as draft only — live syllabus untouched!
    const ext1 = await extractSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      publicId: `learnnest/syllabus/${subject._id}/v1.pdf`,
      deps: deps(`learnnest/syllabus/${subject._id}/v1.pdf`, {
        matchStatus: 'found',
        detectedSubjects: ['Data Mining'],
        warnings: [],
        units: [
          {
            title: 'Foundations',
            printedHours: 6,
            topics: [
              { name: 'Intro to DM', estimatedClasses: 3, printedHours: 3, isSuggestion: true },
              { name: 'Unused Topic', estimatedClasses: 3, printedHours: 3, isSuggestion: true },
            ],
          },
        ],
        model: 'mock-gemini',
        suggestedAt: new Date(),
      }),
    });

    const liveBefore = await Subject.findById(subject._id).lean();
    expect(liveBefore.units).toHaveLength(0);

    // Stale revision save -> 409 REVISION_CONFLICT
    const staleRes = await request(app)
      .put(`/api/v1/subjects/${subject._id}/syllabus/draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        units: [{ title: 'Stale Unit', topics: [{ name: 'T1', estimatedClasses: 1 }] }],
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe('REVISION_CONFLICT');

    // Empty unit confirm refused
    const emptyUnitSave = await request(app)
      .put(`/api/v1/subjects/${subject._id}/syllabus/draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: ext1.revision,
        units: [{ title: 'Empty Unit', topics: [] }],
      });
    expect(emptyUnitSave.status).toBe(200);
    const emptyConfirm = await request(app)
      .post(`/api/v1/subjects/${subject._id}/syllabus/confirm`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: emptyUnitSave.body.data.revision });
    expect(emptyConfirm.status).toBe(400);
    expect(emptyConfirm.body.error.code).toBe('EMPTY_UNIT');

    // Save back v1 topics and confirm v1
    const saveV1 = await request(app)
      .put(`/api/v1/subjects/${subject._id}/syllabus/draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: emptyUnitSave.body.data.revision,
        units: ext1.draft.units.map((u) => ({
          title: u.title,
          topics: u.topics.map((t) => ({ name: t.name, estimatedClasses: t.estimatedClasses })),
        })),
      });
    const pubV1 = await confirmSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      expectedRevision: saveV1.body.data.revision,
      deps: { deleteCloudinaryAsset: async (pid) => deletedAssets.push(pid) },
    });
    const introTopicId = pubV1.units[0].topics[0]._id;
    const unusedTopicId = pubV1.units[0].topics[1]._id;
    expect(pubV1.syllabus.version).toBe(1);

    // Mark "Intro to DM" as IN USE via central usage checker
    registerSyllabusUsageChecker('test_lectures', async ({ topicId }) => topicId === introTopicId);

    // Extract v2 replacing both topics with "New Topic"
    const ext2 = await extractSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      publicId: `learnnest/syllabus/${subject._id}/v2.pdf`,
      deps: deps(`learnnest/syllabus/${subject._id}/v2.pdf`, {
        matchStatus: 'found',
        detectedSubjects: ['Data Mining'],
        warnings: [],
        units: [
          {
            title: 'Foundations',
            printedHours: 4,
            topics: [{ name: 'New Topic', estimatedClasses: 4, printedHours: 4 }],
          },
        ],
        model: 'mock-gemini',
        suggestedAt: new Date(),
      }),
    });

    const cmpRes = await request(app)
      .get(`/api/v1/subjects/${subject._id}/syllabus/compare`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cmpRes.status).toBe(200);
    const remIntro = cmpRes.body.data.diff.removed.find((r) => r.id === introTopicId);
    const remUnused = cmpRes.body.data.diff.removed.find((r) => r.id === unusedTopicId);
    expect(remIntro.action).toBe('retire');
    expect(remUnused.action).toBe('delete');

    // Confirm v2: in-use topic retired, unused deleted, OLD PUBLISHED PDF deleted AFTER save!
    const pubV2 = await confirmSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      expectedRevision: ext2.revision,
      deps: { deleteCloudinaryAsset: async (pid) => deletedAssets.push(pid) },
    });
    expect(pubV2.syllabus.version).toBe(2);
    expect(deletedAssets).toContain(`learnnest/syllabus/${subject._id}/v1.pdf`);
    const v2Topics = pubV2.units[0].topics;
    expect(v2Topics.find((t) => t._id === introTopicId).status).toBe('retired');
    expect(v2Topics.find((t) => t._id === unusedTopicId)).toBeUndefined();

    // Returning retired topic reactivates with SAME _id!
    const reactivateSave = await request(app)
      .put(`/api/v1/subjects/${subject._id}/syllabus/draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: pubV2.revision,
        units: [
          {
            title: 'foundations',
            topics: [
              { name: 'intro to dm', estimatedClasses: 5 },
              { name: 'New Topic', estimatedClasses: 4 },
            ],
          },
        ],
      });
    const pubV3 = await confirmSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      expectedRevision: reactivateSave.body.data.revision,
      deps: { deleteCloudinaryAsset: async (pid) => deletedAssets.push(pid) },
    });
    const reactivated = pubV3.units[0].topics.find((t) => t._id === introTopicId);
    expect(reactivated).toBeDefined();
    expect(reactivated.status).toBe('active');
    expect(reactivated.estimatedClasses).toBe(5);

    // Discard draft cleans up orphaned draft PDF
    const extDiscard = await extractSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      publicId: `learnnest/syllabus/${subject._id}/discard.pdf`,
      deps: deps(`learnnest/syllabus/${subject._id}/discard.pdf`, {
        matchStatus: 'found',
        detectedSubjects: ['Data Mining'],
        warnings: [],
        units: [{ title: 'Temp', topics: [{ name: 'Temp Topic', estimatedClasses: 1 }] }],
        model: 'mock-gemini',
        suggestedAt: new Date(),
      }),
    });
    expect(extDiscard.revision).toBeGreaterThan(pubV3.revision);
    await discardSyllabusDraft({
      actorId: admin._id,
      subjectId: subject._id,
      deps: { deleteCloudinaryAsset: async (pid) => deletedAssets.push(pid) },
    });
    expect(deletedAssets).toContain(`learnnest/syllabus/${subject._id}/discard.pdf`);
  });

  it('enforces strict role access on syllabus reads (draft never leaked to non-admins)', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({
      courseId: course._id,
      name: 'Physics',
      units: [{ title: 'Kinematics', order: 0, status: 'active', topics: [{ name: 'Motion', order: 0, estimatedClasses: 2, status: 'active' }] }],
      syllabus: { version: 1, file: null },
      draft: { units: [{ title: 'SECRET DRAFT', topics: [] }], baseRevision: 0 },
    });
    const chem = await Subject.create({
      courseId: course._id,
      name: 'Chemistry',
      units: [{ title: 'Atoms', order: 0, status: 'active', topics: [{ name: 'Bohr Model', order: 0, estimatedClasses: 2, status: 'active' }] }],
      syllabus: { version: 1, file: null },
    });

    const tPhy = await makeUser({ username: `${PREFIX}t_phy`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const tOther = await makeUser({ username: `${PREFIX}t_other`, role: 'teacher', teacherProfile: { subjectIds: [] } });
    const pYes = await makeUser({ username: `${PREFIX}p_yes`, role: 'parent' });
    const sAll = await makeUser({ username: `${PREFIX}s_all`, role: 'student', studentProfile: { parentIds: [pYes._id] } });
    const sOnlyChem = await makeUser({ username: `${PREFIX}s_chem`, role: 'student' });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'Sci-A',
      academicYear: '2026-27',
      capacity: 10,
      teaching: [{ subjectId: phy._id, teacherId: tPhy._id }],
    });

    await Enrollment.create({ studentId: sAll._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [] });
    await Enrollment.create({ studentId: sOnlyChem._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [chem._id] });

    const tPhyTok = await login(app, tPhy.username);
    const tOtherTok = await login(app, tOther.username);
    const sAllTok = await login(app, sAll.username);
    const sChemTok = await login(app, sOnlyChem.username);
    const pYesTok = await login(app, pYes.username);

    // Allowed viewers see published units, NEVER draft
    for (const tok of [tPhyTok, sAllTok, pYesTok]) {
      const res = await request(app).get(`/api/v1/subjects/${phy._id}`).set('Authorization', `Bearer ${tok}`);
      expect(res.status).toBe(200);
      expect(res.body.data.subject.draft).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('SECRET DRAFT');
    }

    // Disallowed viewers blocked 403
    expect((await request(app).get(`/api/v1/subjects/${phy._id}`).set('Authorization', `Bearer ${tOtherTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/subjects/${phy._id}`).set('Authorization', `Bearer ${sChemTok}`)).status).toBe(403);

    // Non-admin summary list NEVER leaks draft or units
    const listRes = await request(app).get('/api/v1/subjects').set('Authorization', `Bearer ${sAllTok}`);
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(listRes.body)).not.toContain('SECRET DRAFT');
    expect(listRes.body.data.subjects[0].units).toBeUndefined();
    expect(listRes.body.data.subjects[0].hasDraft).toBeUndefined();

    // Non-admin cannot upload syllabus PDF or touch draft endpoints
    expect((await request(app).post('/api/v1/uploads/sign').set('Authorization', `Bearer ${tPhyTok}`).send({
      purpose: 'syllabus_pdf',
      subjectId: String(phy._id),
      mimeType: 'application/pdf',
      size: 1024,
    })).status).toBe(403);
  });
});
