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
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { FeePlan } from '../src/models/FeePlan.js';
import { Invoice } from '../src/models/Invoice.js';
import { Payment } from '../src/models/Payment.js';
import { Salary } from '../src/models/Salary.js';
import { Lecture } from '../src/models/Lecture.js';
import { TeacherLeave } from '../src/models/TeacherLeave.js';
import { Doubt } from '../src/models/Doubt.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Announcement } from '../src/models/Announcement.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Counter } from '../src/models/Counter.js';
import { Ticket } from '../src/models/Ticket.js';
import express from 'express';
import { createApp } from '../src/app.js';
import { auth } from '../src/middlewares/auth.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { isAccountantRouteAllowed } from '../src/config/accountantAllowlist.js';
import { getAllowedFeeStudentIds, assertStudentFeeAccess } from '../src/services/fee.service.js';
import { resetClock, setClock } from '../src/utils/clock.js';

const PREFIX = 't96_';
const DUMMY_OID = '507f1f77bcf86cd799439011';

async function makeUser({ username, role, name, email, phone, status = 'active', studentProfile, teacherProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    email,
    phone,
    status,
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
    teacherProfile,
  });
}

async function login(app, username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  expect(res.status).toBe(200);
  return res.body.data.token;
}

/**
 * Introspects EVERY route actually mounted on the Express app (Express 4 or 5).
 */
