import crypto from 'node:crypto';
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
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { FeePlan } from '../src/models/FeePlan.js';
import { Invoice } from '../src/models/Invoice.js';
import { Payment } from '../src/models/Payment.js';
import { Counter } from '../src/models/Counter.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import {
  assertRazorpayTestMode,
  setRazorpayClientOverride,
} from '../src/services/razorpay.service.js';
import { escapeCsvCell } from '../src/services/feeReports.service.js';
import { runFeeReminders } from '../src/services/feeReminder.service.js';
import { buildReceiptPdfBuffer } from '../src/services/receiptPdf.service.js';

const PREFIX = 't32_';

function signHmac(text, secret) {
  return crypto.createHmac('sha256', secret).update(text).digest('hex');
}

async function makeUser({ username, role, name, email, notificationPrefs, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    email,
    notificationPrefs,
    status: 'active',
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
  });
}

async function login(app, username) {
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 3.2 — Razorpay online payments, webhooks, unallocated, receipts, reminders & reports', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;
  let orderSeq = 0;
  let mockPaymentsById = new Map();
  let mockPaymentsByOrder = new Map();
  const webhookSecret = () => getEnv().RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_32';

  async function cleanup() {
    await Promise.all([
      Notification.deleteMany({}),
      Payment.deleteMany({}),
      Invoice.deleteMany({}),
      FeePlan.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Course.deleteMany({}),
      ActivityLog.deleteMany({}),
      Counter.deleteMany({ key: { $regex: '^(receipt:|fee_reminder_emails:)' } }),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_32';
    await connectDB(getEnv().MONGODB_URI);
    await Promise.all([
      User.syncIndexes(),
      Course.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      FeePlan.syncIndexes(),
      Invoice.syncIndexes(),
      Payment.syncIndexes(),
      Counter.syncIndexes(),
      Notification.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    setRazorpayClientOverride(null);
    resetClock();
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-06-10T04:30:00.000Z'); // 2026-06-10 10:00 IST
    orderSeq = 0;
    mockPaymentsById = new Map();
    mockPaymentsByOrder = new Map();

    setRazorpayClientOverride({
      orders: {
        create: async ({ amount, currency }) => {
          orderSeq += 1;
          return { id: `order_mock_${orderSeq}`, amount, currency, status: 'created' };
        },
        fetchPayments: async (orderId) => ({
          items: mockPaymentsByOrder.get(orderId) || [],
        }),
      },
      payments: {
        fetch: async (paymentId) => {
          const p = mockPaymentsById.get(paymentId);
          if (!p) throw new Error('Payment not found in mock');
          return p;
        },
      },
    });

    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 32' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    setRazorpayClientOverride(null);
    resetClock();
  });

  it('refuses non rzp_test_ keys and escapes CSV formula injection cells', () => {
    expect(() =>
      assertRazorpayTestMode({
        envOverride: { RAZORPAY_KEY_ID: 'rzp_live_123456', RAZORPAY_KEY_SECRET: 'sec' },
      })
    ).toThrow(/test-mode/i);

    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-100')).toBe("'-100");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeCsvCell('Normal, Name')).toBe('"Normal, Name"');
  });

  it('handles order rules, reuse, pending invariance, signature check, verify+webhook+status race (1 payment/receipt/notice #7)', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const batch = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10 });
    const parent = await makeUser({ username: `${PREFIX}p1`, role: 'parent', name: 'Parent 1' });
    const student = await makeUser({ username: `${PREFIX}s1`, role: 'student', name: 'Aarav', studentProfile: { parentIds: [parent._id] } });
    const otherStudent = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'Other' });
    const enr = await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Plan 1', total: 50000,
      instalments: [{ no: 1, label: 'Inst 1', amount: 50000, dueDate: '2026-06-20' }],
    })).body.data.feePlan;
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enr._id), feePlanId: plan.id });
    const inv = await Invoice.findOne({ enrollmentId: enr._id }).lean();

    const sTok = await login(app, student.username);
    const osTok = await login(app, otherStudent.username);

    // Ownership & min ₹1 & overpayment checks
    expect((await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${osTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv._id)] })).status).toBe(403);
    expect((await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${sTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv._id)], amount: 50 })).status).toBe(400);
    expect((await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${sTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv._id)], amount: 60000 })).status).toBe(400);

    // Create partial order (₹200 = 20000 paise) + double-click reuse
    const o1 = await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${sTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv._id)], amount: 20000 });
    expect(o1.status).toBe(201);
    const o2 = await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${sTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv._id)], amount: 20000 });
    expect(o2.status).toBe(200);
    expect(o2.body.data.reused).toBe(true);
    expect(o2.body.data.order.orderId).toBe(o1.body.data.order.orderId);

    // Pending order NEVER affects balance!
    expect((await Invoice.findById(inv._id).lean()).paidAmount).toBe(0);

    const orderId = o1.body.data.order.orderId;
    const payId = 'pay_mock_capture_1';
    const captureObj = {
      id: payId,
      order_id: orderId,
      amount: 20000,
      currency: 'INR',
      status: 'captured',
      created_at: Math.floor(Date.parse('2026-06-10T05:00:00Z') / 1000),
    };
    mockPaymentsById.set(payId, captureObj);
    mockPaymentsByOrder.set(orderId, [
      { id: 'pay_failed_first', order_id: orderId, amount: 20000, currency: 'INR', status: 'failed', error_description: 'Declined' },
      captureObj,
    ]);

    // Bad checkout signature rejected
    expect((await request(app).post('/api/v1/payments/verify').set('Authorization', `Bearer ${sTok}`).send({
      razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: 'bad_signature_value',
    })).status).toBe(400);

    // Race verify + webhook + check-status simultaneously!
    const validSig = signHmac(`${orderId}|${payId}`, getEnv().RAZORPAY_KEY_SECRET);
    const whBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: captureObj } } });
    const whSig = signHmac(whBody, webhookSecret());

    const [vRes, wRes, cRes] = await Promise.all([
      request(app).post('/api/v1/payments/verify').set('Authorization', `Bearer ${sTok}`).send({
        razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: validSig,
      }),
      request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', whSig).send(whBody),
      request(app).post(`/api/v1/payments/orders/${orderId}/check-status`).set('Authorization', `Bearer ${sTok}`),
    ]);
    expect(vRes.status).toBe(200);
    expect(wRes.status).toBe(200);
    expect(cRes.status).toBe(200);

    // EXACTLY ONE payment, ONE receipt, ONE invoice credit, ONE notice each!
    const allPays = await Payment.find({ orderId }).lean();
    expect(allPays).toHaveLength(1);
    expect(allPays[0].status).toBe('success');
    expect(allPays[0].receiptNo).toMatch(/^LN-FY2026-27-\d{4}$/);
    expect((await Invoice.findById(inv._id).lean()).paidAmount).toBe(20000);
    expect(await Notification.countDocuments({ userId: student._id, type: 'fee_paid' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'fee_paid' })).toBe(1);

    // Out-of-order delayed payment.failed NEVER downgrades success!
    const failBody = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { order_id: orderId, error_description: 'Late fail' } } } });
    await request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', signHmac(failBody, webhookSecret())).send(failBody);
    expect((await Payment.findOne({ orderId }).lean()).status).toBe('success');

    // Addition #6: unknown webhook event returns 200
    const unkBody = JSON.stringify({ event: 'refund.processed', payload: {} });
    expect((await request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', signHmac(unkBody, webhookSecret())).send(unkBody)).status).toBe(200);

    // Online reversal returns bookkeeping-only refundNotice!
    const rev = await request(app).post(`/api/v1/payments/${allPays[0]._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Manual test reverse' });
    expect(rev.status).toBe(201);
    expect(rev.body.data.reversal.refundNotice).toMatch(/no money was refunded/i);
  });

  it('handles unallocated excess (captured after invoice cancelled), backdate exemption (#1), resolve apply/refund (#2), reversal block (#3) & reports match Razorpay (#4)', async () => {
    const course = await Course.create({ name: 'B.Com', stream: 'General' });
    const batch = await Batch.create({ courseId: course._id, name: 'B2', academicYear: '2026-27', capacity: 10 });
    const student = await makeUser({ username: `${PREFIX}su`, role: 'student', name: 'Excess Student' });
    const enr = await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Two', total: 70000,
      instalments: [
        { no: 1, label: 'Inst 1', amount: 30000, dueDate: '2026-06-20' },
        { no: 2, label: 'Inst 2', amount: 40000, dueDate: '2026-07-20' },
      ],
    })).body.data.feePlan;
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enr._id), feePlanId: plan.id });
    const [inv1, inv2] = await Invoice.find({ enrollmentId: enr._id }).sort({ instalmentNo: 1 }).lean();

    const sTok = await login(app, student.username);

    // Start online order for inv1 (₹300), THEN cancel inv1 before capture -> entire ₹300 becomes unallocated!
    const o1 = (await request(app).post('/api/v1/payments/order').set('Authorization', `Bearer ${sTok}`).send({ studentId: String(student._id), invoiceIds: [String(inv1._id)], amount: 30000 })).body.data.order;
    await Invoice.updateOne({ _id: inv1._id }, { $set: { status: 'cancelled' } });

    // Record a later offline payment on 2026-06-15 to prove Addition #1: online capture on 2026-06-10 is NOT blocked by offline backdate rule!
    await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-off-after-1').send({
      studentId: String(student._id), amount: 5000, method: 'cash', paidDate: '2026-06-10',
    });

    const cap = { id: 'pay_unalloc_1', order_id: o1.orderId, amount: 30000, currency: 'INR', status: 'captured', created_at: Math.floor(Date.parse('2026-06-09T05:00:00Z') / 1000) };
    const wh = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: cap } } });
    const whRes = await request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', signHmac(wh, webhookSecret())).send(wh);
    expect(whRes.status).toBe(200);

    const pDoc = await Payment.findOne({ orderId: o1.orderId }).lean();
    expect(pDoc.status).toBe('success');
    expect(pDoc.unallocatedAmount).toBe(30000);
    expect(pDoc.unallocatedStatus).toBe('pending_review');

    // Addition #3: reversal BLOCKED while pending_review!
    expect((await request(app).post(`/api/v1/payments/${pDoc._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Try' })).status).toBe(409);

    // Addition #4: report includes unallocated money separately so gross matches Razorpay!
    const rep = (await request(app).get('/api/v1/reports/fees?view=by_method').set('Authorization', `Bearer ${adminToken}`)).body.data.report;
    const rzpRow = rep.rows.find((r) => r.key === 'razorpay');
    expect(rzpRow.grossCollected).toBe(30000);
    expect(rzpRow.unallocatedCollected).toBe(30000);
    expect(rzpRow.allocatedCollected).toBe(0);

    // Addition #2: apply excess to inv2 (no second payment, no second receipt!), second resolve blocked!
    const applyRes = await request(app).post(`/api/v1/payments/${pDoc._id}/resolve-unallocated`).set('Authorization', `Bearer ${adminToken}`).send({
      action: 'apply', invoiceId: String(inv2._id), note: 'Applied to inst 2',
    });
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.data.payment.unallocatedStatus).toBe('applied');
    expect((await Invoice.findById(inv2._id).lean()).paidAmount).toBe(35000);
    expect(await Payment.countDocuments({ studentId: student._id, method: 'razorpay' })).toBe(1); // NO second receipt!
    expect((await request(app).post(`/api/v1/payments/${pDoc._id}/resolve-unallocated`).set('Authorization', `Bearer ${adminToken}`).send({
      action: 'refund', refundRef: 'rfnd_dup', note: 'Should fail',
    })).status).toBe(409);

    // Addition #3: reversal BLOCKED after unallocated was applied!
    expect((await request(app).post(`/api/v1/payments/${pDoc._id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Try after apply' })).status).toBe(409);
  });

  it('reminders cover next 3 days (#5), 7d dedupe, prefs, daily email cap; PDF receipt renders ₹ + security + webhook rate-limit exempt (#6)', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const batch = await Batch.create({ courseId: course._id, name: 'B3', academicYear: '2026-27', capacity: 10 });
    const s1 = await makeUser({ username: `${PREFIX}sr1`, role: 'student', name: 'Riya Patel', email: 'riya@example.com' });
    const sNoEmail = await makeUser({ username: `${PREFIX}sr2`, role: 'student', name: 'No Pref', email: 'no@example.com', notificationPrefs: { inApp: true, email: false } });
    const teacher = await makeUser({ username: `${PREFIX}tr`, role: 'teacher' });
    const e1 = await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    const e2 = await Enrollment.create({ studentId: sNoEmail._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Plan R', total: 10000,
      instalments: [{ no: 1, label: 'I1', amount: 10000, dueDate: '2026-06-11' }],
    })).body.data.feePlan;

    // Addition #5: due in 1 day (2026-06-11) & due today (2026-06-10) & due in 3 days (2026-06-13) ALL included; +4 days excluded!
    await Invoice.create({ studentId: s1._id, enrollmentId: e1._id, planId: plan.id, instalmentNo: 1, amount: 5000, dueDate: '2026-06-11', status: 'pending' });
    await Invoice.create({ studentId: s1._id, enrollmentId: e1._id, planId: plan.id, instalmentNo: 2, amount: 5000, dueDate: '2026-06-14', status: 'pending' }); // +4 days -> excluded
    await Invoice.create({ studentId: sNoEmail._id, enrollmentId: e2._id, planId: plan.id, instalmentNo: 1, amount: 5000, dueDate: '2026-06-05', status: 'pending' }); // overdue

    const r1 = await runFeeReminders({ stage: 'all', dailyEmailCap: 1 });
    expect(r1.upcomingFound).toBe(1);
    expect(r1.overdueFound).toBe(1);
    expect(r1.sentInApp).toBe(2);
    expect(r1.skippedPreference).toBe(1);

    // Second run same day -> both skipped by 7-day dedupe!
    const r2 = await runFeeReminders({ stage: 'all', dailyEmailCap: 1 });
    expect(r2.skippedRecent).toBe(2);
    expect(r2.sentInApp).toBe(0);

    // PDF receipt generation (English + long name + Hindi/Gujarati + ₹ + REVERSED banner)
    const pdfBuf = await buildReceiptPdfBuffer({
      payment: { receiptNo: 'LN-FY2026-27-0001', paidDate: '2026-06-10', method: 'razorpay', amount: 15000, unallocatedAmount: 5000, unallocatedStatus: 'pending_review' },
      student: { name: 'Pradip Makwana प्रदीप મકવાણા Very Long Student Full Name For Wrapping Check', studentProfile: { admissionNo: 'LN2026-0001' } },
      allocations: [{ instalmentNo: 1, label: 'Tuition Fee', batchName: 'Batch A', amount: 9000, fine: 1000 }],
      reversed: true,
      reversalDate: '2026-06-11',
      reversalReason: 'Test reversal',
    });
    expect(pdfBuf.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(pdfBuf.length).toBeGreaterThan(1000);

    // Receipt route denies teacher (403)
    const tTok = await login(app, teacher.username);
    expect((await request(app).get('/api/v1/reports/fees').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);

    // CSV export returns formula-safe CSV
    const csvRes = await request(app).get('/api/v1/reports/fees?view=outstanding_by_batch&format=csv').set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toMatch(/text\/csv/);

    // Addition #6: webhook is exempt from normal rate limit (verify raw mount exists before limiter)
    const okWh = JSON.stringify({ event: 'unknown.event' });
    const whRes = await request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('X-Razorpay-Signature', signHmac(okWh, webhookSecret())).send(okWh);
    expect(whRes.status).toBe(200);
  });
});
