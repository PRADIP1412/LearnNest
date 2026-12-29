import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v2 as cloudinary } from 'cloudinary';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Lecture } from '../src/models/Lecture.js';
import { FeePlan } from '../src/models/FeePlan.js';
import { Invoice } from '../src/models/Invoice.js';
import { Payment } from '../src/models/Payment.js';
import { Doubt } from '../src/models/Doubt.js';
import { Material } from '../src/models/Material.js';
import { Assignment } from '../src/models/Assignment.js';
import { Submission } from '../src/models/Submission.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Ticket } from '../src/models/Ticket.js';
import {
  deleteCloudinaryAsset,
  getDbFolderPrefix,
  isAssetInCurrentDbFolder,
} from '../src/utils/cloudinary.js';
import {
  deleteStudyFile,
  setStudyFileAdapterOverride,
} from '../src/services/studyFiles.service.js';
import { toISTDateString } from '../src/utils/date.js';

const CLIENT_ORIGIN = 'http://localhost:5173';
const PREFIX = `sec81_${Date.now()}`;

function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 },
    getEnv().JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Section 8.1 — Security Audit & Cross-DB Cloudinary Safety Guard', () => {
  let app;
  let admin;
  let teacherA;
  let teacherB;
  let studentA;
  let studentB;
  let parentA;
  let parentB;
  let tAdmin;
  let tTeacherA;
  let tTeacherB;
  let tStudentA;
  let tStudentB;
  let tParentA;
  let tParentB;

  let course;
  let subject;
  let batch;
  let invA;
  let invB;
  let payA;
  let payB;
  let lec;
  let doubtA;
  let doubtB;
  let subA;
  let matA;
  let testDoc;
  let attemptA;
  let createdIds = {};

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI_TEST);
    }
    app = createApp({
      clientUrl: CLIENT_ORIGIN,
      enableRateLimit: false,
      enableAuthRateLimit: false,
      enablePublicRateLimit: false,
    });

    const pw = await bcrypt.hash('AuditPass!123', 6);
    const today = toISTDateString(new Date());

    [admin, teacherA, teacherB, parentA, parentB] = await User.create([
      { username: `${PREFIX}_admin`, name: 'Sec Admin', role: 'admin', email: `${PREFIX}_a@example.com`, passwordHash: pw, status: 'active' },
      { username: `${PREFIX}_ta`, name: 'Sec Teacher A', role: 'teacher', email: `${PREFIX}_ta@example.com`, passwordHash: pw, status: 'active' },
      { username: `${PREFIX}_tb`, name: 'Sec Teacher B', role: 'teacher', email: `${PREFIX}_tb@example.com`, passwordHash: pw, status: 'active' },
      { username: `${PREFIX}_pa`, name: 'Sec Parent A', role: 'parent', email: `${PREFIX}_pa@example.com`, passwordHash: pw, status: 'active' },
      { username: `${PREFIX}_pb`, name: 'Sec Parent B', role: 'parent', email: `${PREFIX}_pb@example.com`, passwordHash: pw, status: 'active' },
    ]);

    [studentA, studentB] = await User.create([
      {
        username: `${PREFIX}_sa`,
        name: 'Sec Student A',
        role: 'student',
        email: `${PREFIX}_sa@example.com`,
        phone: '9111100001',
        passwordHash: pw,
        status: 'active',
        studentProfile: {
          admissionNo: `LN2099-${PREFIX.slice(-4)}1`,
          dob: '2010-01-01',
          parentIds: [parentA._id],
          documents: [
            {
              label: 'Marksheet',
              file: {
                url: 'authenticated://raw/learnnest/learnnest_test/documents/fake/doc.pdf',
                publicId: 'learnnest/learnnest_test/documents/fake/doc.pdf',
                type: 'application/pdf',
                name: 'doc.pdf',
                size: 1024,
              },
            },
          ],
        },
      },
      {
        username: `${PREFIX}_sb`,
        name: 'Sec Student B',
        role: 'student',
        email: `${PREFIX}_sb@example.com`,
        phone: '9111100002',
        passwordHash: pw,
        status: 'active',
        studentProfile: {
          admissionNo: `LN2099-${PREFIX.slice(-4)}2`,
          dob: '2010-02-02',
          parentIds: [parentB._id],
        },
      },
    ]);

    course = await Course.create({ name: `${PREFIX} Course`, stream: '', medium: 'English', status: 'active' });
    const topicId = new mongoose.Types.ObjectId();
    subject = await Subject.create({
      courseId: course._id,
      name: `${PREFIX} Subject`,
      status: 'active',
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'Unit 1', order: 0, status: 'active', topics: [{ _id: topicId, name: 'Topic 1', order: 0, estimatedClasses: 1, status: 'active' }] }],
    });
    await User.updateMany({ _id: { $in: [teacherA._id, teacherB._id] } }, { $set: { 'teacherProfile.subjectIds': [subject._id] } });

    batch = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} Batch`,
      academicYear: '2026-27',
      capacity: 10,
      activeCount: 2,
      status: 'active',
      startDate: today,
      generatedThrough: today,
      teaching: [{ subjectId: subject._id, teacherId: teacherA._id }],
    });

    const [enrA, enrB] = await Enrollment.create([
      { studentId: studentA._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: today, subjectIds: [] },
      { studentId: studentB._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: today, subjectIds: [] },
    ]);

    const plan = await FeePlan.create({
      batchId: batch._id,
      name: `${PREFIX} Plan`,
      total: 100000,
      instalments: [{ no: 1, label: 'Term 1', amount: 100000, dueDate: today }],
      status: 'active',
    });

    [invA, invB] = await Invoice.create([
      { studentId: studentA._id, enrollmentId: enrA._id, planId: plan._id, instalmentNo: 1, label: 'Term 1', amount: 100000, paidAmount: 50000, dueDate: today, status: 'partial' },
      { studentId: studentB._id, enrollmentId: enrB._id, planId: plan._id, instalmentNo: 1, label: 'Term 1', amount: 100000, paidAmount: 50000, dueDate: today, status: 'partial' },
    ]);

    [payA, payB] = await Payment.create([
      { studentId: studentA._id, allocations: [{ invoiceId: invA._id, amount: 50000, fine: 0 }], kind: 'payment', amount: 50000, method: 'cash', status: 'success', paidAt: new Date(), paidDate: today, receiptNo: `${PREFIX}-R1`, recordedBy: admin._id },
      { studentId: studentB._id, allocations: [{ invoiceId: invB._id, amount: 50000, fine: 0 }], kind: 'payment', amount: 50000, method: 'cash', status: 'success', paidAt: new Date(), paidDate: today, receiptNo: `${PREFIX}-R2`, recordedBy: admin._id },
    ]);

    lec = await Lecture.create({
      batchId: batch._id,
      subjectId: subject._id,
      teacherId: teacherA._id,
      date: today,
      startMin: 540,
      endMin: 600,
      startAt: new Date(Date.now() - 3600_000),
      endAt: new Date(Date.now() - 600_000),
      status: 'scheduled',
      recordingParts: [{ title: 'Part 1', youtubeId: 'dQw4w9WgXcQ', order: 0, addedBy: teacherA._id }],
    });

    [doubtA, doubtB] = await Doubt.create([
      { studentId: studentA._id, batchId: batch._id, subjectId: subject._id, topicId, title: 'Doubt A', text: 'Private A', assignedTo: teacherA._id, status: 'assigned' },
      { studentId: studentB._id, batchId: batch._id, subjectId: subject._id, topicId, title: 'Doubt B', text: 'Private B', assignedTo: teacherA._id, status: 'assigned' },
    ]);

    matA = await Material.create({
      batchIds: [batch._id],
      subjectId: subject._id,
      kind: 'note',
      title: `${PREFIX} Note`,
      createdDate: today,
      uploadedBy: teacherA._id,
      files: [{ url: 'authenticated://raw/learnnest/learnnest_test/study/x/a.pdf', publicId: 'learnnest/learnnest_test/study/x/a.pdf', type: 'application/pdf', name: 'a.pdf', size: 100 }],
    });

    const asn = await Assignment.create({
      batchId: batch._id,
      subjectId: subject._id,
      teacherId: teacherA._id,
      title: `${PREFIX} HW`,
      dueAt: new Date(Date.now() + 86_400_000),
      maxMarks: 10,
      createdBy: teacherA._id,
      createdDate: today,
    });
    subA = await Submission.create({
      assignmentId: asn._id,
      batchId: batch._id,
      studentId: studentA._id,
      files: [{ url: 'authenticated://raw/learnnest/learnnest_test/submissions/x/s.pdf', publicId: 'learnnest/learnnest_test/submissions/x/s.pdf', type: 'application/pdf', name: 's.pdf', size: 100 }],
      submittedAt: new Date(),
    });

    const o1 = new mongoose.Types.ObjectId();
    const o2 = new mongoose.Types.ObjectId();
    const q = await Question.create({
      subjectId: subject._id,
      topicId,
      type: 'single',
      difficulty: 'easy',
      text: `${PREFIX} Q1`,
      normalizedText: `${PREFIX} q1`,
      options: [{ _id: o1, text: 'A' }, { _id: o2, text: 'B' }],
      correct: [o1],
      explanation: 'Secret answer explanation',
      marks: 2,
      negativeMarks: 0,
      source: 'manual',
      approved: true,
      createdBy: teacherA._id,
    });

    testDoc = await Test.create({
      title: `${PREFIX} Open Test`,
      kind: 'test',
      batchIds: [batch._id],
      subjectId: subject._id,
      published: true,
      durationMin: 15,
      maxMarks: 2,
      opensAt: new Date(Date.now() - 3600_000),
      closesAt: new Date(Date.now() + 86_400_000),
      items: [{ questionId: q._id, marks: 2 }],
      createdBy: teacherA._id,
    });

    attemptA = await Attempt.create({
      testId: testDoc._id,
      studentId: studentA._id,
      batchId: batch._id,
      status: 'in_progress',
      startedAt: new Date(),
      deadlineAt: new Date(Date.now() + 900_000),
      questionOrder: [q._id],
    });

    tAdmin = signToken(admin);
    tTeacherA = signToken(teacherA);
    tTeacherB = signToken(teacherB);
    tStudentA = signToken(studentA);
    tStudentB = signToken(studentB);
    tParentA = signToken(parentA);
    tParentB = signToken(parentB);

    createdIds = {
      users: [admin, teacherA, teacherB, parentA, parentB, studentA, studentB].map((u) => u._id),
      course: course._id,
      subject: subject._id,
      batch: batch._id,
      enrollments: [enrA._id, enrB._id],
      plan: plan._id,
      invoices: [invA._id, invB._id],
      payments: [payA._id, payB._id],
      lecture: lec._id,
      doubts: [doubtA._id, doubtB._id],
      material: matA._id,
      assignment: asn._id,
      submission: subA._id,
      question: q._id,
      test: testDoc._id,
      attempt: attemptA._id,
    };
  });

  afterAll(async () => {
    setStudyFileAdapterOverride(null);
    if (createdIds.attempt) await Attempt.deleteMany({ _id: createdIds.attempt });
    if (createdIds.test) await Test.deleteMany({ _id: createdIds.test });
    if (createdIds.question) await Question.deleteMany({ _id: createdIds.question });
    if (createdIds.submission) await Submission.deleteMany({ _id: createdIds.submission });
    if (createdIds.assignment) await Assignment.deleteMany({ _id: createdIds.assignment });
    if (createdIds.material) await Material.deleteMany({ _id: createdIds.material });
    if (createdIds.doubts) await Doubt.deleteMany({ _id: { $in: createdIds.doubts } });
    if (createdIds.lecture) await Lecture.deleteMany({ _id: createdIds.lecture });
    if (createdIds.payments) await Payment.deleteMany({ _id: { $in: createdIds.payments } });
    if (createdIds.invoices) await Invoice.deleteMany({ _id: { $in: createdIds.invoices } });
    if (createdIds.plan) await FeePlan.deleteMany({ _id: createdIds.plan });
    if (createdIds.enrollments) await Enrollment.deleteMany({ _id: { $in: createdIds.enrollments } });
    if (createdIds.batch) await Batch.deleteMany({ _id: createdIds.batch });
    if (createdIds.subject) await Subject.deleteMany({ _id: createdIds.subject });
    if (createdIds.course) await Course.deleteMany({ _id: createdIds.course });
    if (createdIds.users) await User.deleteMany({ _id: { $in: createdIds.users } });
    await Ticket.deleteMany({ email: { $in: ['l@example.com', 'l2@example.com', 'bot@example.com'] } });
  });

  it('Safety Fix #1: central Cloudinary delete strictly refuses assets outside current DB folder', async () => {
    const currentPrefix = getDbFolderPrefix();
    expect(currentPrefix).toBe('learnnest/learnnest_test');

    expect(isAssetInCurrentDbFolder('learnnest/learnnest_test/study/1/file.pdf')).toBe(true);
    expect(isAssetInCurrentDbFolder('learnnest/learnnest/syllabus-units/1/file.pdf')).toBe(false);
    expect(isAssetInCurrentDbFolder('learnnest/learnnest_demo/books/1/file.pdf')).toBe(false);
    expect(isAssetInCurrentDbFolder('learnnest/avatars/1/a.png')).toBe(false);
    expect(isAssetInCurrentDbFolder('learnnest/learnnest_test/../learnnest/file.pdf')).toBe(false);

    const destroySpy = vi.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });
    const refusedMain = await deleteCloudinaryAsset('learnnest/learnnest/syllabus-units/abc/unit1.pdf', {
      resourceType: 'raw',
      type: 'authenticated',
    });
    expect(refusedMain).toEqual({ deleted: false, refused: true, reason: 'outside_db_folder' });

    const refusedLegacy = await deleteCloudinaryAsset('learnnest/documents/abc/doc.pdf', {
      resourceType: 'raw',
      type: 'authenticated',
    });
    expect(refusedLegacy).toEqual({ deleted: false, refused: true, reason: 'outside_db_folder' });
    expect(destroySpy).not.toHaveBeenCalled();
    destroySpy.mockRestore();

    const adapterDelete = vi.fn().mockResolvedValue({ deleted: true });
    setStudyFileAdapterOverride({ deleteFile: adapterDelete });
    const refusedStudy = await deleteStudyFile({
      publicId: 'learnnest/learnnest/books/abc/book.pdf',
      url: 'authenticated://raw/learnnest/learnnest/books/abc/book.pdf',
      type: 'application/pdf',
    });
    expect(refusedStudy).toEqual({ deleted: false, refused: true, reason: 'outside_db_folder' });
    expect(adapterDelete).not.toHaveBeenCalled();
    setStudyFileAdapterOverride(null);
  });

  it('rejects unauthenticated requests with 401 across all protected route groups', async () => {
    const protectedChecks = [
      ['get', '/api/v1/me'],
      ['get', '/api/v1/users'],
      ['get', '/api/v1/activity-logs'],
      ['get', '/api/v1/courses'],
      ['get', '/api/v1/subjects'],
      ['get', '/api/v1/batches'],
      ['get', '/api/v1/enrollments'],
      ['get', '/api/v1/events'],
      ['get', '/api/v1/lectures'],
      ['get', '/api/v1/materials'],
      ['get', '/api/v1/assignments'],
      ['get', '/api/v1/questions'],
      ['get', '/api/v1/tests'],
      ['get', '/api/v1/performance/report-card'],
      ['get', '/api/v1/doubts'],
      ['get', '/api/v1/conversations'],
      ['get', '/api/v1/announcements'],
      ['get', '/api/v1/notifications'],
      ['get', '/api/v1/tickets'],
      ['get', '/api/v1/leaves'],
      ['get', '/api/v1/fee-plans'],
      ['get', '/api/v1/invoices'],
      ['get', '/api/v1/payments'],
      ['get', '/api/v1/fees/defaulters'],
      ['get', '/api/v1/reports/fees'],
      ['get', '/api/v1/reports/students'],
      ['get', '/api/v1/reports/attendance'],
      ['get', '/api/v1/reports/performance'],
      ['get', '/api/v1/attendance'],
      ['get', '/api/v1/dashboard'],
      ['get', '/api/v1/search?q=Sec'],
      ['get', '/api/v1/settings'],
      ['get', '/api/v1/revision'],
      ['post', '/api/v1/tickets'],
    ];
    for (const [method, url] of protectedChecks) {
      const res = await request(app)[method](url).send(method === 'post' ? { kind: 'complaint', message: 'hello world' } : undefined);
      expect(res.status, `${method.toUpperCase()} ${url} should return 401`).toBe(401);
    }

    // Intentional public endpoints still work without auth
    expect((await request(app).get('/api/v1/health')).status).toBe(200);
    expect((await request(app).get('/api/v1/public')).status).toBe(200);
    expect((await request(app).get('/api/v1/public/courses')).status).toBe(200);
  });

  it('enforces role guards and prevents students from paying own fees, changing marks/attendance, or reaching admin data', async () => {
    const authHdr = (t) => ({ Authorization: `Bearer ${t}` });

    // Student cannot reach admin data via search, reports, users, activity-logs, settings
    for (const url of [
      '/api/v1/search?q=Sec',
      '/api/v1/reports/fees',
      '/api/v1/reports/students',
      '/api/v1/reports/attendance',
      '/api/v1/reports/performance',
      '/api/v1/users',
      '/api/v1/activity-logs',
    ]) {
      const res = await request(app).get(url).set(authHdr(tStudentA));
      expect(res.status, `student GET ${url}`).toBe(403);
    }
    expect((await request(app).patch('/api/v1/settings').set(authHdr(tStudentA)).send({ instituteName: 'Hacked' })).status).toBe(403);

    // Student dashboard returns student view only, never admin collections
    const stuDash = await request(app).get('/api/v1/dashboard').set(authHdr(tStudentA));
    expect(stuDash.status).toBe(200);
    expect(stuDash.body.data.role).toBe('student');
    expect(stuDash.body.data.stats?.totalStudents).toBeUndefined();
    expect(stuDash.body.data.collections).toBeUndefined();

    // Student cannot mark own fee paid, waive fine, or fake Razorpay verification
    expect((await request(app).post('/api/v1/payments/offline').set(authHdr(tStudentA)).send({
      studentId: String(studentA._id),
      amount: 50000,
      method: 'cash',
      paidDate: toISTDateString(new Date()),
      idempotencyKey: `${PREFIX}_fake_pay`,
    })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/invoices/${invA._id}`).set(authHdr(tStudentA)).send({ waiveFine: 100, fineWaiveReason: 'self' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/payments/${payA._id}/reverse`).set(authHdr(tStudentA)).send({ reason: 'self' })).status).toBe(403);
    expect((await request(app).post('/api/v1/payments/verify').set(authHdr(tStudentA)).send({
      razorpay_order_id: 'order_fake123',
      razorpay_payment_id: 'pay_fake123',
      razorpay_signature: 'bad_signature_value',
    })).status).toBeGreaterThanOrEqual(400);

    // Student cannot change attendance or marks (submissions / offline / tests)
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set(authHdr(tStudentA)).send({
      records: [{ studentId: String(studentA._id), status: 'present' }],
    })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/submissions/${subA._id}`).set(authHdr(tStudentA)).send({ marks: 10, feedback: 'A+', expectedRevision: 0 })).status).toBe(403);
    expect((await request(app).put(`/api/v1/tests/${testDoc._id}/results`).set(authHdr(tStudentA)).send({ entries: [] })).status).toBe(403);

    // Teacher gets 403 on ALL fee endpoints
    for (const [m, url] of [
      ['get', '/api/v1/fee-plans'],
      ['get', '/api/v1/invoices'],
      ['get', '/api/v1/payments'],
      ['get', '/api/v1/fees/defaulters'],
      ['get', '/api/v1/reports/fees'],
    ]) {
      const res = await request(app)[m](url).set(authHdr(tTeacherA));
      expect(res.status, `teacher ${m} ${url}`).toBe(403);
    }

    // Parent cannot watch recordings, read study materials, or start attempts
    expect((await request(app).get(`/api/v1/lectures/${lec._id}/recording-links`).set(authHdr(tParentA))).status).toBe(403);
    expect((await request(app).get('/api/v1/materials').set(authHdr(tParentA))).status).toBe(403);
    expect((await request(app).post(`/api/v1/tests/${testDoc._id}/attempts`).set(authHdr(tParentA))).status).toBe(403);
  });

  it('prevents cross-user IDOR across students, parents, and unrelated teachers', async () => {
    const authHdr = (t) => ({ Authorization: `Bearer ${t}` });

    // Student A cannot access Student B's history, receipt, doubt, profile, or attempt
    expect((await request(app).get(`/api/v1/users/${studentB._id}/history`).set(authHdr(tStudentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/payments/${payB._id}/receipt`).set(authHdr(tStudentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/doubts/${doubtB._id}`).set(authHdr(tStudentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/users/${studentA._id}`).set(authHdr(tStudentB))).status).toBe(403);
    expect((await request(app).get(`/api/v1/attempts/${attemptA._id}`).set(authHdr(tStudentB))).status).toBe(403);

    // Parent A cannot read Parent B's child via childId override
    expect((await request(app).get(`/api/v1/dashboard?childId=${studentB._id}`).set(authHdr(tParentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/users/${studentB._id}/history`).set(authHdr(tParentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/attendance?studentId=${studentB._id}`).set(authHdr(tParentA))).status).toBe(403);
    expect((await request(app).get(`/api/v1/payments/${payB._id}/receipt`).set(authHdr(tParentA))).status).toBe(403);

    // Unrelated Teacher B cannot access Teacher A's student history or doubt
    expect((await request(app).get(`/api/v1/users/${studentA._id}/history`).set(authHdr(tTeacherB))).status).toBe(403);
    expect((await request(app).get(`/api/v1/doubts/${doubtA._id}`).set(authHdr(tTeacherB))).status).toBe(403);

    // Teacher search never leaks dob, address, phone, email, or fees
    const tSearch = await request(app).get('/api/v1/search?q=Sec%20Student').set(authHdr(tTeacherA));
    expect(tSearch.status).toBe(200);
    const sItem = tSearch.body.data.students.find((s) => s.id === String(studentA._id));
    expect(sItem).toBeDefined();
    expect(sItem.phone).toBeUndefined();
    expect(sItem.email).toBeUndefined();
    expect(sItem.dob).toBeUndefined();
    expect(sItem.address).toBeUndefined();

    // Admin CAN view own resources
    expect((await request(app).get(`/api/v1/users/${studentA._id}/history`).set(authHdr(tAdmin))).status).toBe(200);
  });

  it('verifies security headers, CORS restriction, safe error masking, and rate limiting', async () => {
    // Helmet + no x-powered-by
    const health = await request(app).get('/api/v1/health').set('Origin', CLIENT_ORIGIN);
    expect(health.status).toBe(200);
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['access-control-allow-origin']).toBe(CLIENT_ORIGIN);

    // Disallowed CORS origin rejected cleanly
    const badCors = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example.com');
    expect(badCors.status).toBe(403);
    expect(badCors.body.error.code).toBe('CORS_FORBIDDEN');
    expect(JSON.stringify(badCors.body)).not.toMatch(/at\s+\w+\s+\(/);

    // Malformed JSON and 404 never leak stack traces
    const badJson = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{broken');
    expect(badJson.status).toBe(400);
    expect(JSON.stringify(badJson.body)).not.toMatch(/stack|node_modules/i);

    const notFound = await request(app).get('/api/v1/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(JSON.stringify(notFound.body)).not.toMatch(/stack|node_modules/i);

    // Rate limiting app instance: login keyed by IP+username, forgot-password, public ticket + honeypot
    const rlApp = createApp({
      clientUrl: CLIENT_ORIGIN,
      enableRateLimit: false,
      enableAuthRateLimit: true,
      enablePublicRateLimit: true,
      loginRateLimitOptions: { windowMs: 60_000, max: 2 },
      forgotPasswordRateLimitOptions: { windowMs: 60_000, max: 2 },
      publicRateLimitOptions: { windowMs: 60_000, max: 2 },
    });

    await request(rlApp).post('/api/v1/auth/login').send({ username: 'user_one', password: 'wrongpassword' });
    await request(rlApp).post('/api/v1/auth/login').send({ username: 'user_one', password: 'wrongpassword' });
    const rlLogin = await request(rlApp).post('/api/v1/auth/login').send({ username: 'user_one', password: 'wrongpassword' });
    expect(rlLogin.status).toBe(429);
    // Different username on same IP is NOT locked out!
    const otherUser = await request(rlApp).post('/api/v1/auth/login').send({ username: 'user_two', password: 'wrongpassword' });
    expect(otherUser.status).toBe(401);

    await request(rlApp).post('/api/v1/auth/forgot-password').send({ identifier: 'nobody@example.com' });
    await request(rlApp).post('/api/v1/auth/forgot-password').send({ identifier: 'nobody@example.com' });
    expect((await request(rlApp).post('/api/v1/auth/forgot-password').send({ identifier: 'nobody@example.com' })).status).toBe(429);

    // Honeypot silently succeeds without creating real ticket; 3rd submission hits 429
    const hp = await request(rlApp).post('/api/v1/tickets').send({
      kind: 'inquiry',
      name: 'Bot',
      email: 'bot@example.com',
      message: 'Spam message here',
      website: 'http://spam.example.com',
    });
    expect(hp.status).toBe(201);
    await request(rlApp).post('/api/v1/tickets').send({ kind: 'inquiry', name: 'Legit', email: 'l@example.com', message: 'Valid inquiry message' });
    expect((await request(rlApp).post('/api/v1/tickets').send({ kind: 'inquiry', name: 'Legit 2', email: 'l2@example.com', message: 'Another inquiry message' })).status).toBe(429);
  });
});
