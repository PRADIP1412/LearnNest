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
  computeConcessionDistribution,
  getFinancialYearCode,
} from '../src/services/fee.service.js';

const PREFIX = 't31_';

async function makeUser({ username, role, name, status = 'active', studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    status,
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
  });
}

async function login(app, username) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 3.1 — Fee plans, invoices, fines, offline payments & reversals', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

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
      Counter.deleteMany({ key: { $regex: '^receipt:' } }),
      User.deleteMany({ username: { $regex: `^${PREFIX}` } }),
    ]);
  }

  beforeAll(async () => {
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
    resetClock();
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    // 2026-06-10 10:00 IST
    setClock('2026-06-10T04:30:00.000Z');
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Fee Admin' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
  });

  it('pure unit checks: concession rounding remainder on last instalment & FY April–March codes', () => {
    // Total 10000 paise, 3 instalments of 3333, 3333, 3334, concession 10% -> totalDiscount = 1000
    const dist = computeConcessionDistribution(
      [{ amount: 3333 }, { amount: 3333 }, { amount: 3334 }],
      10
    );
    expect(dist.reduce((s, d) => s + d, 0)).toBe(1000);
    expect(dist).toEqual([333, 333, 334]); // Remainder lands on last instalment!

    expect(getFinancialYearCode('2026-03-31')).toBe('FY2025-26');
    expect(getFinancialYearCode('2026-04-01')).toBe('FY2026-27');
    expect(getFinancialYearCode('2027-01-15')).toBe('FY2026-27');
  });

  it('validates fee plans (multi-plan, dup name, sum, unique nos, ordered due dates #9) and locks after invoices exist', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const batch = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10 });
    const student = await makeUser({ username: `${PREFIX}s1`, role: 'student' });
    const enr = await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    // Sum mismatch rejected
    expect((await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Bad Sum', total: 10000,
      instalments: [{ no: 1, label: 'Inst 1', amount: 9999, dueDate: '2026-06-15' }],
    })).status).toBe(400);

    // Addition #9: duplicate instalment numbers rejected
    expect((await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Dup No', total: 10000,
      instalments: [
        { no: 1, label: 'A', amount: 5000, dueDate: '2026-06-15' },
        { no: 1, label: 'B', amount: 5000, dueDate: '2026-07-15' },
      ],
    })).status).toBe(400);

    // Addition #9: out-of-order due dates rejected
    expect((await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Out Of Order', total: 10000,
      instalments: [
        { no: 1, label: 'A', amount: 5000, dueDate: '2026-07-15' },
        { no: 2, label: 'B', amount: 5000, dueDate: '2026-06-15' },
      ],
    })).status).toBe(400);

    // Multiple plans per batch allowed (with maxFine null/0 = no cap)
    const p1 = await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Standard Plan', total: 100000, lateFinePerDay: 500, maxFine: 0,
      instalments: [
        { no: 1, label: 'Inst 1', amount: 50000, dueDate: '2026-06-15' },
        { no: 2, label: 'Inst 2', amount: 50000, dueDate: '2026-07-15' },
      ],
    });
    expect(p1.status).toBe(201);
    expect(p1.body.data.feePlan.maxFine).toBeNull();

    // Case-insensitive duplicate blocked
    expect((await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'standard plan', total: 100000,
      instalments: [{ no: 1, label: 'Full', amount: 100000, dueDate: '2026-06-15' }],
    })).status).toBe(409);

    const p2 = await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Full Pay', total: 100000,
      instalments: [{ no: 1, label: 'Full', amount: 100000, dueDate: '2026-06-15' }],
    });
    expect(p2.status).toBe(201);

    // Editable before invoices exist
    expect((await request(app).patch(`/api/v1/fee-plans/${p1.body.data.feePlan.id}`).set('Authorization', `Bearer ${adminToken}`).send({ name: 'Standard 2-Part' })).status).toBe(200);

    // Generate invoices -> locks plan!
    const gen = await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({
      enrollmentId: String(enr._id), feePlanId: p1.body.data.feePlan.id,
    });
    expect(gen.status).toBe(201);
    expect(gen.body.data.created).toBe(2);

    const lockRes = await request(app).patch(`/api/v1/fee-plans/${p1.body.data.feePlan.id}`).set('Authorization', `Bearer ${adminToken}`).send({ total: 200000 });
    expect(lockRes.status).toBe(409);
    expect(lockRes.body.error.code).toBe('FEE_PLAN_LOCKED');

    // Archiving a locked plan is still allowed
    expect((await request(app).patch(`/api/v1/fee-plans/${p1.body.data.feePlan.id}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'archived' })).status).toBe(200);
  });

  it('handles idempotent generation, late joiner +7d, 100% concession, plan change at 0 paid, cancelled regen, not-billed (#7), billed notice (#11)', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const batch = await Batch.create({ courseId: course._id, name: 'B2', academicYear: '2026-27', capacity: 10 });
    const parent = await makeUser({ username: `${PREFIX}p_bill`, role: 'parent' });
    const sLate = await makeUser({ username: `${PREFIX}s_late`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const sFree = await makeUser({ username: `${PREFIX}s_free`, role: 'student' });

    const enrLate = await Enrollment.create({ studentId: sLate._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-10', concessionPercent: 0 });
    const enrFree = await Enrollment.create({ studentId: sFree._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', concessionPercent: 100 });

    // Addition #7: both show in not-billed initially
    const nb1 = await request(app).get('/api/v1/invoices/not-billed').set('Authorization', `Bearer ${adminToken}`);
    expect(nb1.body.data.notBilled).toHaveLength(2);

    const p1 = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Plan A', total: 20000,
      instalments: [
        { no: 1, label: 'June', amount: 10000, dueDate: '2026-06-01' }, // Past due relative to 2026-06-10!
        { no: 2, label: 'July', amount: 10000, dueDate: '2026-07-01' },
      ],
    })).body.data.feePlan;
    const p2 = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Plan B', total: 20000,
      instalments: [{ no: 1, label: 'Full', amount: 20000, dueDate: '2026-07-01' }],
    })).body.data.feePlan;

    // Generate for late joiner -> inst #1 gets dueDate = 2026-06-10 + 7 = 2026-06-17!
    const g1 = await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrLate._id), feePlanId: p1.id });
    expect(g1.body.data.created).toBe(2);
    const g1Again = await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrLate._id), feePlanId: p1.id });
    expect(g1Again.body.data.created).toBe(0);
    expect(g1Again.body.data.skipped).toBe(2);

    const lateInvs = await Invoice.find({ enrollmentId: enrLate._id }).sort({ instalmentNo: 1 }).lean();
    expect(lateInvs[0].dueDate).toBe('2026-06-17');
    expect(lateInvs[1].dueDate).toBe('2026-07-01');

    // Addition #11: student AND parent got fee_billed notice
    expect(await Notification.countDocuments({ userId: sLate._id, type: 'fee_billed' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'fee_billed' })).toBe(1);

    // 100% concession starts as paid
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrFree._id), feePlanId: p1.id });
    const freeInvs = await Invoice.find({ enrollmentId: enrFree._id }).lean();
    expect(freeInvs.every((i) => i.status === 'paid')).toBe(true);

    // Not-billed is now empty
    expect((await request(app).get('/api/v1/invoices/not-billed').set('Authorization', `Bearer ${adminToken}`)).body.data.notBilled).toHaveLength(0);

    // Change plan at 0 paid -> cancels old Plan A invoices & creates Plan B
    const chg = await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrLate._id), feePlanId: p2.id });
    expect(chg.body.data.cancelledOld).toBe(2);
    expect(chg.body.data.created).toBe(1);

    // Switching back to Plan A proves cancelled invoices NEVER block regeneration!
    const regen = await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrLate._id), feePlanId: p1.id });
    expect(regen.body.data.created).toBe(2);
  });

  it('calculates IST late fine with cap, stops on clear, enforces extra discount & fine waiver invariant (#10)', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const batch = await Batch.create({ courseId: course._id, name: 'B3', academicYear: '2026-27', capacity: 10 });
    const student = await makeUser({ username: `${PREFIX}s_fine`, role: 'student' });
    const enr = await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Fine Plan', total: 100000, lateFinePerDay: 5000, maxFine: 15000,
      instalments: [{ no: 1, label: 'Inst 1', amount: 100000, dueDate: '2026-06-01' }],
    })).body.data.feePlan;
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enr._id), feePlanId: plan.id });

    // 2026-06-10 is 9 days late -> 9 * 5000 = 45000, capped at 15000!
    const list1 = await request(app).get(`/api/v1/invoices?studentId=${student._id}`).set('Authorization', `Bearer ${adminToken}`);
    const inv = list1.body.data.invoices[0];
    expect(inv.daysLate).toBe(9);
    expect(inv.accruedFine).toBe(15000);
    expect(inv.fineDue).toBe(15000);

    // Discount without reason rejected
    expect((await request(app).patch(`/api/v1/invoices/${inv.id}`).set('Authorization', `Bearer ${adminToken}`).send({ discount: 10000 })).status).toBe(400);

    // Addition #10: waiving more than accrued fine fails with 409 FINE_INVARIANT_VIOLATION
    const overWaive = await request(app).patch(`/api/v1/invoices/${inv.id}`).set('Authorization', `Bearer ${adminToken}`).send({
      waiveFine: 20000, fineWaiveReason: 'Too much',
    });
    expect(overWaive.status).toBe(409);
    expect(overWaive.body.error.code).toBe('FINE_INVARIANT_VIOLATION');

    // Valid partial waive of 5000 leaves 10000 fine due
    const waiveOk = await request(app).patch(`/api/v1/invoices/${inv.id}`).set('Authorization', `Bearer ${adminToken}`).send({
      waiveFine: 5000, fineWaiveReason: 'Medical delay',
    });
    expect(waiveOk.status).toBe(200);
    expect(waiveOk.body.data.invoice.fineDue).toBe(10000);

    // Valid discount 20000 leaves 80000 principal + 10000 fine
    const discOk = await request(app).patch(`/api/v1/invoices/${inv.id}`).set('Authorization', `Bearer ${adminToken}`).send({
      discount: 20000, discountReason: 'Sibling support',
    });
    expect(discOk.status).toBe(200);
    expect(discOk.body.data.invoice.principalDue).toBe(80000);

    // Pay full (10000 fine + 80000 principal = 90000) -> fine STOPS accruing even weeks later!
    const payRes = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-fine-full-1').send({
      studentId: String(student._id), amount: 90000, method: 'upi',
    });
    expect(payRes.status).toBe(201);

    // Discount cannot reduce net below paidAmount!
    expect((await request(app).patch(`/api/v1/invoices/${inv.id}`).set('Authorization', `Bearer ${adminToken}`).send({
      discount: 30000, discountReason: 'Too high',
    })).status).toBe(400);

    // Move clock forward 30 days -> still 0 fine due!
    setClock('2026-07-10T04:30:00.000Z');
    const afterCheck = await request(app).get(`/api/v1/invoices?studentId=${student._id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(afterCheck.body.data.invoices[0].fineDue).toBe(0);
    expect(afterCheck.body.data.invoices[0].totalDue).toBe(0);
  });

  it('handles oldest-first fine-first payments, backdate (#2), stale preview 409 (#3), idempotency 409 (#4), concurrency, FY receipts & notices (#11)', async () => {
    const course = await Course.create({ name: 'B.Com', stream: 'General' });
    const batch = await Batch.create({ courseId: course._id, name: 'B4', academicYear: '2026-27', capacity: 10 });
    const parent = await makeUser({ username: `${PREFIX}p_pay`, role: 'parent' });
    const student = await makeUser({ username: `${PREFIX}s_pay`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const enr = await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-03-01' });

    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(batch._id), name: 'Two Part', total: 20000, lateFinePerDay: 1000, maxFine: 0,
      instalments: [
        { no: 1, label: 'Mar Inst', amount: 10000, dueDate: '2026-03-29' },
        { no: 2, label: 'Apr Inst', amount: 10000, dueDate: '2026-04-05' },
      ],
    })).body.data.feePlan;
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enr._id), feePlanId: plan.id });

    // Future date rejected
    expect((await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-future-1').send({
      studentId: String(student._id), amount: 5000, method: 'cash', paidDate: '2026-06-11',
    })).status).toBe(400);

    // Backdated payment on 2026-03-31 (2 days after 03-29 -> fine 2000): FY2025-26 receipt!
    const prevBack = await request(app).post('/api/v1/payments/offline/preview').set('Authorization', `Bearer ${adminToken}`).send({
      studentId: String(student._id), amount: 5000, paidDate: '2026-03-31',
    });
    expect(prevBack.body.data.preview.totalFineAllocated).toBe(2000);
    expect(prevBack.body.data.preview.totalPrincipalAllocated).toBe(3000);

    const pay1 = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-fy25-0001').send({
      studentId: String(student._id), amount: 5000, method: 'cash', paidDate: '2026-03-31',
      expectedAllocationToken: prevBack.body.data.preview.allocationToken,
    });
    expect(pay1.status).toBe(201);
    expect(pay1.body.data.payment.receiptNo).toBe('LN-FY2025-26-0001');

    // Addition #4: same key + same details -> 200 duplicate: true
    const dupOk = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-fy25-0001').send({
      studentId: String(student._id), amount: 5000, method: 'cash', paidDate: '2026-03-31',
    });
    expect(dupOk.status).toBe(200);
    expect(dupOk.body.data.duplicate).toBe(true);

    // Addition #4: same key + DIFFERENT amount -> 409 IDEMPOTENCY_KEY_REUSED!
    const dupBad = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-fy25-0001').send({
      studentId: String(student._id), amount: 6000, method: 'cash', paidDate: '2026-03-31',
    });
    expect(dupBad.status).toBe(409);
    expect(dupBad.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Addition #2: backdating earlier than 2026-03-31 on inst #1 refused!
    const tooEarly = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-early-0001').send({
      studentId: String(student._id), amount: 1000, method: 'cash', paidDate: '2026-03-30',
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.error.code).toBe('PAYMENT_BACKDATED_BEFORE_LATEST');

    // Addition #3: stale allocationToken returns 409 ALLOCATION_CHANGED with fresh preview!
    const stalePrev = await request(app).post('/api/v1/payments/offline/preview').set('Authorization', `Bearer ${adminToken}`).send({
      studentId: String(student._id), amount: 1000, paidDate: '2026-04-01',
    });
    // Record a different payment in between to shift balances
    await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-mid-0001').send({
      studentId: String(student._id), amount: 1000, method: 'bank', paidDate: '2026-04-01',
    });
    const staleSave = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-stale-0001').send({
      studentId: String(student._id), amount: 1000, method: 'cash', paidDate: '2026-04-01',
      expectedAllocationToken: stalePrev.body.data.preview.allocationToken,
    });
    expect(staleSave.status).toBe(409);
    expect(staleSave.body.error.code).toBe('ALLOCATION_CHANGED');
    expect(staleSave.body.error.fields.preview).toBeTruthy();

    // FY2026-27 receipt series starts at 0001 on 2026-04-01!
    const fy26 = await Payment.findOne({ idempotencyKey: 'idem-mid-0001' }).lean();
    expect(fy26.receiptNo).toBe('LN-FY2026-27-0001');

    // Concurrent two-admin race trying to overpay: only ONE wins (feeLockSeq!)
    const inv1 = await Invoice.findOne({ enrollmentId: enr._id, instalmentNo: 1 }).lean();
    const racePreview = await request(app).post('/api/v1/payments/offline/preview').set('Authorization', `Bearer ${adminToken}`).send({
      studentId: String(student._id), amount: 100, paidDate: '2026-04-01', invoiceIds: [String(inv1._id)],
    });
    const raceAmt = racePreview.body.data.preview.maxPayable;
    const [r1, r2] = await Promise.all([
      request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-race-a-001').send({
        studentId: String(student._id), amount: raceAmt, method: 'cash', paidDate: '2026-04-01', invoiceIds: [String(inv1._id)],
      }),
      request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-race-b-001').send({
        studentId: String(student._id), amount: raceAmt, method: 'upi', paidDate: '2026-04-01', invoiceIds: [String(inv1._id)],
      }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 400]);

    // Overpayment check
    expect((await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-over-001').send({
      studentId: String(student._id), amount: 9999999, method: 'cash',
    })).status).toBe(400);

    // Addition #11: fee_paid notice sent to student & parent
    expect(await Notification.countDocuments({ userId: student._id, type: 'fee_paid' })).toBeGreaterThanOrEqual(2);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'fee_paid' })).toBeGreaterThanOrEqual(2);
  });

  it('handles reversals, closedAtPaidAmount (#1), transfer/withdraw fee-impact (#5/#6), defaulters incl. inactive (#8), role privacy & teacher 403', async () => {
    const course = await Course.create({ name: 'Class 10', stream: 'General' });
    const bOld = await Batch.create({ courseId: course._id, name: 'Old', academicYear: '2026-27', capacity: 10 });
    const bNew = await Batch.create({ courseId: course._id, name: 'New', academicYear: '2026-27', capacity: 10 });

    const teacher = await makeUser({ username: `${PREFIX}teach`, role: 'teacher' });
    const parent = await makeUser({ username: `${PREFIX}par`, role: 'parent' });
    const student = await makeUser({ username: `${PREFIX}st`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const otherParent = await makeUser({ username: `${PREFIX}opar`, role: 'parent' });
    const inactiveDef = await makeUser({ username: `${PREFIX}inact`, role: 'student', status: 'inactive' });

    const enrOld = await Enrollment.create({ studentId: student._id, batchId: bOld._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Batch.updateOne({ _id: bOld._id }, { $set: { activeCount: 1 } });

    const plan = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(bOld._id), name: '3 Part', total: 30000, lateFinePerDay: 500, maxFine: 0,
      instalments: [
        { no: 1, label: 'Overdue Inst', amount: 10000, dueDate: '2026-06-01' }, // Overdue on 06-10
        { no: 2, label: 'Future Part', amount: 10000, dueDate: '2026-07-01' },  // Future, will be part-paid
        { no: 3, label: 'Future Unpaid', amount: 10000, dueDate: '2026-08-01' }, // Future, unpaid
      ],
    })).body.data.feePlan;
    await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrOld._id), feePlanId: plan.id });

    // Inactive student with overdue invoice shows in defaulters clearly marked (#8)!
    const enrInact = await Enrollment.create({ studentId: inactiveDef._id, batchId: bOld._id, academicYear: '2026-27', status: 'left', from: '2026-06-01' });
    await Invoice.create({ studentId: inactiveDef._id, enrollmentId: enrInact._id, planId: plan.id, instalmentNo: 1, amount: 5000, dueDate: '2026-06-01', lateFinePerDay: 500, status: 'pending' });

    const defs = await request(app).get('/api/v1/invoices/defaulters').set('Authorization', `Bearer ${adminToken}`);
    const inactRow = defs.body.data.defaulters.find((d) => d.studentId === String(inactiveDef._id));
    expect(inactRow).toBeTruthy();
    expect(inactRow.studentStatus).toBe('inactive');

    // Part-pay future instalment #2 directly
    const inv2 = await Invoice.findOne({ enrollmentId: enrOld._id, instalmentNo: 2 }).lean();
    const pPart = await request(app).post('/api/v1/payments/offline').set('Authorization', `Bearer ${adminToken}`).set('Idempotency-Key', 'idem-part-fut-1').send({
      studentId: String(student._id), amount: 4000, method: 'cash', invoiceIds: [String(inv2._id)],
    });
    expect(pPart.status).toBe(201);

    // Plan change BLOCKED once money is paid!
    const pAlt = (await request(app).post('/api/v1/fee-plans').set('Authorization', `Bearer ${adminToken}`).send({
      batchId: String(bOld._id), name: 'Alt', total: 30000,
      instalments: [{ no: 1, label: 'All', amount: 30000, dueDate: '2026-07-01' }],
    })).body.data.feePlan;
    expect((await request(app).post('/api/v1/invoices/generate').set('Authorization', `Bearer ${adminToken}`).send({ enrollmentId: String(enrOld._id), feePlanId: pAlt.id })).status).toBe(409);

    // Addition #6: fee-impact preview before transfer!
    const impact = await request(app).get(`/api/v1/enrollments/${enrOld._id}/fee-impact?date=2026-06-10`).set('Authorization', `Bearer ${adminToken}`);
    expect(impact.status).toBe(200);
    expect(impact.body.data.impact.toKeepOverdue).toHaveLength(1);
    expect(impact.body.data.impact.toCloseAtPaid).toHaveLength(1);
    expect(impact.body.data.impact.toCancel).toHaveLength(1);
    expect(impact.body.data.impact.totalAlreadyPaid).toBe(4000);

    // Transfer executes fee transitions inside same transaction with feeLockSeq (#5)
    const mv = await request(app).post(`/api/v1/enrollments/${enrOld._id}/move`).set('Authorization', `Bearer ${adminToken}`).send({
      mode: 'transfer', targetBatchId: String(bNew._id), date: '2026-06-10',
    });
    expect(mv.status).toBe(200);
    expect((await Invoice.findOne({ enrollmentId: enrOld._id, instalmentNo: 1 }).lean()).status).toBe('pending');
    expect((await Invoice.findOne({ enrollmentId: enrOld._id, instalmentNo: 2 }).lean()).closedAtPaidAmount).toBe(true);
    expect((await Invoice.findOne({ enrollmentId: enrOld._id, instalmentNo: 3 }).lean()).status).toBe('cancelled');

    // Addition #1: reversing payment on closedAtPaidAmount cancels it (paid -> 0) and NEVER reopens future fee!
    const [rev1, rev2] = await Promise.all([
      request(app).post(`/api/v1/payments/${pPart.body.data.payment.id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Cheque bounced' }),
      request(app).post(`/api/v1/payments/${pPart.body.data.payment.id}/reverse`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'Duplicate click' }),
    ]);
    expect([rev1.status, rev2.status].sort()).toEqual([201, 409]); // Cannot reverse twice!
    const inv2After = await Invoice.findById(inv2._id).lean();
    expect(inv2After.status).toBe('cancelled');
    expect(inv2After.paidAmount).toBe(0);

    // Addition #11: fee_reversed notice sent to student & parent
    expect(await Notification.countDocuments({ userId: student._id, type: 'fee_reversed' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'fee_reversed' })).toBe(1);

    // Access control: teacher gets 403 on EVERY fee endpoint!
    const tTok = await login(app, teacher.username);
    const sTok = await login(app, student.username);
    const pTok = await login(app, parent.username);
    const opTok = await login(app, otherParent.username);

    expect((await request(app).get('/api/v1/fee-plans').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/invoices').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/invoices/defaulters').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/invoices/not-billed').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/payments').set('Authorization', `Bearer ${tTok}`)).status).toBe(403);

    // Student & parent see earlier-batch overdue dues; unrelated parent gets 403!
    const sInvs = await request(app).get('/api/v1/invoices').set('Authorization', `Bearer ${sTok}`);
    expect(sInvs.status).toBe(200);
    expect(sInvs.body.data.invoices.some((i) => i.batchName === 'Old' && i.displayStatus === 'overdue')).toBe(true);
    const pInvs = await request(app).get('/api/v1/invoices').set('Authorization', `Bearer ${pTok}`);
    expect(pInvs.status).toBe(200);
    expect((await request(app).get(`/api/v1/invoices?studentId=${student._id}`).set('Authorization', `Bearer ${opTok}`)).status).toBe(403);

    // Activity logs recorded for fee actions
    expect(await ActivityLog.countDocuments({ entity: { $in: ['feePlans', 'invoices', 'payments'] } })).toBeGreaterThanOrEqual(4);
  });
});
