import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { Batch } from '../src/models/Batch.js';
import { Course } from '../src/models/Course.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Subject } from '../src/models/Subject.js';
import { User } from '../src/models/User.js';
import {
  getAvatarFolder,
  getDbFolderPrefix,
  getStudentDocFolder,
  getSubjectBookFolder,
  getSyllabusUnitFolder,
  isAvatarOwnedByUser,
  isStudentDocOwnedByStudent,
  isSyllabusPdfOwnedBySubject,
} from '../src/utils/cloudinary.js';
import {
  cleanupOrphanedStudyUploads,
  getStudyFolder,
  isStudyFileOwnedByUser,
  setStudyFileAdapterOverride,
} from '../src/services/studyFiles.service.js';
import { runOrphanUploadCleanupSweep } from '../src/services/assignments.service.js';
import {
  makeAcademicEntityNameSchema,
  makeSyllabusTitleSchema,
  normalizeDisplayName,
} from '../src/utils/academics.js';
import { migrateCourseMediumOnCurrentDb } from '../scripts/migrateCourseMedium.js';
import { getImportStatePath, runLibraryImport } from '../scripts/importLibrary.js';

const PREFIX = 's64_';
let app;
let tmpDir;

async function makeUser({ username, role, name, studentProfile }) {
  const passwordHash = await bcrypt.hash('Pass@1234', 4);
  return User.create({
    username,
    role,
    name,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
  });
}

async function login(username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Pass@1234' });
  expect(res.status).toBe(200);
  return res.body.data.token;
}

async function cleanup() {
  const users = await User.find({ username: { $regex: `^${PREFIX}` } }).select('_id').lean();
  const uIds = users.map((u) => u._id);
  const courses = await Course.find({
    $or: [{ name: { $regex: `^${PREFIX}` } }, { name: { $regex: '^Std 64' } }],
  }).select('_id').lean();
  const cIds = courses.map((c) => c._id);
  const subjects = await Subject.find({ courseId: { $in: cIds } }).select('_id').lean();
  const sIds = subjects.map((s) => s._id);
  const batches = await Batch.find({ courseId: { $in: cIds } }).select('_id').lean();
  const bIds = batches.map((b) => b._id);

  await Promise.all([
    Enrollment.deleteMany({ batchId: { $in: bIds } }),
    Batch.deleteMany({ _id: { $in: bIds } }),
    Subject.deleteMany({ _id: { $in: sIds } }),
    Course.deleteMany({ _id: { $in: cIds } }),
    User.deleteMany({ _id: { $in: uIds } }),
  ]);
}

beforeAll(async () => {
  await connectDB(getEnv().MONGODB_URI_TEST);
  await migrateCourseMediumOnCurrentDb();
  await Promise.all([Course.syncIndexes(), Subject.syncIndexes()]);
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ln64-'));
  app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
    enablePublicRateLimit: false,
  });
});

beforeEach(async () => {
  setStudyFileAdapterOverride({
    getDownloadUrl: (f) => ({ url: `https://signed.example/${f.publicId}`, filename: f.name, expiresAt: new Date(Date.now() + 120000).toISOString() }),
    deleteFile: async () => ({ deleted: true }),
  });
  await cleanup();
});

afterAll(async () => {
  setStudyFileAdapterOverride(null);
  await cleanup();
  if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  await disconnectDB();
});

