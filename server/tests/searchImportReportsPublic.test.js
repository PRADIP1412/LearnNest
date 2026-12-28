import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Attempt } from '../src/models/Attempt.js';
import { Batch } from '../src/models/Batch.js';
import { Course } from '../src/models/Course.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Setting } from '../src/models/Setting.js';
import { Subject } from '../src/models/Subject.js';
import { Test } from '../src/models/Test.js';
import { User } from '../src/models/User.js';
import { runOrphanUploadCleanupSweep } from '../src/services/assignments.service.js';
import { setStudyFileAdapterOverride } from '../src/services/studyFiles.service.js';
import { updateInstituteSettings } from '../src/services/settings.service.js';
import { buildReceiptPdfBuffer } from '../src/services/receiptPdf.service.js';
import { buildReportCardPdfBuffer } from '../src/services/reportCardPdf.service.js';
import { sendCentralEmail, setEmailTransportForTests, resetEmailTransportForTests } from '../src/services/email.service.js';

const TAG = `s72_${Date.now()}`;
const app = createApp({ enableRateLimit: false });
let passwordHash;

function tok(user) {
  return jwt.sign({ sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 }, getEnv().JWT_SECRET, { expiresIn: '1h' });
}

describe('Section 7.2 — Global search, CSV import, reports, settings/logo, PDFs & public site', () => {
  const createdUserIds = [];
  const createdCourseIds = [];
  const createdSubjectIds = [];
  const createdBatchIds = [];
  let savedSettingSnapshot = null;

  beforeAll(async () => {
    await connectDB(process.env.MONGODB_URI_TEST);
    passwordHash = await bcrypt.hash('TestPass@123', 6);
    savedSettingSnapshot = await Setting.findOne({ key: 'institute' }).lean();
  });

  afterAll(async () => {
    resetClock();
    resetEmailTransportForTests();
    setStudyFileAdapterOverride(null);
    vi.restoreAllMocks();
    await Promise.all([
      ActivityLog.deleteMany({ actorId: { $in: createdUserIds } }),
      Attempt.deleteMany({ studentId: { $in: createdUserIds } }),
      Test.deleteMany({ batchIds: { $in: createdBatchIds } }),
      Enrollment.deleteMany({ $or: [{ studentId: { $in: createdUserIds } }, { batchId: { $in: createdBatchIds } }] }),
      Batch.deleteMany({ _id: { $in: createdBatchIds } }),
      Subject.deleteMany({ _id: { $in: createdSubjectIds } }),
      Course.deleteMany({ _id: { $in: createdCourseIds } }),
      User.deleteMany({ $or: [{ _id: { $in: createdUserIds } }, { name: { $regex: `^${TAG}` } }, { phone: { $regex: '^99972' } }] }),
    ]);
    if (savedSettingSnapshot) {
      const { _id, ...rest } = savedSettingSnapshot;
      await Setting.replaceOne({ key: 'institute' }, rest, { upsert: true });
    } else {
      await Setting.deleteOne({ key: 'institute' });
    }
    await disconnectDB();
  });

  it('Global search (K4): role limits, Gujarati/Hindi, min 2 chars, regex-safe & teacher privacy (#3)', async () => {
    const [admin, teacher, otherTeacher, parent] = await User.insertMany([
      { name: 'Admin 72', username: `${TAG}_adm`, passwordHash, role: 'admin', status: 'active', mustChangePassword: false },
      { name: 'Teacher 72', username: `${TAG}_t1`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false },
      { name: 'Other Teacher 72', username: `${TAG}_t2`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false },
      { name: 'Parent 72', username: `${TAG}_p1`, passwordHash, role: 'parent', email: `${TAG}p@ex.com`, phone: '9997200001', status: 'active', mustChangePassword: false },
    ]);
    const student = await User.create({
      name: `${TAG} પટેલ`,
      username: `${TAG}_s1`,
      email: `${TAG}secret@ex.com`,
      phone: '9997200002',
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: {
        admissionNo: 'LN2026-7201',
        dob: '2011-05-10',
        address: 'Private Street 99',
        parentIds: [parent._id],
      },
    });
    const outsider = await User.create({
      name: `${TAG} Outsider`,
      username: `${TAG}_out`,
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
    });
    createdUserIds.push(admin._id, teacher._id, otherTeacher._id, parent._id, student._id, outsider._id);

    const course = await Course.create({ name: `${TAG} Std 10`, medium: 'Gujarati', status: 'active' });
    const subjGu = await Subject.create({ courseId: course._id, name: 'વિજ્ઞાન 72', status: 'active', units: [] });
    const subjHi = await Subject.create({ courseId: course._id, name: 'गणित 72', status: 'active', units: [] });
    const batch = await Batch.create({
      courseId: course._id,
      name: `${TAG} Morning`,
      academicYear: '2026-27',
      capacity: 10,
      activeCount: 1,
      status: 'active',
      teaching: [{ subjectId: subjGu._id, teacherId: teacher._id }],
    });
    createdCourseIds.push(course._id);
    createdSubjectIds.push(subjGu._id, subjHi._id);
    createdBatchIds.push(batch._id);
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-09-01', subjectIds: [] });

    // Student & parent blocked
    expect((await request(app).get('/api/v1/search?q=72').set('Authorization', `Bearer ${tok(student)}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/search?q=72').set('Authorization', `Bearer ${tok(parent)}`)).status).toBe(403);
    // Min 2 chars
    expect((await request(app).get('/api/v1/search?q=a').set('Authorization', `Bearer ${tok(admin)}`)).status).toBe(400);
    // Regex-injection safe
    const rxRes = await request(app).get('/api/v1/search?q=.*%2B?()[]').set('Authorization', `Bearer ${tok(admin)}`);
    expect(rxRes.status).toBe(200);
    // Gujarati & Hindi queries
    const guRes = await request(app).get(`/api/v1/search?q=${encodeURIComponent('વિજ્ઞાન')}`).set('Authorization', `Bearer ${tok(admin)}`);
    expect(guRes.status).toBe(200);
    expect(guRes.body.data.subjects.some((s) => s.name === 'વિજ્ઞાન 72')).toBe(true);
    const hiRes = await request(app).get(`/api/v1/search?q=${encodeURIComponent('गणित')}`).set('Authorization', `Bearer ${tok(admin)}`);
    expect(hiRes.status).toBe(200);
    expect(hiRes.body.data.subjects.some((s) => s.name === 'गणित 72')).toBe(true);

    // Teacher search strict scoping (#3): sees own student & parent NAME only, NEVER outsider/otherTeacher/private contacts
    const tRes = await request(app).get(`/api/v1/search?q=${encodeURIComponent(TAG)}`).set('Authorization', `Bearer ${tok(teacher)}`);
    expect(tRes.status).toBe(200);
    expect(tRes.body.data.students.map((s) => s.username)).toEqual([student.username]);
    expect(tRes.body.data.teachers).toEqual([]);
    const tJson = JSON.stringify(tRes.body.data);
    for (const secret of ['Private Street 99', '2011-05-10', '9997200001', '9997200002', `${TAG}secret@ex.com`, `${TAG}p@ex.com`, 'Outsider']) {
      expect(tJson).not.toContain(secret);
    }
    // Teacher searching by student's private email must NOT match
    const tEmail = await request(app).get(`/api/v1/search?q=${encodeURIComponent(`${TAG}secret@ex.com`)}`).set('Authorization', `Bearer ${tok(teacher)}`);
    expect(tEmail.body.data.students).toEqual([]);
  });

  it('CSV import (#1, #2): template BOM, 500-row cap, duplicate create-anyway, chunked resume & no bulk email', async () => {
    setClock(new Date('2026-09-10T06:00:00.000Z'));
    const admin = await User.create({ name: 'Imp Admin', username: `${TAG}_iadm`, passwordHash, role: 'admin', status: 'active', mustChangePassword: false });
    createdUserIds.push(admin._id);

    const emailSpy = vi.fn().mockResolvedValue({ sent: true });
    setEmailTransportForTests(emailSpy);

    const course = await Course.create({ name: `${TAG} Imp Std`, medium: 'English', status: 'active' });
    const batch = await Batch.create({ courseId: course._id, name: `${TAG} ImpBatch`, academicYear: '2026-27', capacity: 2, activeCount: 0, status: 'active' });
    createdCourseIds.push(course._id);
    createdBatchIds.push(batch._id);

    // Template starts with UTF-8 BOM
    const tpl = await request(app).get('/api/v1/users/import/template').set('Authorization', `Bearer ${tok(admin)}`);
    expect(tpl.status).toBe(200);
    expect(tpl.text.startsWith('\uFEFF')).toBe(true);

    // 501 rows rejected
    const bigCsv = ['name,dob', ...Array.from({ length: 501 }, (_, i) => `Stu ${i},2012-01-01`)].join('\n');
    const tooBig = await request(app).post('/api/v1/users/import/preview').set('Authorization', `Bearer ${tok(admin)}`).send({ csvText: bigCsv });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.code).toBe('TOO_MANY_ROWS');

    // Preview detects error, in-CSV dup, and checks capacity
    const csv = [
      'name,dob,gender,phone,email,address,parentName,parentPhone,parentEmail',
      `${TAG} A,2012-01-01,female,9997211111,a@ex.com,City A,Par A,9997211112,pa@ex.com`,
      `${TAG} A,2012-01-01,male,9997211113,a2@ex.com,City B,Par A,9997211112,pa@ex.com`,
      ',bad-dob,x,,,,,,',
    ].join('\n');
    const prev = await request(app).post('/api/v1/users/import/preview').set('Authorization', `Bearer ${tok(admin)}`).send({ csvText: csv, batchId: String(batch._id) });
    expect(prev.status).toBe(200);
    expect(prev.body.data.validCount).toBe(1);
    expect(prev.body.data.duplicateCount).toBe(1);
    expect(prev.body.data.errorCount).toBe(1);

    // Commit chunk 1 WITHOUT allowDuplicate -> creates 1, skips dup (lists in needsPasswordReset!)
    const c1 = await request(app)
      .post('/api/v1/users/import/commit')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ rows: [prev.body.data.rows[0], prev.body.data.rows[1]], batchId: String(batch._id), allowDuplicateRowIndices: [], sendEmail: false });
    expect(c1.status).toBe(200);
    expect(c1.body.data.createdCount).toBe(1);
    expect(c1.body.data.skippedCount).toBe(1);
    expect(c1.body.data.needsPasswordReset.length).toBe(1);
    expect(emailSpy).not.toHaveBeenCalled();

    // Password NEVER logged in activityLogs!
    const createdPwd = c1.body.data.credentials.find((c) => c.role === 'student').temporaryPassword;
    const logs = await ActivityLog.find({ actorId: admin._id, action: 'users.import_chunk' }).lean();
    expect(JSON.stringify(logs)).not.toContain(createdPwd);

    // Re-uploading exact same row creates 0 duplicates (#1 resume safety!)
    const cResume = await request(app)
      .post('/api/v1/users/import/commit')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ rows: [prev.body.data.rows[0]], batchId: String(batch._id), allowDuplicateRowIndices: [], sendEmail: false });
    expect(cResume.body.data.createdCount).toBe(0);
    expect(cResume.body.data.skippedCount).toBe(1);
    expect(cResume.body.data.needsPasswordReset.length).toBe(1);

    // Correction #2: "create anyway" explicitly creates second student with same name & DOB (reusing existing parent!)
    const cAllow = await request(app)
      .post('/api/v1/users/import/commit')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ rows: [prev.body.data.rows[1]], batchId: String(batch._id), allowDuplicateRowIndices: [2], sendEmail: false });
    expect(cAllow.body.data.createdCount).toBe(1);
    const sameNameCount = await User.countDocuments({ role: 'student', name: `${TAG} A`, 'studentProfile.dob': '2012-01-01' });
    expect(sameNameCount).toBe(2);
    // Track created ids for cleanup
    const extras = await User.find({ name: { $in: [`${TAG} A`, 'Par A'] } }).select('_id').lean();
    createdUserIds.push(...extras.map((e) => e._id));
  }, 60000);

  it('Reports (#3, #5), logo (#4), Gujarati/Hindi PDFs (#6), email footer & public site', async () => {
    setClock(new Date('2026-09-10T06:00:00.000Z'));
    const [admin, teacher] = await User.insertMany([
      { name: 'Rep Admin', username: `${TAG}_radm`, passwordHash, role: 'admin', status: 'active', mustChangePassword: false },
      { name: 'Rep Teacher', username: `${TAG}_rt`, passwordHash, role: 'teacher', status: 'active', mustChangePassword: false },
    ]);
    const stu = await User.create({
      name: '=CMD|calc', // formula injection test!
      username: `${TAG}_rs`,
      phone: '9997299999',
      email: `${TAG}r@ex.com`,
      passwordHash,
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: {
        admissionNo: 'LN2026-7299',
        dob: '2010-08-08',
        address: 'Hidden Addr 72',
      },
    });
    createdUserIds.push(admin._id, teacher._id, stu._id);

    const course = await Course.create({ name: `${TAG} RepStd`, medium: 'Gujarati', status: 'active' });
    const subj = await Subject.create({ courseId: course._id, name: 'RepSubj', status: 'active', units: [] });
    const batch = await Batch.create({
      courseId: course._id,
      name: `${TAG} RepBatch`,
      academicYear: '2026-27',
      capacity: 10,
      activeCount: 1,
      status: 'active',
      teaching: [{ subjectId: subj._id, teacherId: teacher._id }],
    });
    createdCourseIds.push(course._id);
    createdSubjectIds.push(subj._id);
    createdBatchIds.push(batch._id);
    await Enrollment.create({ studentId: stu._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-09-01', concessionPercent: 25, subjectIds: [] });

    // Closed test + Open test (Correction #5: performance export MUST exclude open/draft!)
    const [closedTest, openTest] = await Test.insertMany([
      { title: 'Closed Rep Test', kind: 'test', batchIds: [batch._id], subjectId: subj._id, published: true, maxMarks: 10, opensAt: new Date('2026-09-01T00:00:00Z'), closesAt: new Date('2026-09-02T00:00:00Z'), createdBy: teacher._id },
      { title: 'Open Rep Test', kind: 'test', batchIds: [batch._id], subjectId: subj._id, published: true, maxMarks: 10, opensAt: new Date('2026-09-10T00:00:00Z'), closesAt: new Date('2026-09-12T00:00:00Z'), createdBy: teacher._id },
    ]);
    await Attempt.insertMany([
      { testId: closedTest._id, studentId: stu._id, batchId: batch._id, status: 'submitted', score: 8 },
      { testId: openTest._id, studentId: stu._id, batchId: batch._id, status: 'submitted', score: 10 },
    ]);

    // Teacher blocked on fees report
    expect((await request(app).get('/api/v1/reports/fees').set('Authorization', `Bearer ${tok(teacher)}`)).status).toBe(403);
    // Teacher students CSV (#3): NO private contacts/dob/address/concession + UTF-8 BOM + formula safe!
    const tStuCsv = await request(app).get(`/api/v1/reports/students?batchId=${batch._id}&format=csv`).set('Authorization', `Bearer ${tok(teacher)}`);
    expect(tStuCsv.status).toBe(200);
    expect(tStuCsv.text.startsWith('\uFEFF')).toBe(true);
    expect(tStuCsv.text).toContain("'=CMD|calc");
    for (const secret of ['9997299999', `${TAG}r@ex.com`, '2010-08-08', 'Hidden Addr 72', 'Concession']) {
      expect(tStuCsv.text).not.toContain(secret);
    }
    // Performance CSV (#5): ONLY closed test!
    const perfCsv = await request(app).get(`/api/v1/reports/performance?batchId=${batch._id}&format=csv`).set('Authorization', `Bearer ${tok(teacher)}`);
    expect(perfCsv.status).toBe(200);
    expect(perfCsv.text).toContain('Closed Rep Test');
    expect(perfCsv.text).not.toContain('Open Rep Test');
    // Export audited in activityLogs
    const exportLogs = await ActivityLog.countDocuments({ actorId: teacher._id, action: 'report.export' });
    expect(exportLogs).toBe(2);

    // Correction #4: logo rejects WebP, saves PNG, deletes OLD only after save, orphan guard keeps logo!
    const badWebp = await request(app).post('/api/v1/uploads/sign').set('Authorization', `Bearer ${tok(admin)}`).send({ purpose: 'institute_logo', mimeType: 'image/webp', size: 10000 });
    expect(badWebp.status).toBe(400);
    const nonAdminLogo = await request(app).post('/api/v1/uploads/sign').set('Authorization', `Bearer ${tok(teacher)}`).send({ purpose: 'institute_logo', mimeType: 'image/png', size: 10000 });
    expect(nonAdminLogo.status).toBe(403);

    const oldLogoId = 'learnnest/learnnest_test/branding/logo/logo_old';
    const newLogoId = 'learnnest/learnnest_test/branding/logo/logo_new';
    const deleteSpy = vi.fn().mockResolvedValue({ result: 'ok' });
    await Setting.findOneAndUpdate(
      { key: 'institute' },
      { $set: { logo: { publicId: oldLogoId, url: 'https://invalid.example.test/broken-logo.png' }, instituteName: 'સરસ્વતી ટ્યુશન' } },
      { upsert: true }
    );
    await updateInstituteSettings({
      actorId: admin._id,
      data: { logo: { publicId: newLogoId }, address: 'Main Road, Surat', contactPhone: '9876543210', contactEmail: 'hi@saraswati.test', websiteTagline: 'Honest coaching' },
      deps: {
        verifyUploadedInstituteLogo: async (pid) => ({ publicId: pid, url: 'https://invalid.example.test/missing.png' }),
        deleteCloudinaryAsset: deleteSpy,
      },
    });
    expect(deleteSpy).toHaveBeenCalledWith(oldLogoId, { resourceType: 'image', type: 'upload' });

    // Orphan cleanup treats logo as referenced (#4)
    const deletedOrphans = [];
    setStudyFileAdapterOverride({
      listRecent: async () => [{ public_id: newLogoId, created_at: '2026-06-01T00:00:00Z' }],
      destroy: async (pid) => { deletedOrphans.push(pid); },
    });
    await runOrphanUploadCleanupSweep(Date.now());
    expect(deletedOrphans).toEqual([]);

    // Correction #4 & #6: Missing logo NEVER breaks PDFs, and Gujarati/Hindi institute names render with bundled Noto fonts!
    const instGuj = { instituteName: 'સરસ્વતી ટ્યુશન', logo: { url: 'https://invalid.example.test/missing.png' }, address: 'Surat', academicYear: '2026-27' };
    const instHin = { instituteName: 'सरस्वती ट्यूशन', logo: null, address: 'Jaipur', academicYear: '2026-27' };
    const recPdf = await buildReceiptPdfBuffer({ payment: { receiptNo: 'RCP-1', amount: 10000, method: 'cash', paidDate: '2026-09-10' }, student: { name: 'Riya', username: 'riya' }, institute: instGuj });
    expect(recPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const repPdf = await buildReportCardPdfBuffer({ student: { name: 'Riya', admissionNo: 'LN1' }, generatedAt: new Date(), attendance: { overallPercent: 100, present: 1, total: 1, subjects: [] }, batchHistory: [], items: [], dailyQuizSummary: { totalClosed: 0, percentage: null, currentStreak: 0 } }, instHin);
    expect(repPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // Public endpoint returns dynamic branding & coursesByMedium with ZERO private data
    const pub = await request(app).get('/api/v1/public');
    expect(pub.status).toBe(200);
    expect(pub.body.data.institute.name).toBe('સરસ્વતી ટ્યુશન');
    expect(Array.isArray(pub.body.data.coursesByMedium.Gujarati)).toBe(true);
    expect(JSON.stringify(pub.body.data)).not.toContain('Hidden Addr 72');

    // Email footer includes dynamic institute name & contact
    const sentEmails = [];
    setEmailTransportForTests(async (msg) => { sentEmails.push(msg); return { sent: true }; });
    await sendCentralEmail({ to: 'x@ex.com', subject: 'Hello', text: 'Body', skipCap: true });
    expect(sentEmails[0].text).toContain('સરસ્વતી ટ્યુશન');
    expect(sentEmails[0].text).toContain('Main Road, Surat');
  }, 60000);
});
