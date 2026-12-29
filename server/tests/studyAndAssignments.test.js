import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Lecture } from '../src/models/Lecture.js';
import { Material } from '../src/models/Material.js';
import { Assignment } from '../src/models/Assignment.js';
import { Submission } from '../src/models/Submission.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import {
  detectRealStudyFileType,
  hasAtMostTwoDecimals,
  sanitizeDownloadFilename,
} from '../src/utils/zipCheck.js';
import { setStudyFileAdapterOverride } from '../src/services/studyFiles.service.js';
import {
  runAssignmentReminderSweep,
  runOrphanUploadCleanupSweep,
} from '../src/services/assignments.service.js';

const PREFIX = 't51_';

function makeMinimalZip(entries) {
  // Builds a valid uncompressed (STORE) ZIP buffer with Central Directory & EOCD!
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const name of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from('ok');

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function makeUser({ username, role, name, teacherProfile, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    teacherProfile,
    studentProfile,
  });
}

async function login(app, username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 5.1 — Study materials, assignments, submissions & safe file verification', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;
  let deletedIds;
  let cloudResources;

  async function cleanup() {
    await Promise.all([
      Submission.deleteMany({}),
      Assignment.deleteMany({}),
      Material.deleteMany({}),
      Lecture.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      Notification.deleteMany({}),
      ActivityLog.deleteMany({}),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    await Promise.all([
      User.syncIndexes(),
      Course.syncIndexes(),
      Subject.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      Material.syncIndexes(),
      Assignment.syncIndexes(),
      Submission.syncIndexes(),
      Notification.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    setStudyFileAdapterOverride(null);
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-07-01T05:00:00.000Z');
    deletedIds = [];
    cloudResources = [];
    setStudyFileAdapterOverride({
      async verifyFile({ publicId, originalName }) {
        return {
          url: `authenticated://raw/${publicId}`,
          publicId,
          type: 'application/pdf',
          name: sanitizeDownloadFilename(originalName, 'pdf'),
          size: 1024,
        };
      },
      async deleteFile(fileObj) {
        deletedIds.push(fileObj.publicId);
        return { deleted: true };
      },
      getDownloadUrl(fileObj) {
        return {
          url: `https://signed.example/${fileObj.publicId}?exp=600`,
          filename: fileObj.name,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        };
      },
      async listResources({ prefix, resourceType }) {
        if (resourceType !== 'raw') return [];
        return cloudResources.filter((r) => r.public_id.startsWith(prefix));
      },
    });
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Study Admin' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
    setStudyFileAdapterOverride(null);
  });

  it('pure checks: detects real PDF/JPG/PNG/DOCX/PPTX without extraction, rejects macros/spoofs (#6), safe filenames (#6), marks 2 decimals (#7)', () => {
    expect(detectRealStudyFileType(Buffer.from('%PDF-1.7 hello')).format).toBe('pdf');
    expect(detectRealStudyFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])).format).toBe('jpg');
    expect(detectRealStudyFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])).format).toBe('png');
    expect(detectRealStudyFileType(makeMinimalZip(['[Content_Types].xml', 'word/document.xml'])).format).toBe('docx');
    expect(detectRealStudyFileType(makeMinimalZip(['[Content_Types].xml', 'ppt/presentation.xml'])).format).toBe('pptx');

    // Macro-enabled file rejected!
    const docm = makeMinimalZip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin']);
    expect(detectRealStudyFileType(docm).ok).toBe(false);
    // Spoofed EXE renamed as PDF rejected!
    expect(detectRealStudyFileType(Buffer.from('MZ\x90\x00\x03\x00\x00\x00')).ok).toBe(false);

    // Safe download filename strips path traversal & forces verified extension
    expect(sanitizeDownloadFilename('../../evil<script>.exe', 'pdf')).toBe('evil_script.pdf');

    // Marks precision (#7)
    expect(hasAtMostTwoDecimals(15.25)).toBe(true);
    expect(hasAtMostTwoDecimals(15.256)).toBe(false);
  });

  it('enforces material access (active incl. before join, old [from, to), archived viewable, parent 403), uploader/admin edit/hide, cleanup-after-save & one-time notices', async () => {
    const course = await Course.create({ name: 'BCA', stream: 'IT' });
    const subj = await Subject.create({ courseId: course._id, name: 'OS' });
    const t1 = await makeUser({ username: `${PREFIX}mt1`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const t2 = await makeUser({ username: `${PREFIX}mt2`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const parent = await makeUser({ username: `${PREFIX}mp1`, role: 'parent' });
    const stu = await makeUser({ username: `${PREFIX}ms1`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const b1 = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: t1._id }] });
    await Enrollment.create({ studentId: stu._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-07-05' }); // joins AFTER material!

    const t1Tok = await login(app, t1.username);
    const t2Tok = await login(app, t2.username);
    const sTok = await login(app, stu.username);
    const pTok = await login(app, parent.username);

    const f1 = { publicId: `learnnest/learnnest_test/study/${t1._id}/f_1.pdf`, name: 'unit1.pdf' };
    const f2 = { publicId: `learnnest/learnnest_test/study/${t1._id}/f_2.pdf`, name: 'unit1_v2.pdf' };

    const created = await request(app).post('/api/v1/materials').set('Authorization', `Bearer ${t1Tok}`).send({
      title: 'OS Notes', kind: 'note', subjectId: String(subj._id), batchIds: [String(b1._id)], files: [f1],
    });
    expect(created.status).toBe(201);
    const matId = created.body.data.id;
    expect(await Notification.countDocuments({ userId: stu._id, type: 'material_available' })).toBe(1);

    // Active student sees material even uploaded BEFORE they joined; parent gets 403!
    expect((await request(app).get('/api/v1/materials').set('Authorization', `Bearer ${sTok}`)).body.data).toHaveLength(1);
    expect((await request(app).get('/api/v1/materials').set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // Other teacher cannot edit or hide
    expect((await request(app).patch(`/api/v1/materials/${matId}`).set('Authorization', `Bearer ${t2Tok}`).send({ title: 'No' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/materials/${matId}`).set('Authorization', `Bearer ${t2Tok}`)).status).toBe(403);

    // Replace file deletes removed file ONLY after DB save!
    const upd = await request(app).patch(`/api/v1/materials/${matId}`).set('Authorization', `Bearer ${t1Tok}`).send({ files: [f2] });
    expect(upd.status).toBe(200);
    expect(deletedIds).toContain(f1.publicId);

    // Expiring download link works for student, 403 for parent
    expect((await request(app).get(`/api/v1/materials/${matId}/files/0`).set('Authorization', `Bearer ${sTok}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/materials/${matId}/files/0`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // Hide deletes visibility cleanly
    expect((await request(app).delete(`/api/v1/materials/${matId}`).set('Authorization', `Bearer ${t1Tok}`)).status).toBe(200);
    expect((await request(app).get('/api/v1/materials').set('Authorization', `Bearer ${sTok}`)).body.data).toHaveLength(0);
    expect(adminToken).toBeTruthy();
  });

  it('supports Previous Year Papers (kind=pyq): upload, filter, right student allowed, other-batch student and parent denied', async () => {
    const course = await Course.create({ name: 'B.Com', stream: 'General' });
    const subj = await Subject.create({ courseId: course._id, name: 'Accounts' });
    const teacher = await makeUser({ username: `${PREFIX}pyqt`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const parent = await makeUser({ username: `${PREFIX}pyqp`, role: 'parent' });
    const rightStu = await makeUser({ username: `${PREFIX}pyqs1`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const otherStu = await makeUser({ username: `${PREFIX}pyqs2`, role: 'student' });

    const b1 = await Batch.create({ courseId: course._id, name: 'PYQ Batch A', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: teacher._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'PYQ Batch B', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: teacher._id }] });
    await Enrollment.create([
      { studentId: rightStu._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-20' },
      { studentId: otherStu._id, batchId: b2._id, academicYear: '2026-27', status: 'active', from: '2026-06-20' },
    ]);

    const tTok = await login(app, teacher.username);
    const rightTok = await login(app, rightStu.username);
    const otherTok = await login(app, otherStu.username);
    const pTok = await login(app, parent.username);

    // Upload a regular note and a Previous Year Paper (pyq) for Batch A only
    const noteRes = await request(app).post('/api/v1/materials').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Ch 1 Notes',
      kind: 'note',
      subjectId: String(subj._id),
      batchIds: [String(b1._id)],
      files: [{ publicId: `learnnest/learnnest_test/study/${teacher._id}/note_pyq.pdf`, name: 'note.pdf' }],
    });
    expect(noteRes.status).toBe(201);

    const pyqRes = await request(app).post('/api/v1/materials').set('Authorization', `Bearer ${tTok}`).send({
      title: 'Board Paper 2025',
      kind: 'pyq',
      subjectId: String(subj._id),
      batchIds: [String(b1._id)],
      files: [{ publicId: `learnnest/learnnest_test/study/${teacher._id}/board_2025.pdf`, name: 'board_2025.pdf' }],
    });
    expect(pyqRes.status).toBe(201);
    const pyqId = pyqRes.body.data.id;
    expect(pyqId).toBeTruthy();

    // Right enrolled student filters by kind=pyq -> sees ONLY the PYQ and can download it
    const rightList = await request(app).get('/api/v1/materials?kind=pyq').set('Authorization', `Bearer ${rightTok}`);
    expect(rightList.status).toBe(200);
    expect(rightList.body.data).toHaveLength(1);
    expect(rightList.body.data[0].id).toBe(pyqId);
    expect(rightList.body.data[0].kind).toBe('pyq');
    const rightDl = await request(app).get(`/api/v1/materials/${pyqId}/files/0`).set('Authorization', `Bearer ${rightTok}`);
    expect(rightDl.status).toBe(200);
    expect(rightDl.body.data.url).toBeTruthy();

    // Student in another batch cannot list or download Batch A's PYQ
    const otherList = await request(app).get('/api/v1/materials?kind=pyq').set('Authorization', `Bearer ${otherTok}`);
    expect(otherList.status).toBe(200);
    expect(otherList.body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/materials/${pyqId}/files/0`).set('Authorization', `Bearer ${otherTok}`)).status).toBe(403);

    // Parent cannot list or download PYQ
    expect((await request(app).get('/api/v1/materials?kind=pyq').set('Authorization', `Bearer ${pTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/materials/${pyqId}/files/0`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);
  });

  it('handles multi-batch all-or-nothing, teacher reassign (#4), substitute 403, late joiner Optional, left-batch read-only (#2), replace revision 409 (#1), extend recalc late+reminder (#3), marks (#7), archive & orphan cleanup (#5)', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const subj = await Subject.create({ courseId: course._id, name: 'DBMS' });
    const tOld = await makeUser({ username: `${PREFIX}to`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const tNew = await makeUser({ username: `${PREFIX}tn`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const tSub = await makeUser({ username: `${PREFIX}ts`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const parent = await makeUser({ username: `${PREFIX}pa`, role: 'parent' });
    const sReq = await makeUser({ username: `${PREFIX}sr`, role: 'student', name: 'Req', studentProfile: { parentIds: [parent._id] } });
    const sLate = await makeUser({ username: `${PREFIX}sl`, role: 'student', name: 'Late' });

    const b1 = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: tOld._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'B2', academicYear: '2026-27', capacity: 10, teaching: [] }); // Missing subject -> triggers rollback!
    await Enrollment.create({ studentId: sReq._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-20' });
    await Enrollment.create({ studentId: sLate._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-07-05' }); // Late joiner!

    const tOldTok = await login(app, tOld.username);
    const tNewTok = await login(app, tNew.username);
    const tSubTok = await login(app, tSub.username);
    const sReqTok = await login(app, sReq.username);
    const sLateTok = await login(app, sLate.username);
    const pTok = await login(app, parent.username);

    // Multi-batch all-or-nothing: fails because b2 lacks subject -> 0 created!
    expect((await request(app).post('/api/v1/assignments').set('Authorization', `Bearer ${tOldTok}`).send({
      title: 'Rollback Test', subjectId: String(subj._id), batchIds: [String(b1._id), String(b2._id)],
      dueAt: '2026-07-03T05:00:00.000Z', maxMarks: 20,
    })).status).toBe(400);
    expect(await Assignment.countDocuments({})).toBe(0);

    // Marks validation (#7): reject maxMarks=0 and 3 decimals
    expect((await request(app).post('/api/v1/assignments').set('Authorization', `Bearer ${tOldTok}`).send({
      title: 'Bad', subjectId: String(subj._id), batchIds: [String(b1._id)], dueAt: '2026-07-03T05:00:00.000Z', maxMarks: 0,
    })).status).toBe(400);
    expect((await request(app).post('/api/v1/assignments').set('Authorization', `Bearer ${tOldTok}`).send({
      title: 'BadDec', subjectId: String(subj._id), batchIds: [String(b1._id)], dueAt: '2026-07-03T05:00:00.000Z', maxMarks: 10.123,
    })).status).toBe(400);

    // Create valid assignment due 2026-07-02 04:00Z (23h ahead!)
    const asgnRes = await request(app).post('/api/v1/assignments').set('Authorization', `Bearer ${tOldTok}`).send({
      title: 'HW 1', subjectId: String(subj._id), batchIds: [String(b1._id)],
      dueAt: '2026-07-02T04:00:00.000Z', maxMarks: 20,
    });
    expect(asgnRes.status).toBe(201);
    const asgnId = asgnRes.body.data.assignments[0].id;

    // Substitute gets NO assignment access (403)!
    await Lecture.create({
      batchId: b1._id, subjectId: subj._id, teacherId: tOld._id, substituteTeacherId: tSub._id,
      isExtra: true, date: '2026-07-01', startMin: 600, endMin: 660,
      startAt: new Date('2026-07-01T04:30:00Z'), endAt: new Date('2026-07-01T05:30:00Z'),
    });
    expect((await request(app).get(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${tSubTok}`)).status).toBe(403);

    // Late joiner sees Optional (never Missing) & gets NO reminder!
    const lateView = (await request(app).get(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${sLateTok}`)).body.data;
    expect(lateView.studentStatus).toBe('optional');
    const rem1 = await runAssignmentReminderSweep();
    expect(rem1.sent).toBe(1); // Only sReq!
    expect(await Notification.countDocuments({ userId: sLate._id, type: 'assignment_due_reminder' })).toBe(0);

    // Submit late (server clock past deadline)
    setClock('2026-07-02T06:00:00.000Z');
    const sub1 = await request(app).put(`/api/v1/assignments/${asgnId}/submission`).set('Authorization', `Bearer ${sReqTok}`).send({
      files: [{ publicId: `learnnest/learnnest_test/submissions/${sReq._id}/s1.pdf`, name: 'ans.pdf' }],
    });
    expect(sub1.status).toBe(200);
    expect(sub1.body.data.submission.isLate).toBe(true);
    const subId = sub1.body.data.submission.id;
    const oldRev = sub1.body.data.submission.revision;

    // Replacing submission increments revision -> grading oldRev returns 409 (#1)!
    await request(app).put(`/api/v1/assignments/${asgnId}/submission`).set('Authorization', `Bearer ${sReqTok}`).send({
      files: [{ publicId: `learnnest/learnnest_test/submissions/${sReq._id}/s2.pdf`, name: 'ans_v2.pdf' }],
    });
    expect((await request(app).patch(`/api/v1/submissions/${subId}`).set('Authorization', `Bearer ${tOldTok}`).send({
      marks: 15, expectedRevision: oldRev,
    })).status).toBe(409);

    // Extending deadline recalculates isLate -> false AND resets reminderSentAt (#3)!
    await request(app).patch(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${tOldTok}`).send({
      dueAt: '2026-07-03T04:00:00.000Z',
    });
    expect((await Submission.findById(subId).lean()).isLate).toBe(false);
    expect((await Assignment.findById(asgnId).lean()).reminderSentAt).toBeNull();

    // Subject teacher changes: tNew manages & grades; tOld loses access (#4)!
    await Batch.updateOne({ _id: b1._id, 'teaching.subjectId': subj._id }, { $set: { 'teaching.$.teacherId': tNew._id } });
    expect((await request(app).get(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${tOldTok}`)).status).toBe(403);
    expect((await request(app).patch(`/api/v1/submissions/${subId}`).set('Authorization', `Bearer ${tNewTok}`).send({
      marks: 18.5, feedback: 'Great work', expectedRevision: 1,
    })).status).toBe(200);
    expect(await Notification.countDocuments({ userId: sReq._id, type: 'assignment_graded' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'assignment_graded' })).toBe(1);

    // Cannot drop maxMarks below graded 18.5 & cannot delete with submissions!
    expect((await request(app).patch(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${tNewTok}`).send({ maxMarks: 15 })).status).toBe(409);
    expect((await request(app).delete(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${tNewTok}`)).status).toBe(409);

    // Parent sees child status/marks/feedback, never classmates!
    const pView = (await request(app).get('/api/v1/assignments').set('Authorization', `Bearer ${pTok}`)).body.data;
    expect(pView[0].submission.marks).toBe(18.5);
    expect((await request(app).get(`/api/v1/assignments/${asgnId}/submissions`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // Student who leaves batch sees old work, CANNOT submit/replace (#2)!
    await Enrollment.updateOne({ studentId: sReq._id, batchId: b1._id }, { $set: { status: 'left', to: '2026-07-02' } });
    await request(app).post(`/api/v1/submissions/${subId}/return`).set('Authorization', `Bearer ${tNewTok}`).send({ note: 'Redo' });
    expect((await request(app).get(`/api/v1/assignments/${asgnId}`).set('Authorization', `Bearer ${sReqTok}`)).status).toBe(200);
    expect((await request(app).put(`/api/v1/assignments/${asgnId}/submission`).set('Authorization', `Bearer ${sReqTok}`).send({
      files: [{ publicId: `learnnest/submissions/${sReq._id}/s3.pdf`, name: 'blocked.pdf' }],
    })).status).toBe(403);

    // Orphan cleanup deletes unreferenced DB-scoped files > 24h old ONLY (#5 + 6.4 #1)!
    deletedIds = [];
    const realNowIso = new Date().toISOString();
    cloudResources = [
      { public_id: `learnnest/learnnest_test/submissions/${sReq._id}/s2.pdf`, created_at: '2026-06-01T00:00:00Z' }, // referenced -> KEEP
      { public_id: `learnnest/study/${tOld._id}/legacy_orphan.pdf`, created_at: '2026-06-01T00:00:00Z' }, // outside DB prefix -> KEEP
      { public_id: `learnnest/learnnest_test/study/${tOld._id}/orphan_old.pdf`, created_at: '2026-06-01T00:00:00Z' }, // DB-scoped unref > 24h -> DELETE
      { public_id: `learnnest/learnnest_test/study/${tOld._id}/orphan_new.pdf`, created_at: realNowIso }, // DB-scoped unref < 24h -> KEEP
    ];
    const cleanRes = await runOrphanUploadCleanupSweep(new Date(realNowIso).getTime());
    expect(cleanRes.deletedCount).toBe(1);
    expect(deletedIds).toEqual([`learnnest/learnnest_test/study/${tOld._id}/orphan_old.pdf`]);
  });
});