describe('Section 6.4 — Course medium, unit PDFs, subject books, DB-scoped Cloudinary & import script', () => {
  it('supports Gujarati and Hindi vowel marks (matras) in names and unit/topic titles', () => {
    const guName = 'વિજ્ઞાન અને ટેકનોલોજી';
    const hiName = 'भौतिक विज्ञान एवं रसायन';
    const unitTitle = 'એકમ 1: રાસાયણિક પ્રક્રિયાઓ અને સમીકરણો';
    expect(makeAcademicEntityNameSchema('Subject').parse(guName)).toBe(guName.normalize('NFC'));
    expect(makeAcademicEntityNameSchema('Subject').parse(hiName)).toBe(hiName.normalize('NFC'));
    expect(makeSyllabusTitleSchema('Unit').parse(unitTitle)).toBe(unitTitle.normalize('NFC'));
    expect(normalizeDisplayName('  વિજ્ઞાન   ')).toBe('વિજ્ઞાન');
  });

  it('Addition #1: scopes Cloudinary folders by DB name, keeps legacy files working, and orphan cleanup never deletes outside its own DB prefix', async () => {
    const dbRoot = getDbFolderPrefix();
    expect(dbRoot).toBe('learnnest/learnnest_test');
    expect(getAvatarFolder('u1')).toBe('learnnest/learnnest_test/avatars/u1');
    expect(getStudentDocFolder('s1')).toBe('learnnest/learnnest_test/documents/s1');
    expect(getSyllabusUnitFolder('sub1')).toBe('learnnest/learnnest_test/syllabus-units/sub1');
    expect(getSubjectBookFolder('sub1')).toBe('learnnest/learnnest_test/books/sub1');
    expect(getStudyFolder('u1', 'study')).toBe('learnnest/learnnest_test/study/u1');

    // Legacy unprefixed files STILL pass ownership checks!
    expect(isAvatarOwnedByUser('learnnest/avatars/u1/old.jpg', 'u1')).toBe(true);
    expect(isStudentDocOwnedByStudent('learnnest/documents/s1/old.pdf', 's1')).toBe(true);
    expect(isSyllabusPdfOwnedBySubject('learnnest/syllabus/sub1/old.pdf', 'sub1')).toBe(true);
    expect(isStudyFileOwnedByUser('learnnest/study/u1/old.pdf', 'u1', 'study')).toBe(true);

    // Cross-DB/user spoofs rejected
    expect(isStudyFileOwnedByUser('learnnest/learnnest/study/u1/prod.pdf', 'u1', 'study')).toBe(false);

    // Orphan cleanup strictly deletes ONLY inside `learnnest/learnnest_test/...`!
    const deleted = [];
    const oldDate = new Date(Date.now() - 48 * 3600_000).toISOString();
    setStudyFileAdapterOverride({
      listResources: async ({ prefix, resourceType }) => {
        if (prefix === 'learnnest/learnnest_test/study/' && resourceType === 'raw') {
          return [
            { public_id: 'learnnest/learnnest_test/study/u1/orphan.pdf', created_at: oldDate },
            { public_id: 'learnnest/learnnest/study/u1/prod_do_not_touch.pdf', created_at: oldDate },
            { public_id: 'learnnest/study/u1/legacy_do_not_touch.pdf', created_at: oldDate },
          ];
        }
        return [];
      },
      deleteFile: async (f) => {
        deleted.push(f.publicId);
        return { deleted: true };
      },
    });
    const res = await cleanupOrphanedStudyUploads({ referencedPublicIds: new Set(), dbName: 'learnnest_test' });
    expect(deleted).toEqual(['learnnest/learnnest_test/study/u1/orphan.pdf']);
    expect(res.deletedCount).toBe(1);
  });

  it('Course medium uniqueness (name + stream + medium) + Addition #4: dropdowns return ALL 32 courses and 212 subjects filtered by medium/standard', async () => {
    const admin = await makeUser({ username: `${PREFIX}a1`, role: 'admin', name: 'Admin 64' });
    const aTok = await login(admin.username);

    // Same name + stream in English & Gujarati BOTH succeed; duplicate medium fails 409!
    const cEn = await request(app).post('/api/v1/courses').set('Authorization', `Bearer ${aTok}`).send({ name: `${PREFIX}Std10`, stream: '', medium: 'English' });
    const cGu = await request(app).post('/api/v1/courses').set('Authorization', `Bearer ${aTok}`).send({ name: `${PREFIX}Std10`, stream: '', medium: 'Gujarati' });
    const cDup = await request(app).post('/api/v1/courses').set('Authorization', `Bearer ${aTok}`).send({ name: `${PREFIX}Std10`, stream: '', medium: 'English' });
    expect(cEn.status).toBe(201);
    expect(cGu.status).toBe(201);
    expect(cDup.status).toBe(409);

    // Seed 32 total courses & 212 total subjects quickly via insertMany
    const extraCourses = [];
    for (let i = 1; i <= 30; i += 1) {
      extraCourses.push({ name: `${PREFIX}C${String(i).padStart(2, '0')}`, stream: '', medium: i <= 15 ? 'English' : 'Gujarati', status: 'active' });
    }
    const insertedCourses = await Course.insertMany(extraCourses);
    const allC = [cEn.body.data.course, cGu.body.data.course, ...insertedCourses.map((c) => ({ id: String(c._id), medium: c.medium }))];
    const subDocs = [];
    for (let i = 0; i < 212; i += 1) {
      subDocs.push({ courseId: allC[i % allC.length].id, name: `${PREFIX}Subj_${String(i).padStart(3, '0')}`, status: 'active', units: [], books: [] });
    }
    await Subject.insertMany(subDocs);

    // Dropdown endpoints with limit=500 return ALL 32 courses and ALL 212 subjects (not truncated at 20 or 100!)
    const coursesAll = await request(app).get('/api/v1/courses?limit=500').set('Authorization', `Bearer ${aTok}`);
    expect(coursesAll.status).toBe(200);
    expect(coursesAll.body.data.courses.filter((c) => c.name.startsWith(PREFIX)).length).toBe(32);

    const coursesGu = await request(app).get('/api/v1/courses?medium=Gujarati&limit=500').set('Authorization', `Bearer ${aTok}`);
    expect(coursesGu.body.data.courses.filter((c) => c.name.startsWith(PREFIX)).length).toBe(16);

    const subjsAll = await request(app).get('/api/v1/subjects?limit=500').set('Authorization', `Bearer ${aTok}`);
    expect(subjsAll.status).toBe(200);
    expect(subjsAll.body.data.subjects.filter((s) => s.name.startsWith(PREFIX)).length).toBe(212);

    const subjsEnStd = await request(app).get(`/api/v1/subjects?medium=English&standard=${PREFIX}Std10&limit=500`).set('Authorization', `Bearer ${aTok}`);
    expect(subjsEnStd.body.data.subjects.every((s) => s.course.medium === 'English' && s.course.name === `${PREFIX}Std10`)).toBe(true);
  }, 60000);

  it('Addition #2: unit PDFs & subject books access control, orphan cleanup treats them referenced, and syllabus publish/merge/split NEVER loses a unit PDF', async () => {
    const admin = await makeUser({ username: `${PREFIX}a2`, role: 'admin', name: 'Admin 2' });
    const teacher = await makeUser({ username: `${PREFIX}t2`, role: 'teacher', name: 'Teacher 2' });
    const parent = await makeUser({ username: `${PREFIX}p2`, role: 'parent', name: 'Parent 2' });
    const student = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'Student 2', studentProfile: { parentIds: [parent._id] } });
    const outsider = await makeUser({ username: `${PREFIX}so`, role: 'student', name: 'Outsider' });

    const course = await Course.create({ name: `${PREFIX}Std10A`, stream: '', medium: 'Gujarati' });
    const u1Id = new mongoose.Types.ObjectId();
    const u2Id = new mongoose.Types.ObjectId();
    const t1Id = new mongoose.Types.ObjectId();
    const t2Id = new mongoose.Types.ObjectId();
    const unitFile = { publicId: `learnnest/learnnest_test/syllabus-units/x/u1.pdf`, url: 'authenticated://raw/u1', type: 'application/pdf', name: 'Unit 1.pdf', size: 1200 };
    const draftUnitFile = { publicId: `learnnest/learnnest_test/syllabus-units/x/du.pdf`, url: 'authenticated://raw/du', type: 'application/pdf', name: 'Draft Unit.pdf', size: 1200 };
    const bookFile = { publicId: `learnnest/learnnest_test/books/x/book.pdf`, url: 'authenticated://raw/b1', type: 'application/pdf', name: 'Science.pdf', size: 2200 };

    const subj = await Subject.create({
      courseId: course._id,
      name: `${PREFIX}વિજ્ઞાન`,
      units: [
        { _id: u1Id, title: 'Unit 1', order: 0, file: unitFile, status: 'active', topics: [{ _id: t1Id, name: 'Topic 1', order: 0, estimatedClasses: 1, status: 'active' }] },
        { _id: u2Id, title: 'Unit 2', order: 1, file: null, status: 'active', topics: [{ _id: t2Id, name: 'Topic 2', order: 0, estimatedClasses: 1, status: 'active' }] },
      ],
      books: [{ _id: new mongoose.Types.ObjectId(), title: 'Science Textbook', file: bookFile, uploadedBy: admin._id }],
      draft: { units: [{ _id: new mongoose.Types.ObjectId(), title: 'Temp', order: 0, file: draftUnitFile, topics: [] }], baseRevision: 0 },
      revision: 0,
    });
    const batch = await Batch.create({
      courseId: course._id, name: `${PREFIX}B1`, academicYear: '2026-27', capacity: 10, startDate: '2026-09-01',
      teaching: [{ subjectId: subj._id, teacherId: teacher._id }],
    });
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-09-01', subjectIds: [subj._id] });

    const aTok = await login(admin.username);
    const tTok = await login(teacher.username);
    const sTok = await login(student.username);
    const pTok = await login(parent.username);
    const oTok = await login(outsider.username);

    // Role-based access on unit PDF & subject book
    for (const tok of [aTok, tTok, sTok, pTok]) {
      expect((await request(app).get(`/api/v1/subjects/${subj._id}/units/${u1Id}/file`).set('Authorization', `Bearer ${tok}`)).status).toBe(200);
      expect((await request(app).get(`/api/v1/subjects/${subj._id}/books/${subj.books[0]._id}/file`).set('Authorization', `Bearer ${tok}`)).status).toBe(200);
    }
    expect((await request(app).get(`/api/v1/subjects/${subj._id}/units/${u1Id}/file`).set('Authorization', `Bearer ${oTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/subjects/${subj._id}/books/${subj.books[0]._id}/file`).set('Authorization', `Bearer ${oTok}`)).status).toBe(403);

    // Orphan cleanup sweep MUST treat unit file, draft unit file & book file as referenced!
    const deleted = [];
    const oldDate = new Date(Date.now() - 48 * 3600_000).toISOString();
    setStudyFileAdapterOverride({
      listResources: async ({ prefix, resourceType }) => {
        if (resourceType !== 'raw') return [];
        if (prefix === 'learnnest/learnnest_test/syllabus-units/') {
          return [{ public_id: unitFile.publicId, created_at: oldDate }, { public_id: draftUnitFile.publicId, created_at: oldDate }];
        }
        if (prefix === 'learnnest/learnnest_test/books/') {
          return [{ public_id: bookFile.publicId, created_at: oldDate }];
        }
        return [];
      },
      deleteFile: async (f) => {
        deleted.push(f.publicId);
        return { deleted: true };
      },
    });
    await runOrphanUploadCleanupSweep();
    expect(deleted).toEqual([]);

    // Publish draft that drops Unit 1 (simulating merge/re-upload) -> Unit 1 MUST remain retired WITH its file intact!
    const saveRes = await request(app).put(`/api/v1/subjects/${subj._id}/syllabus/draft`).set('Authorization', `Bearer ${aTok}`).send({
      expectedRevision: 0,
      units: [{ _id: String(u2Id), title: 'Unit 2 Merged', order: 0, topics: [{ _id: String(t2Id), name: 'Topic 2', order: 0, estimatedClasses: 2 }] }],
    });
    expect(saveRes.status).toBe(200);
    const confRes = await request(app).post(`/api/v1/subjects/${subj._id}/syllabus/confirm`).set('Authorization', `Bearer ${aTok}`).send({
      expectedRevision: saveRes.body.data.revision,
    });
    expect(confRes.status).toBe(200);
    const afterSubj = await Subject.findById(subj._id).lean();
    const keptUnit1 = afterSubj.units.find((u) => String(u._id) === String(u1Id));
    expect(keptUnit1).toBeTruthy();
    expect(keptUnit1.status).toBe('retired');
    expect(keptUnit1.file.publicId).toBe(unitFile.publicId);
  }, 60000);

  it('import script: separate progress per DB (#3), dry-run, filters, idempotent rerun & preserves admin edits', async () => {
    // Addition #3: separate state files per DB name
    expect(getImportStatePath('learnnest', tmpDir)).not.toBe(getImportStatePath('learnnest_test', tmpDir));

    const contentRoot = path.join(tmpDir, 'content');
    const unitDir = path.join(contentRoot, 'Medium/Gujarati/Syllabus/Std 64/Science');
    const bookDir = path.join(contentRoot, 'Medium/Gujarati/Books/Std 64');
    fs.mkdirSync(unitDir, { recursive: true });
    fs.mkdirSync(bookDir, { recursive: true });
    const tinyPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    fs.writeFileSync(path.join(unitDir, 'Unit 1.pdf'), tinyPdf);
    fs.writeFileSync(path.join(bookDir, 'Science.pdf'), tinyPdf);

    const csvPath = path.join(tmpDir, 'FILE_INDEX.csv');
    fs.writeFileSync(csvPath, [
      'Medium,Standard,Stream,Subject,Material Type,File Name,Relative File Path',
      'Gujarati,Std 64,,Science,Syllabus,Unit 1.pdf,Medium/Gujarati/Syllabus/Std 64/Science/Unit 1.pdf',
      'Gujarati,Std 64,,Science,Book,Science.pdf,Medium/Gujarati/Books/Std 64/Science.pdf',
    ].join('\n'));

    const uploads = [];
    const mockUpload = async ({ fullPath, folder, publicId }) => {
      uploads.push({ folder, publicId });
      return { url: `authenticated://raw/${folder}/${publicId}`, publicId: `${folder}/${publicId}`, type: 'application/pdf', name: path.basename(fullPath), size: tinyPdf.length };
    };

    // Dry run uploads nothing and creates nothing
    const dry = await runLibraryImport({ csvPath, contentRoot, dryRun: true, stateDir: tmpDir, uploadFn: mockUpload });
    expect(dry.wouldUpload).toBe(2);
    expect(uploads.length).toBe(0);

    // First real run imports into learnnest_test DB-scoped folders!
    const run1 = await runLibraryImport({ csvPath, contentRoot, stateDir: tmpDir, uploadFn: mockUpload });
    expect(run1.uploaded).toBe(2);
    expect(uploads.every((u) => u.folder.startsWith('learnnest/learnnest_test/'))).toBe(true);

    // Admin renames Unit 1 -> custom Gujarati title with vowel marks + adds a topic
    const importedSubj = await Subject.findOne({ name: 'Science', courseId: (await Course.findOne({ name: 'Std 64', medium: 'Gujarati' }).lean())._id }).lean();
    expect(importedSubj.units.length).toBe(1);
    expect(importedSubj.units[0].title).toBe('Unit 1');
    expect(importedSubj.units[0].topics.length).toBe(1);
    expect(importedSubj.books.length).toBe(1);

    await Subject.updateOne(
      { _id: importedSubj._id },
      { $set: { 'units.0.title': 'એકમ 1: પ્રકાશ' } }
    );

    // Second run is idempotent: 0 duplicates, 0 re-uploads, admin edit PRESERVED!
    const run2 = await runLibraryImport({ csvPath, contentRoot, stateDir: tmpDir, uploadFn: mockUpload });
    expect(run2.uploaded).toBe(0);
    expect(run2.skippedUnchanged).toBe(2);
    const afterSubj = await Subject.findById(importedSubj._id).lean();
    expect(afterSubj.units.length).toBe(1);
    expect(afterSubj.units[0].title).toBe('એકમ 1: પ્રકાશ');
    expect(afterSubj.books.length).toBe(1);
  });
});