function collectExpressRoutes(app) {
  const router = app.router || app._router;
  if (!router?.stack) return [];
  const routes = [];

  function mountPathToPrefix(layer) {
    if (typeof layer.rawPath === 'string' && layer.rawPath) return layer.rawPath;
    if (typeof layer.path === 'string' && layer.path) return layer.path;
    return '';
  }

  function walk(stack, prefix) {
    for (const layer of stack) {
      if (layer.route && layer.route.path) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const p of paths) {
          const rawFull = `${prefix}${p === '/' ? '' : p}` || '/';
          const full = rawFull.replace(/:[^/]+/g, DUMMY_OID).replace(/\/+/g, '/');
          for (const [m, enabled] of Object.entries(layer.route.methods || {})) {
            if (enabled && m !== 'options') routes.push({ method: m.toUpperCase(), path: full });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const nextPrefix = `${prefix}${mountPathToPrefix(layer)}`.replace(/\/+/g, '/');
        walk(layer.handle.stack, nextPrefix);
      }
    }
  }

  walk(router.stack, '');
  // Dedupe
  const seen = new Set();
  return routes.filter((r) => {
    const k = `${r.method} ${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

describe('Section 9.6 — Accountant role (FE9), Teacher Salary Records & Performance (FE4)', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
    enablePublicRateLimit: false,
  });
  // Synthetic future route mounted on a minimal app using the real `auth` middleware
  // — MUST be denied automatically by the central accountant allowlist!
  const futureApp = express();
  futureApp.use(express.json());
  futureApp.get('/api/v1/future-unlisted-route', auth, (_req, res) => {
    res.status(200).json({ success: true, data: { secret: 'should-never-reach-accountant' } });
  });
  futureApp.use(errorHandler);

  async function cleanup() {
    await Promise.all([
      Salary.deleteMany({}),
      Attempt.deleteMany({}),
      Test.deleteMany({}),
      Question.deleteMany({}),
      Doubt.deleteMany({}),
      TeacherLeave.deleteMany({}),
      Lecture.deleteMany({}),
      Payment.deleteMany({}),
      Invoice.deleteMany({}),
      FeePlan.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      Announcement.deleteMany({}),
      Notification.deleteMany({}),
      Ticket.deleteMany({}),
      ActivityLog.deleteMany({}),
      Counter.deleteMany({ key: { $regex: /^salary_slip:/ } }),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
    await Salary.createIndexes();
  });

  beforeEach(async () => {
    setClock(new Date('2026-12-20T06:00:00.000Z')); // 11:30 IST on 2026-12-20
    await cleanup();
  });

  afterEach(() => {
    resetClock();
  });

  afterAll(async () => {
    await cleanup();
    await disconnectDB();
  });

  it('Addition #1, #2, #3: central allowlist denies EVERY non-allowlisted mounted Express route + future route; public POST /tickets stays open; no role fallthrough', async () => {
    const accountant = await makeUser({ username: `${PREFIX}acc`, role: 'accountant', name: 'Acc 96' });
    const accTok = await login(app, accountant.username);

    // Collect EVERY route actually mounted on Express!
    const allRoutes = collectExpressRoutes(app);
    expect(allRoutes.length).toBeGreaterThan(80);

    const PUBLIC_EXEMPT = new Set([
      'GET /api/v1/health',
      'GET /api/v1/public',
      'GET /api/v1/public/courses',
      'POST /api/v1/auth/login',
      'POST /api/v1/auth/forgot-password',
      'POST /api/v1/auth/reset-password',
      'POST /api/v1/payments/webhook',
      'POST /api/v1/tickets',
    ]);

    const nonAllowlisted = allRoutes.filter(
      (r) => !PUBLIC_EXEMPT.has(`${r.method} ${r.path}`) && !isAccountantRouteAllowed(r.method, r.path)
    );
    expect(nonAllowlisted.length).toBeGreaterThan(50);

    // Verify synthetic future route is denied automatically with 403!
    const futureRes = await request(futureApp)
      .get('/api/v1/future-unlisted-route')
      .set('Authorization', `Bearer ${accTok}`);
    expect(futureRes.status).toBe(403);

    const methodMap = {
      GET: 'get',
      POST: 'post',
      PUT: 'put',
      PATCH: 'patch',
      DELETE: 'delete',
    };

    const failures = [];
    for (const r of nonAllowlisted) {
      const fn = methodMap[r.method];
      if (!fn) continue;
      const res = await request(app)[fn](r.path).set('Authorization', `Bearer ${accTok}`).send({});
      if (res.status !== 403) {
        failures.push(`${r.method} ${r.path} -> ${res.status}`);
      }
    }
    expect(failures).toEqual([]);

    // Addition #2: Public POST /tickets (inquiry & admission) works with NO auth!
    const course = await Course.create({
      name: `${PREFIX}PubCourse`,
      stream: 'General',
      medium: 'English',
      academicYear: '2026-27',
      status: 'active',
    });
    const inqRes = await request(app).post('/api/v1/tickets').send({
      kind: 'inquiry',
      name: 'Public Visitor',
      email: 'visitor@example.com',
      phone: '9876543210',
      subject: 'Timing query',
      message: 'Please share morning batch timings.',
    });
    expect(inqRes.status).toBe(201);

    const admRes = await request(app).post('/api/v1/tickets').send({
      kind: 'admission',
      admissionData: {
        student: { name: 'New Learner' },
        parent: { name: 'Guardian Name', phone: '9876500000' },
        courseId: String(course._id),
        consentGiven: true,
      },
    });
    expect(admRes.status).toBe(201);

    // Addition #3: Fee service role guards NEVER treat unknown role as admin!
    await expect(getAllowedFeeStudentIds({ role: 'unknown_role', _id: accountant._id })).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(assertStudentFeeAccess({ role: 'unknown_role', _id: accountant._id }, DUMMY_OID)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('Addition #4 & #5: accountant fee flows expose ONLY name/admissionNo/batch, admin-only writes blocked, uploads/sign avatar-only, broadcast announcements skip accountants', async () => {
    const admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 96' });
    const teacher = await makeUser({ username: `${PREFIX}teacher`, role: 'teacher', name: 'Teacher 96' });
    const accountant = await makeUser({ username: `${PREFIX}acc2`, role: 'accountant', name: 'Acc Two' });
    const student = await makeUser({
      username: `${PREFIX}stu`,
      role: 'student',
      name: 'Riya Student',
      email: 'private@example.com',
      phone: '9999988888',
      studentProfile: {
        admissionNo: 'LN2026-9601',
        dob: '2010-05-05',
        address: 'Secret Home Address',
      },
    });

    const course = await Course.create({
      name: `${PREFIX}Course`,
      stream: 'General',
      medium: 'English',
      academicYear: '2026-27',
      status: 'active',
    });
    const batch = await Batch.create({
      name: `${PREFIX}Batch`,
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
    });
    const enr = await Enrollment.create({
      studentId: student._id,
      courseId: course._id,
      batchId: batch._id,
      academicYear: '2026-27',
      status: 'active',
      from: '2026-04-01',
      concessionPercent: 10,
    });
    const plan = await FeePlan.create({
      batchId: batch._id,
      name: 'Term Plan',
      total: 100000,
      instalments: [{ no: 1, label: 'Term 1', amount: 100000, dueDate: '2026-10-01' }],
      lateFinePerDay: 500,
      maxFine: 5000,
      status: 'active',
    });

    const [adminTok, accTok] = await Promise.all([
      login(app, admin.username),
      login(app, accountant.username),
    ]);

    // Accountant can view fee plans, NOT create/edit them
    const plansRes = await request(app).get('/api/v1/fee-plans').set('Authorization', `Bearer ${accTok}`);
    expect(plansRes.status).toBe(200);
    const badPlan = await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${accTok}`).send({});
    expect(badPlan.status).toBe(403);

    // Accountant generates invoices
    const genRes = await request(app)
      .post('/api/v1/invoices/generate')
      .set('Authorization', `Bearer ${accTok}`)
      .send({ enrollmentId: String(enr._id), feePlanId: String(plan._id) });
    expect(genRes.status).toBe(201);

    // Addition #4: check actual fields on invoices, defaulters, not-billed, minimal pickers!
    const invRes = await request(app).get('/api/v1/invoices').set('Authorization', `Bearer ${accTok}`);
    expect(invRes.status).toBe(200);
    const invRow = invRes.body.data.invoices[0];
    expect(invRow.studentName).toBe('Riya Student');
    expect(invRow.admissionNo).toBe('LN2026-9601');
    expect(invRow.batchName).toBe(`${PREFIX}Batch`);
    expect(invRow.phone).toBeUndefined();
    expect(invRow.studentUsername).toBeUndefined();
    expect(invRow.studentStatus).toBeUndefined();

    const defRes = await request(app).get('/api/v1/invoices/defaulters').set('Authorization', `Bearer ${accTok}`);
    expect(defRes.status).toBe(200);
    const defRow = defRes.body.data.defaulters[0];
    expect(defRow.studentName).toBe('Riya Student');
    expect(defRow.admissionNo).toBe('LN2026-9601');
    expect(defRow.batches).toEqual([`${PREFIX}Batch`]);
    expect(defRow.phone).toBeUndefined();
    expect(defRow.studentUsername).toBeUndefined();
    expect(defRow.studentStatus).toBeUndefined();

    const pickRes = await request(app).get('/api/v1/fees/students').set('Authorization', `Bearer ${accTok}`);
    expect(pickRes.status).toBe(200);
    expect(Object.keys(pickRes.body.data.students[0]).sort()).toEqual([
      'activeBatchName',
      'admissionNo',
      'id',
      'name',
    ]);

    // Accountant previews & records offline payment, downloads PDF receipt
    const prev = await request(app)
      .post('/api/v1/payments/offline/preview')
      .set('Authorization', `Bearer ${accTok}`)
      .send({ studentId: String(student._id), amount: 50000, paidDate: '2026-12-20' });
    expect(prev.status).toBe(200);
    const payRes = await request(app)
      .post('/api/v1/payments/offline')
      .set('Authorization', `Bearer ${accTok}`)
      .set('Idempotency-Key', 'acc96_offline_1')
      .send({
        studentId: String(student._id),
        amount: 50000,
        method: 'cash',
        paidDate: '2026-12-20',
        expectedAllocationToken: prev.body.data.preview.allocationToken,
      });
    expect(payRes.status).toBe(201);
    const payId = payRes.body.data.payment.id;

    const listPay = await request(app).get('/api/v1/payments').set('Authorization', `Bearer ${accTok}`);
    expect(listPay.body.data.payments[0].studentUsername).toBeUndefined();

    const rcpt = await request(app)
      .get(`/api/v1/payments/${payId}/receipt`)
      .set('Authorization', `Bearer ${accTok}`)
      .buffer(true);
    expect(rcpt.status).toBe(200);
    expect(rcpt.headers['content-type']).toContain('application/pdf');

    // Accountant can send reminders & read fee report, CANNOT reverse or waive
    const remRes = await request(app).post('/api/v1/fees/reminders').set('Authorization', `Bearer ${accTok}`).send({ dryRun: true });
    expect(remRes.status).toBe(200);
    const repRes = await request(app).get('/api/v1/reports/fees?view=daily').set('Authorization', `Bearer ${accTok}`);
    expect(repRes.status).toBe(200);
    expect((await request(app).post(`/api/v1/payments/${payId}/reverse`).set('Authorization', `Bearer ${accTok}`).send({ reason: 'no' })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/invoices/${invRow.id}`).set('Authorization', `Bearer ${accTok}`).send({ fineWaive: 100, reason: 'no' })).status).toBe(403);

    // uploads/sign: accountant blocked from student_document!
    const badUpload = await request(app)
      .post('/api/v1/uploads/sign')
      .set('Authorization', `Bearer ${accTok}`)
      .send({ purpose: 'student_document', studentId: String(student._id), mimeType: 'application/pdf', size: 1024 });
    expect(badUpload.status).toBe(403);

    // Addition #5: Announcement to "everyone" must NOT notify accountant!
    const annRes = await request(app)
      .post('/api/v1/announcements')
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ title: 'Holiday Notice', body: 'School closed tomorrow.', roles: [], batchIds: [] });
    expect(annRes.status).toBe(201);
    const accNotices = await Notification.find({ userId: accountant._id, type: 'announcement_new' }).lean();
    expect(accNotices).toHaveLength(0);
    const teacherNotices = await Notification.find({ userId: teacher._id, type: 'announcement_new' }).lean();
    expect(teacherNotices).toHaveLength(1);
    const stuNotices = await Notification.find({ userId: student._id, type: 'announcement_new' }).lean();
    expect(stuNotices).toHaveLength(1);

    // Deactivating accountant kills their active session immediately
    await request(app)
      .patch(`/api/v1/users/${accountant._id}`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ status: 'inactive' });
    const afterDeact = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${accTok}`);
    expect([401, 403]).toContain(afterDeact.status);
  });

  it('Salary records (FE4 + Addition #6): inactive teacher allowed, no future months, negative net blocked, duplicate/double-pay/reverse races, immutable paid, teacher sees paid only, zero amounts in logs, PDF slip & CSV', async () => {
    const admin = await makeUser({ username: `${PREFIX}s_admin`, role: 'admin', name: 'Admin S' });
    const accountant = await makeUser({ username: `${PREFIX}s_acc`, role: 'accountant', name: 'Accountant S' });
    const teacher = await makeUser({ username: `${PREFIX}s_teach`, role: 'teacher', name: 'Active Teacher' });
    const inactiveTeacher = await makeUser({
      username: `${PREFIX}s_inact`,
      role: 'teacher',
      name: 'Former Teacher',
      status: 'inactive',
    });
    const otherTeacher = await makeUser({ username: `${PREFIX}s_other`, role: 'teacher', name: 'Other Teacher' });

    const [adminTok, accTok, teachTok, otherTok] = await Promise.all([
      login(app, admin.username),
      login(app, accountant.username),
      login(app, teacher.username),
      login(app, otherTeacher.username),
    ]);

    // Addition #6: reject future month; ALLOW inactive teacher for last month!
    const futRes = await request(app)
      .post('/api/v1/salaries')
      .set('Authorization', `Bearer ${accTok}`)
      .send({ teacherId: String(teacher._id), month: '2027-01', base: 2000000 });
    expect(futRes.status).toBe(400);
    expect(futRes.body.error.code).toBe('FUTURE_SALARY_MONTH');

    const inactRes = await request(app)
      .post('/api/v1/salaries')
      .set('Authorization', `Bearer ${accTok}`)
      .send({ teacherId: String(inactiveTeacher._id), month: '2026-11', base: 1500000 });
    expect(inactRes.status).toBe(201);
    expect(inactRes.headers['cache-control']).toBe('no-store, private');

    // Negative net rejected
    const negRes = await request(app)
      .post('/api/v1/salaries')
      .set('Authorization', `Bearer ${accTok}`)
      .send({
        teacherId: String(teacher._id),
        month: '2026-12',
        base: 100000,
        deductions: [{ label: 'Fine', amount: 200000 }],
      });
    expect(negRes.status).toBe(400);
    expect(negRes.body.error.code).toBe('INVALID_SALARY_NET');

    // Concurrent duplicate create -> 201 + 409!
    const [dup1, dup2] = await Promise.all([
      request(app)
        .post('/api/v1/salaries')
        .set('Authorization', `Bearer ${accTok}`)
        .send({
          teacherId: String(teacher._id),
          month: '2026-12',
          base: 2500000,
          additions: [{ label: 'Bonus', amount: 500000 }],
          deductions: [{ label: 'Advance', amount: 200000 }],
        }),
      request(app)
        .post('/api/v1/salaries')
        .set('Authorization', `Bearer ${adminTok}`)
        .send({ teacherId: String(teacher._id), month: '2026-12', base: 2500000 }),
    ]);
    expect([dup1.status, dup2.status].sort()).toEqual([201, 409]);
    const winner = dup1.status === 201 ? dup1 : dup2;
    const salId = winner.body.data.salary.id;
    expect(winner.body.data.salary.net).toBe(winner === dup1 ? 2800000 : 2500000);
    // Verify PATCH draft recomputes net = base + additions - deductions in integer paise
    const editRes = await request(app)
      .patch(`/api/v1/salaries/${salId}`)
      .set('Authorization', `Bearer ${accTok}`)
      .send({
        base: 2500000,
        additions: [{ label: 'Bonus', amount: 500000 }],
        deductions: [{ label: 'Advance', amount: 200000 }],
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.salary.net).toBe(2800000);

    // Teacher CANNOT see draft record!
    expect((await request(app).get('/api/v1/salaries').set('Authorization', `Bearer ${teachTok}`)).body.data.salaries).toHaveLength(0);
    expect((await request(app).get(`/api/v1/salaries/${salId}`).set('Authorization', `Bearer ${teachTok}`)).status).toBe(403);

    // Double-click mark paid race -> 200 + 409 (exactly 1 slipNo, 1 notice with NO amount!)
    const [p1, p2] = await Promise.all([
      request(app).post(`/api/v1/salaries/${salId}/pay`).set('Authorization', `Bearer ${accTok}`).send({ paidMethod: 'bank', paidDate: '2026-12-20' }),
      request(app).post(`/api/v1/salaries/${salId}/pay`).set('Authorization', `Bearer ${adminTok}`).send({ paidMethod: 'upi', paidDate: '2026-12-20' }),
    ]);
    expect([p1.status, p2.status].sort()).toEqual([200, 409]);
    const paidSal = (p1.status === 200 ? p1 : p2).body.data.salary;
    expect(paidSal.slipNo).toMatch(/^LN-SAL-FY2026-27-\d{4}$/);

    // Notification contains NO amount!
    const notices = await Notification.find({ userId: teacher._id, type: 'salary_paid' }).lean();
    expect(notices).toHaveLength(1);
    expect(notices[0].title + notices[0].body).not.toMatch(/28000|28,000|25000|2800000/);

    // ActivityLogs contain ZERO salary amounts!
    const logs = await ActivityLog.find({ entity: 'salaries' }).lean();
    const logBlob = JSON.stringify(logs);
    expect(logBlob).not.toMatch(/2800000|2500000|1500000|28000/);

    // Paid record cannot be edited or deleted!
    expect((await request(app).patch(`/api/v1/salaries/${salId}`).set('Authorization', `Bearer ${adminTok}`).send({ base: 100 })).status).toBe(409);
    expect((await request(app).delete(`/api/v1/salaries/${salId}`).set('Authorization', `Bearer ${adminTok}`)).status).toBe(409);

    // Teacher sees own PAID record & PDF slip; OTHER teacher gets 403!
    const tList = await request(app).get('/api/v1/salaries').set('Authorization', `Bearer ${teachTok}`);
    expect(tList.body.data.salaries).toHaveLength(1);
    const tSlip = await request(app).get(`/api/v1/salaries/${salId}/slip`).set('Authorization', `Bearer ${teachTok}`).buffer(true);
    expect(tSlip.status).toBe(200);
    expect(tSlip.headers['content-type']).toContain('application/pdf');
    expect(tSlip.headers['cache-control']).toBe('no-store, private');
    expect((await request(app).get(`/api/v1/salaries/${salId}`).set('Authorization', `Bearer ${otherTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/salaries/${salId}/slip`).set('Authorization', `Bearer ${otherTok}`)).status).toBe(403);

    // Concurrent reverse race -> 200 + 409; then replacement allowed!
    const [r1, r2] = await Promise.all([
      request(app).post(`/api/v1/salaries/${salId}/reverse`).set('Authorization', `Bearer ${accTok}`).send({ reason: 'Wrong bonus' }),
      request(app).post(`/api/v1/salaries/${salId}/reverse`).set('Authorization', `Bearer ${adminTok}`).send({ reason: 'Duplicate reverse' }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    // Teacher does NOT see reversed record (Answer #3: paid only!)
    expect((await request(app).get('/api/v1/salaries').set('Authorization', `Bearer ${teachTok}`)).body.data.salaries).toHaveLength(0);

    // Replacement draft for same teacher & month succeeds!
    const repRes = await request(app)
      .post('/api/v1/salaries')
      .set('Authorization', `Bearer ${accTok}`)
      .send({
        teacherId: String(teacher._id),
        month: '2026-12',
        base: 2500000,
        reversesSalaryId: salId,
      });
    expect(repRes.status).toBe(201);

    // CSV export works & contains UTF-8 BOM
    const csvRes = await request(app).get('/api/v1/salaries/export').set('Authorization', `Bearer ${accTok}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('Slip No,Month,Teacher Name');
    expect(csvRes.headers['cache-control']).toBe('no-store, private');
  });

  it('Teacher performance (FE4 + Additions #7, #8, #9, #10): 48h window, admin-marked excluded, edit preserves first timestamp, leave without sub excluded, substitutes, doubts, marking pending, No data & strict privacy', async () => {
    const admin = await makeUser({ username: `${PREFIX}p_admin`, role: 'admin', name: 'Admin P' });
    const tA = await makeUser({ username: `${PREFIX}p_ta`, role: 'teacher', name: 'Alpha Teacher' });
    const tB = await makeUser({ username: `${PREFIX}p_tb`, role: 'teacher', name: 'Beta Teacher' });
    const tEmpty = await makeUser({ username: `${PREFIX}p_te`, role: 'teacher', name: 'Empty Teacher' });
    const student = await makeUser({
      username: `${PREFIX}p_stu`,
      role: 'student',
      name: 'Stu P',
      studentProfile: { admissionNo: 'LN2026-9609' },
    });
    const course = await Course.create({ name: `${PREFIX}PCourse`, stream: 'General', medium: 'English', academicYear: '2026-27', status: 'active' });
    const topicId = new mongoose.Types.ObjectId();
    const subj = await Subject.create({
      name: `${PREFIX}PSubj`,
      courseId: course._id,
      status: 'active',
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 0, status: 'active', topics: [{ _id: topicId, name: 'T1', order: 0, status: 'active' }] }],
    });
    const batch = await Batch.create({
      name: `${PREFIX}PBatch`,
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      status: 'active',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      teaching: [{ subjectId: subj._id, teacherId: tA._id }],
    });
    await Enrollment.create({
      studentId: student._id,
      courseId: course._id,
      batchId: batch._id,
      academicYear: '2026-27',
      subjectIds: [subj._id],
      status: 'active',
      from: '2026-04-01',
    });

    // Approved leave on 2026-12-12 for tA (NO substitute assigned -> MUST still be excluded! Addition #10)
    await TeacherLeave.create({
      teacherId: tA._id,
      fromDate: '2026-12-12',
      toDate: '2026-12-12',
      reason: 'Personal',
      status: 'approved',
      decidedBy: admin._id,
      decidedAt: new Date('2026-12-10T06:00:00Z'),
    });

    // 1. 2026-12-10: tA held, logged topics & marked attendance ON TIME (first logged 2026-12-10T08:00Z)
    //    AND then EDITED 5 days later (2026-12-15T08:00Z) via real endpoint! (Addition #9)
    const lec1 = await Lecture.create({
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tA._id,
      date: '2026-12-10',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-10T03:30:00Z'),
      endAt: new Date('2026-12-10T04:30:00Z'),
      status: 'completed',
      coverageLogged: true,
      topics: [{ topicId, status: 'completed' }],
      loggedBy: tA._id,
      loggedAt: new Date('2026-12-10T06:00:00Z'),
      attendanceMarked: true,
      attendanceMarkedBy: tA._id,
      attendanceMarkedAt: new Date('2026-12-10T06:00:00Z'),
    });

    // 2. 2026-12-11: ADMIN marked attendance & logged topics -> EXCLUDED from tA's denominator! (Addition #8)
    await Lecture.create({
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tA._id,
      date: '2026-12-11',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-11T03:30:00Z'),
      endAt: new Date('2026-12-11T04:30:00Z'),
      status: 'completed',
      coverageLogged: true,
      loggedBy: admin._id,
      loggedAt: new Date('2026-12-11T06:00:00Z'),
      attendanceMarked: true,
      attendanceMarkedBy: admin._id,
      attendanceMarkedAt: new Date('2026-12-11T06:00:00Z'),
    });

    // 3. 2026-12-12: tA on approved leave, NO substitute -> EXCLUDED from tA's held & on-time! (Addition #10)
    await Lecture.create({
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tA._id,
      date: '2026-12-12',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-12T03:30:00Z'),
      endAt: new Date('2026-12-12T04:30:00Z'),
      status: 'scheduled',
    });

    // 4. 2026-12-13: tA assigned, tB substituted & logged on time -> excluded for tA, counted for tB!
    await Lecture.create({
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tA._id,
      substituteTeacherId: tB._id,
      date: '2026-12-13',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-13T03:30:00Z'),
      endAt: new Date('2026-12-13T04:30:00Z'),
      status: 'completed',
      coverageLogged: true,
      loggedBy: tB._id,
      loggedAt: new Date('2026-12-13T06:00:00Z'),
      attendanceMarked: true,
      attendanceMarkedBy: tB._id,
      attendanceMarkedAt: new Date('2026-12-13T06:00:00Z'),
    });

    // 5. 2026-12-20 (today, INSIDE 48h window, NOT YET logged) -> NOT penalized! (Addition #7)
    await Lecture.create({
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tA._id,
      date: '2026-12-20',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-20T03:30:00Z'),
      endAt: new Date('2026-12-20T04:30:00Z'),
      status: 'scheduled',
    });

    // Edit lec1 coverage & attendance AFTER 48h via real endpoints -> must NOT overwrite first loggedAt/attendanceMarkedAt! (Addition #9)
    const [adminTok, tATok, tBTok] = await Promise.all([
      login(app, admin.username),
      login(app, tA.username),
      login(app, tB.username),
    ]);
    await request(app)
      .put(`/api/v1/lectures/${lec1._id}/coverage`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ noNewTopic: true, noNewTopicKind: 'revision', coverageNote: 'Admin typo fix' });
    await request(app)
      .put(`/api/v1/lectures/${lec1._id}/attendance`)
      .set('Authorization', `Bearer ${adminTok}`)
      .send({ expectedRevision: 0, records: [{ studentId: String(student._id), status: 'present' }] });

    const lec1After = await Lecture.findById(lec1._id).lean();
    expect(String(lec1After.loggedBy)).toBe(String(tA._id));
    expect(lec1After.loggedAt.toISOString()).toBe('2026-12-10T06:00:00.000Z');
    expect(String(lec1After.attendanceMarkedBy)).toBe(String(tA._id));
    expect(lec1After.attendanceMarkedAt.toISOString()).toBe('2026-12-10T06:00:00.000Z');

    // Add 1 closed descriptive test with 1 pending attempt for tA
    const qDesc = await Question.create({
      subjectId: subj._id,
      topicId,
      type: 'descriptive',
      text: 'Explain energy',
      normalizedText: 'explain energy',
      modelAnswer: 'Work ability',
      status: 'active',
      approved: true,
      createdBy: admin._id,
    });
    const closedTest = await Test.create({
      kind: 'test',
      title: 'Desc Test',
      batchIds: [batch._id],
      subjectId: subj._id,
      items: [{ questionId: qDesc._id, marks: 5 }],
      maxMarks: 5,
      opensAt: new Date('2026-12-10T00:00:00Z'),
      closesAt: new Date('2026-12-11T00:00:00Z'),
      durationMin: 30,
      published: true,
      createdBy: admin._id,
    });
    await Attempt.create({
      testId: closedTest._id,
      batchId: batch._id,
      studentId: student._id,
      status: 'submitted',
      gradingStatus: 'pending',
      score: null,
      startedAt: new Date('2026-12-10T01:00:00Z'),
      deadlineAt: new Date('2026-12-10T01:30:00Z'),
      submittedAt: new Date('2026-12-10T01:20:00Z'),
      answers: [{ questionId: qDesc._id, topicId, textAnswer: 'My answer', needsManualGrading: true }],
    });

    // Check tA performance
    const pARes = await request(app)
      .get(`/api/v1/teachers/${tA._id}/performance?fromDate=2026-12-01&toDate=2026-12-20`)
      .set('Authorization', `Bearer ${tATok}`);
    expect(pARes.status).toBe(200);
    const pA = pARes.body.data.performance;
    expect(pA.classes.held).toBe(3); // lec1, lec2(admin logged), lec5(in-window); leaves & sub excluded!
    expect(pA.classes.onLeaveExcludedCount).toBe(1);
    expect(pA.classes.coveredBySubstituteCount).toBe(1);
    expect(pA.attendance.adminMarkedCount).toBe(1);
    expect(pA.attendance.inWindowPendingCount).toBe(1);
    expect(pA.attendance.eligibleCount).toBe(1); // ONLY lec1!
    expect(pA.attendance.onTimeCount).toBe(1);
    expect(pA.attendance.onTimePercent).toBe(100);
    expect(pA.topics.adminLoggedCount).toBe(1);
    expect(pA.topics.inWindowPendingCount).toBe(1);
    expect(pA.topics.eligibleCount).toBe(1); // ONLY lec1!
    expect(pA.topics.onTimePercent).toBe(100);
    expect(pA.marking.pendingCount).toBe(1);
    // NO ranking, NO overall score, NO salary fields!
    const pABlob = JSON.stringify(pA);
    expect(pABlob).not.toMatch(/rank|overallScore|salary|base|net/i);

    // Substitute tB credited!
    const pB = (
      await request(app)
        .get(`/api/v1/teachers/${tB._id}/performance?fromDate=2026-12-01&toDate=2026-12-20`)
        .set('Authorization', `Bearer ${tBTok}`)
    ).body.data.performance;
    expect(pB.classes.held).toBe(1);
    expect(pB.classes.substituteDutyCount).toBe(1);
    expect(pB.attendance.onTimePercent).toBe(100);

    // Cross-teacher blocked!
    expect(
      (await request(app).get(`/api/v1/teachers/${tB._id}/performance`).set('Authorization', `Bearer ${tATok}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/teachers/performance').set('Authorization', `Bearer ${tATok}`)).status
    ).toBe(403);

    // Empty teacher -> nulls ("No data")
    const pE = (
      await request(app)
        .get(`/api/v1/teachers/${tEmpty._id}/performance?fromDate=2026-12-01&toDate=2026-12-20`)
        .set('Authorization', `Bearer ${adminTok}`)
    ).body.data.performance;
    expect(pE.classes.held).toBeNull();
    expect(pE.attendance.onTimePercent).toBeNull();
    expect(pE.topics.onTimePercent).toBeNull();
    expect(pE.doubts.medianMinutes).toBeNull();
    expect(pE.marking.pendingCount).toBeNull();
  });
});
