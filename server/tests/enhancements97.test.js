import crypto from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const TEST_WEBHOOK_SECRET = 'whsec_test_97_secret_key';
const BACKUP_KEY_HEX = crypto.randomBytes(32).toString('hex');
const WRONG_KEY_HEX = crypto.randomBytes(32).toString('hex');

vi.hoisted(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_97dummykey';
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_97dummysecret';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_97_secret_key';
  process.env.BACKUP_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.BACKUP_ENABLED = 'false';
  process.env.BACKUP_RETENTION_COUNT = '7';
});

import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { signAuthToken } from '../src/middlewares/auth.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { setRazorpayClientOverride } from '../src/services/razorpay.service.js';
import {
  decryptBackupBuffer,
  encryptBackupBuffer,
  runDatabaseBackup,
  setBackupStorageAdapterOverride,
} from '../src/services/backup.service.js';
import {
  cleanupOrphanedStudyUploads,
  setStudyFileAdapterOverride,
} from '../src/services/studyFiles.service.js';
import { runStartupCatchUp, getDailyCatchUpJobs } from '../src/jobs/startupCatchUp.js';
import { buildFeeReport, feeReportToCsv } from '../src/services/feeReports.service.js';
import { generateReceiptPdfForPayment } from '../src/modules/payments/paymentsOnline.service.js';
import {
  assertSafeRestoreTarget,
  restoreBackupToEmptyDb,
} from '../scripts/restoreBackup.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { FeePlan } from '../src/models/FeePlan.js';
import { Invoice } from '../src/models/Invoice.js';
import { Payment } from '../src/models/Payment.js';
import { Refund } from '../src/models/Refund.js';
import { Backup } from '../src/models/Backup.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Counter } from '../src/models/Counter.js';

const app = createApp({
  clientUrl: 'http://localhost:5173',
  enableRateLimit: false,
  enableAuthRateLimit: false,
  enablePublicRateLimit: false,
});

function signWebhook(bodyObj) {
  const secret = getEnv().RAZORPAY_WEBHOOK_SECRET || TEST_WEBHOOK_SECRET;
  const raw = JSON.stringify(bodyObj);
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return { raw, sig };
}

async function clearCollections() {
  await Promise.all([
    User.deleteMany({}),
    Course.deleteMany({}),
    Batch.deleteMany({}),
    Enrollment.deleteMany({}),
    FeePlan.deleteMany({}),
    Invoice.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    Backup.deleteMany({}),
    Notification.deleteMany({}),
    ActivityLog.deleteMany({}),
    Counter.deleteMany({}),
  ]);
}

async function seedActorsAndPayment({
  amount = 150000,
  allocatedAmount = 100000,
  unallocatedAmount = 50000,
  unallocatedStatus = 'pending_review',
  closedAtPaidAmount = false,
  dueDate = '2026-06-01',
  method = 'razorpay',
} = {}) {
  const rand = () => Math.random().toString(36).slice(2, 7);
  const [admin, accountant, teacher, parent, student] = await Promise.all([
    User.create({
      name: 'Admin 97',
      username: `admin97_${rand()}`,
      passwordHash: 'hash',
      role: 'admin',
      status: 'active',
      mustChangePassword: false,
    }),
    User.create({
      name: 'Accountant 97',
      username: `acc97_${rand()}`,
      passwordHash: 'hash',
      role: 'accountant',
      status: 'active',
      mustChangePassword: false,
    }),
    User.create({
      name: 'Teacher 97',
      username: `tch97_${rand()}`,
      passwordHash: 'hash',
      role: 'teacher',
      status: 'active',
      mustChangePassword: false,
    }),
    User.create({
      name: 'Parent 97',
      username: `par97_${rand()}`,
      passwordHash: 'hash',
      role: 'parent',
      status: 'active',
      mustChangePassword: false,
    }),
    User.create({
      name: 'Student 97',
      username: `ln2026-${Math.floor(1000 + Math.random() * 8999)}`,
      passwordHash: 'hash',
      role: 'student',
      status: 'active',
      mustChangePassword: false,
      studentProfile: {
        admissionNo: `ADM97-${Math.floor(1000 + Math.random() * 8999)}`,
        parentIds: [],
      },
    }),
  ]);
  await User.updateOne(
    { _id: student._id },
    { $set: { 'studentProfile.parentIds': [parent._id] } }
  );

  const course = await Course.create({
    name: `Course97_${rand()}`,
    medium: 'English',
    status: 'active',
  });
  const batch = await Batch.create({
    name: 'Batch 97A',
    courseId: course._id,
    academicYear: '2026-27',
    capacity: 30,
    activeCount: 1,
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    status: 'active',
  });
  const enr = await Enrollment.create({
    studentId: student._id,
    batchId: batch._id,
    courseId: course._id,
    academicYear: '2026-27',
    from: '2026-04-01',
    status: 'active',
  });
  const plan = await FeePlan.create({
    batchId: batch._id,
    name: 'Standard 97',
    total: allocatedAmount,
    lateFinePerDay: 500, // ₹5/day
    maxFine: 50000,
    instalments: [{ no: 1, label: 'Term 1', amount: allocatedAmount, dueDate }],
    status: 'active',
  });
  const invoice = await Invoice.create({
    studentId: student._id,
    enrollmentId: enr._id,
    planId: plan._id,
    instalmentNo: 1,
    label: 'Term 1',
    amount: allocatedAmount,
    discount: 0,
    lateFinePerDay: 500, // ₹5/day
    maxFine: 50000,
    paidAmount: allocatedAmount,
    fine: 0,
    finePaid: 0,
    fineWaived: 0,
    dueDate,
    principalClearedDate: dueDate,
    closedAtPaidAmount,
    status: 'paid',
  });

  const payDoc = await Payment.create({
    studentId: student._id,
    allocations: allocatedAmount > 0 ? [{ invoiceId: invoice._id, amount: allocatedAmount, fine: 0 }] : [],
    kind: 'payment',
    amount,
    method,
    status: 'success',
    orderId: method === 'razorpay' ? `order_test_${rand()}${rand()}` : undefined,
    paymentId: method === 'razorpay' ? `pay_test_${rand()}${rand()}` : undefined,
    receiptNo: `LN-2026-27-${Math.floor(10000 + Math.random() * 89999)}`,
    unallocatedAmount,
    unallocatedStatus: unallocatedAmount > 0 ? unallocatedStatus : 'none',
    paidAt: new Date('2026-06-01T06:00:00Z'),
    paidDate: '2026-06-01',
    recordedBy: admin._id,
  });

  return { admin, accountant, teacher, parent, student, course, batch, enr, plan, invoice, payment: payDoc };
}

function makeInMemoryBackupStore() {
  const objects = new Map();
  const deleted = [];
  const adapter = {
    async uploadRaw({ buffer, fullPublicId }) {
      objects.set(fullPublicId, {
        buffer: Buffer.from(buffer),
        created_at: new Date().toISOString(),
        bytes: buffer.length,
      });
      return { publicId: fullPublicId, bytes: buffer.length };
    },
    async deleteRaw(publicId) {
      deleted.push(publicId);
      objects.delete(publicId);
    },
    async listRaw(prefix) {
      const out = [];
      for (const [pid, meta] of objects.entries()) {
        if (pid.startsWith(prefix)) {
          out.push({ public_id: pid, created_at: meta.created_at, bytes: meta.bytes });
        }
      }
      return out;
    },
    async downloadRaw(publicId) {
      const entry = objects.get(publicId);
      if (!entry) throw new Error(`Missing object: ${publicId}`);
      return Buffer.from(entry.buffer);
    },
  };
  return { objects, deleted, adapter };
}

describe('Prompt 9.7 — FE10 Razorpay Refunds & Encrypted Database Backups', () => {
  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
  });

  beforeEach(async () => {
    await clearCollections();
    setClock(new Date('2026-06-11T05:00:00Z')); // 10:30 IST, 10 days after dueDate 2026-06-01
    setRazorpayClientOverride(null);
    setBackupStorageAdapterOverride(null);
    setStudyFileAdapterOverride(null);
  });

  afterAll(async () => {
    resetClock();
    setRazorpayClientOverride(null);
    setBackupStorageAdapterOverride(null);
    setStudyFileAdapterOverride(null);
    await clearCollections();
    await disconnectDB();
  });

  it('denies accountant, teacher, student, and parent on all refund and backup routes', async () => {
    const { accountant, teacher, student, parent, payment } = await seedActorsAndPayment();
    const fakeId = String(new mongoose.Types.ObjectId());

    for (const user of [accountant, teacher, student, parent]) {
      const tok = signAuthToken(user);
      const r1 = await request(app)
        .post(`/api/v1/payments/${payment._id}/refund`)
        .set('Authorization', `Bearer ${tok}`)
        .set('Idempotency-Key', `idem_deny_${user.role}_1`)
        .send({ amount: 10000, scope: 'allocated', reason: 'Denied test' });
      expect(r1.status).toBe(403);

      const r2 = await request(app)
        .get(`/api/v1/payments/${payment._id}/refunds`)
        .set('Authorization', `Bearer ${tok}`);
      expect(r2.status).toBe(403);

      const r3 = await request(app).get('/api/v1/refunds').set('Authorization', `Bearer ${tok}`);
      expect(r3.status).toBe(403);

      const r4 = await request(app)
        .post(`/api/v1/refunds/${fakeId}/check-status`)
        .set('Authorization', `Bearer ${tok}`);
      expect(r4.status).toBe(403);

      const r5 = await request(app).get('/api/v1/backups').set('Authorization', `Bearer ${tok}`);
      expect(r5.status).toBe(403);

      const r6 = await request(app)
        .post('/api/v1/backups/run')
        .set('Authorization', `Bearer ${tok}`);
      expect(r6.status).toBe(403);
    }
  });

  it('separates gateway and manual excess refunds, caps each scope independently, and blocks double-refunding', async () => {
    const { admin, payment } = await seedActorsAndPayment({
      amount: 150000, // ₹1500
      allocatedAmount: 100000, // ₹1000
      unallocatedAmount: 50000, // ₹500 excess
    });
    const tok = signAuthToken(admin);
    let seq = 1;
    setRazorpayClientOverride({
      payments: {
        refund: async (_pid, opts) => ({
          id: `rfnd_test_${seq++}`,
          payment_id: payment.paymentId,
          amount: opts.amount,
          status: 'processed',
          receipt: opts.receipt,
        }),
      },
    });

    // 1. Partial gateway excess refund: ₹200 of ₹500 excess
    const part = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${tok}`)
      .set('Idempotency-Key', 'idem_excess_part_1')
      .send({ amount: 20000, scope: 'unallocated_only', reason: 'Partial excess refund' });
    expect(part.status).toBe(201);
    expect(part.body.data.refund.status).toBe('processed');

    // Manual unallocatedStatus must stay pending_review — NOT overwritten!
    const pAfterPart = await Payment.findById(payment._id).lean();
    expect(pAfterPart.unallocatedStatus).toBe('pending_review');
    expect(pAfterPart.unallocatedGatewayRefunded).toBe(20000);

    // 2. Trying ₹350 excess exceeds remaining ₹300 cap!
    const overExcess = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${tok}`)
      .set('Idempotency-Key', 'idem_excess_over_1')
      .send({ amount: 35000, scope: 'unallocated_only', reason: 'Too much excess' });
    expect(overExcess.status).toBe(409);
    expect(overExcess.body.error.code).toBe('REFUND_EXCEEDS_CAP');

    // 3. Manual resolve-unallocated marks the remaining ₹300 refunded
    const manual = await request(app)
      .post(`/api/v1/payments/${payment._id}/resolve-unallocated`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ action: 'refund', refundRef: 'BANK-REF-123', note: 'Remaining ₹300 refunded manually' });
    expect(manual.status).toBe(200);
    const pAfterManual = await Payment.findById(payment._id).lean();
    expect(pAfterManual.unallocatedStatus).toBe('refunded');
    expect(pAfterManual.unallocatedManualRefunded).toBe(30000);

    // 4. Excess is now 0, so another excess refund is rejected
    const excessDone = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${tok}`)
      .set('Idempotency-Key', 'idem_excess_done_1')
      .send({ amount: 10000, scope: 'unallocated_only', reason: 'Should fail' });
    expect(excessDone.status).toBe(409);

    // 5. Allocated scope still has FULL ₹1000 available (never double-subtracted!)
    const detail = await request(app)
      .get(`/api/v1/payments/${payment._id}/refunds`)
      .set('Authorization', `Bearer ${tok}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.summary.remainingExcess).toBe(0);
    expect(detail.body.data.summary.remainingAllocated).toBe(100000);
    expect(detail.body.data.summary.manualExcessRefunded).toBe(30000);
    expect(detail.body.data.summary.unallocatedGatewayRefunded).toBe(20000);

    // Full excess refund blocks manual resolve on a second payment
    const second = await seedActorsAndPayment({
      amount: 120000,
      allocatedAmount: 100000,
      unallocatedAmount: 20000,
    });
    const fullExcess = await request(app)
      .post(`/api/v1/payments/${second.payment._id}/refund`)
      .set('Authorization', `Bearer ${signAuthToken(second.admin)}`)
      .set('Idempotency-Key', 'idem_full_excess_1')
      .send({ amount: 20000, scope: 'unallocated_only', reason: 'Full excess gateway refund' });
    expect(fullExcess.status).toBe(201);
    const blockedManual = await request(app)
      .post(`/api/v1/payments/${second.payment._id}/resolve-unallocated`)
      .set('Authorization', `Bearer ${signAuthToken(second.admin)}`)
      .send({ action: 'refund', refundRef: 'DUP-1', note: 'Should be blocked' });
    expect(blockedManual.status).toBe(409);
    expect(blockedManual.body.error.code).toBe('EXCESS_ALREADY_GATEWAY_REFUNDED');
  });

  it('prevents concurrent double-refund, previews live invoice+fine impact, respects closedAtPaidAmount, and updates receipt PDF + reports', async () => {
    const { admin, parent, student, invoice, payment } = await seedActorsAndPayment({
      amount: 100000,
      allocatedAmount: 100000,
      unallocatedAmount: 0,
      dueDate: '2026-06-01',
    });
    const tok = signAuthToken(admin);

    // Preview shows invoice becomes partial with 10 days late fine (₹50 = 5000 paise)
    const previewRes = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund/preview`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ amount: 60000, scope: 'allocated' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.preview.affectedInvoices).toHaveLength(1);
    expect(previewRes.body.data.preview.affectedInvoices[0].becomesDue).toBe(true);
    expect(previewRes.body.data.preview.affectedInvoices[0].fineDueAfter).toBe(5000);

    // Race two concurrent ₹600 refund requests (total ₹1200 > ₹1000): ONLY one succeeds!
    setRazorpayClientOverride({
      payments: {
        refund: async (_pid, opts) => ({
          id: `rfnd_race_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          payment_id: payment.paymentId,
          amount: opts.amount,
          status: 'processed',
          receipt: opts.receipt,
        }),
      },
    });
    const [resA, resB] = await Promise.all([
      request(app)
        .post(`/api/v1/payments/${payment._id}/refund`)
        .set('Authorization', `Bearer ${tok}`)
        .set('Idempotency-Key', 'idem_race_key_AAA')
        .send({ amount: 60000, scope: 'allocated', reason: 'Race A' }),
      request(app)
        .post(`/api/v1/payments/${payment._id}/refund`)
        .set('Authorization', `Bearer ${tok}`)
        .set('Idempotency-Key', 'idem_race_key_BBB')
        .send({ amount: 60000, scope: 'allocated', reason: 'Race B' }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winnerKey = resA.status === 201 ? 'idem_race_key_AAA' : 'idem_race_key_BBB';

    // Invoice updated live (₹400 paid, ₹600 principal due, ₹50 fine due)
    const invAfter = await Invoice.findById(invoice._id).lean();
    expect(invAfter.paidAmount).toBe(40000);
    expect(invAfter.status).toBe('partial');

    // Student & parent received processed refund notification
    const notices = await Notification.find({ type: 'fee_refund_processed' }).lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual(
      [String(student._id), String(parent._id)].sort()
    );

    // Bookkeeping reversal blocked while processed refund exists
    const revBlocked = await request(app)
      .post(`/api/v1/payments/${payment._id}/reverse`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ reason: 'Should fail due to refund' });
    expect(revBlocked.status).toBe(409);
    expect(revBlocked.body.error.code).toBe('REVERSAL_BLOCKED_REFUND_EXISTS');

    // Idempotency key reused with DIFFERENT amount -> 409
    const idemClash = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${tok}`)
      .set('Idempotency-Key', winnerKey)
      .send({ amount: 20000, scope: 'allocated', reason: 'Different payload' });
    expect(idemClash.status).toBe(409);

    // Receipt PDF renders valid PDF buffer with refund data
    const pdf = await generateReceiptPdfForPayment({ actor: admin, paymentId: payment._id });
    expect(pdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Fee report lists processed refund on processedDate (2026-06-11), separate from reversals
    const rep = await buildFeeReport({ view: 'daily' });
    expect(rep.totals.grossCollected).toBe(100000);
    expect(rep.totals.reversedAmount).toBe(0);
    expect(rep.totals.refundedAmount).toBe(60000);
    expect(rep.totals.netCollected).toBe(40000);
    const csv = feeReportToCsv(rep);
    expect(csv).toContain('Refunded (INR)');
    expect(csv).toContain('600.00');

    // Closed future invoice does NOT reopen future fee on partial refund
    const closed = await seedActorsAndPayment({
      amount: 100000,
      allocatedAmount: 100000,
      unallocatedAmount: 0,
      closedAtPaidAmount: true,
    });
    const closedRes = await request(app)
      .post(`/api/v1/payments/${closed.payment._id}/refund`)
      .set('Authorization', `Bearer ${signAuthToken(closed.admin)}`)
      .set('Idempotency-Key', 'idem_closed_inv_1')
      .send({ amount: 40000, scope: 'allocated', reason: 'Partial refund on closed future invoice' });
    expect(closedRes.status).toBe(201);
    const closedInv = await Invoice.findById(closed.invoice._id).lean();
    expect(closedInv.status).toBe('paid');
    expect(closedInv.paidAmount).toBe(60000);
    expect(closedInv.discount).toBe(40000);
  });

  it('handles timeout without blind retry, allows mark-failed only after wait+check, recovers processed-after-failed once, and flags dashboard refunds', async () => {
    const { admin, payment, invoice } = await seedActorsAndPayment({
      amount: 100000,
      allocatedAmount: 100000,
      unallocatedAmount: 0,
    });
    const tok = signAuthToken(admin);
    let refundCalls = 0;

    setRazorpayClientOverride({
      payments: {
        refund: async () => {
          refundCalls += 1;
          const err = new Error('Gateway timeout');
          err.statusCode = 504;
          throw err;
        },
        fetchMultipleRefund: async () => ({ items: [] }),
      },
    });

    // Timeout returns 202, stays pending, holds reservation, NEVER retries!
    const init = await request(app)
      .post(`/api/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${tok}`)
      .set('Idempotency-Key', 'idem_timeout_test_1')
      .send({ amount: 50000, scope: 'allocated', reason: 'Timeout case' });
    expect(init.status).toBe(202);
    expect(init.body.data.uncertain).toBe(true);
    expect(refundCalls).toBe(1);
    const refundId = init.body.data.refund.id;

    // Invoice NOT modified while pending
    expect((await Invoice.findById(invoice._id).lean()).paidAmount).toBe(100000);

    // mark-failed rejected before Check status
    const failNoCheck = await request(app)
      .post(`/api/v1/refunds/${refundId}/mark-failed`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ confirm: true, reason: 'No check yet' });
    expect(failNoCheck.status).toBe(409);
    expect(failNoCheck.body.error.code).toBe('STATUS_CHECK_REQUIRED');

    // Check status finds nothing
    const chk = await request(app)
      .post(`/api/v1/refunds/${refundId}/check-status`)
      .set('Authorization', `Bearer ${tok}`);
    expect(chk.status).toBe(200);
    expect(chk.body.data.found).toBe(false);

    // mark-failed rejected inside 15-min waiting period
    const failTooSoon = await request(app)
      .post(`/api/v1/refunds/${refundId}/mark-failed`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ confirm: true, reason: 'Too early' });
    expect(failTooSoon.status).toBe(409);
    expect(failTooSoon.body.error.code).toBe('WAITING_PERIOD_ACTIVE');

    // Advance clock 16 min -> mark-failed succeeds and releases pending hold
    setClock(new Date('2026-06-11T05:16:00Z'));
    const failOk = await request(app)
      .post(`/api/v1/refunds/${refundId}/mark-failed`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ confirm: true, reason: 'Confirmed absent on Razorpay after 15m' });
    expect(failOk.status).toBe(200);
    expect(failOk.body.data.refund.status).toBe('failed');
    expect((await Payment.findById(payment._id).lean()).refundPendingAmount).toBe(0);

    // Requirement #4: Later Razorpay webhook confirms PROCESSED -> MUST apply ONCE even after failed!
    const procPayload = {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_late_processed_1',
            payment_id: payment.paymentId,
            amount: 50000,
            status: 'processed',
            receipt: init.body.data.refund.receiptTag,
          },
        },
      },
    };
    const wh1 = signWebhook(procPayload);
    const wRes1 = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', wh1.sig)
      .set('X-Razorpay-Event-Id', 'evt_proc_1')
      .send(wh1.raw);
    if (wRes1.status !== 200) throw new Error(`Webhook failed: ${wRes1.status} ${JSON.stringify(wRes1.body)}`);
    expect(wRes1.status).toBe(200);
    expect(wRes1.body.data.recoveredFromFailed).toBe(true);

    const pAfterRec = await Payment.findById(payment._id).lean();
    expect(pAfterRec.refundedAmount).toBe(50000);
    expect(pAfterRec.refundPendingAmount).toBe(0);
    expect((await Invoice.findById(invoice._id).lean()).paidAmount).toBe(50000);

    // Duplicate webhook & out-of-order failed webhook do NOT double-apply or downgrade
    const wDup = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', wh1.sig)
      .set('X-Razorpay-Event-Id', 'evt_proc_1')
      .send(wh1.raw);
    expect(wDup.status).toBe(200);
    expect((await Payment.findById(payment._id).lean()).refundedAmount).toBe(50000);

    const failWh = signWebhook({
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_late_processed_1',
            payment_id: payment.paymentId,
            amount: 50000,
            status: 'failed',
          },
        },
      },
    });
    const wFailLate = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', failWh.sig)
      .set('X-Razorpay-Event-Id', 'evt_fail_late')
      .send(failWh.raw);
    expect(wFailLate.status).toBe(200);
    expect((await Refund.findById(refundId).lean()).status).toBe('processed');

    // Requirement #6: Dashboard refund on one of our payments is FLAGGED to admin (not ignored!)
    const dashWh = signWebhook({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_dashboard_99',
            payment_id: payment.paymentId,
            amount: 10000,
            status: 'processed',
          },
        },
      },
    });
    const wDash = await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', dashWh.sig)
      .set('X-Razorpay-Event-Id', 'evt_dash_99')
      .send(dashWh.raw);
    expect(wDash.status).toBe(200);
    expect(wDash.body.data.flaggedDashboardRefund).toBe(true);

    const dashDoc = await Refund.findOne({ razorpayRefundId: 'rfnd_dashboard_99' }).lean();
    expect(dashDoc.origin).toBe('dashboard');
    expect(dashDoc.needsManualReconcile).toBe(true);
    expect(await Notification.exists({ type: 'fee_refund_dashboard' })).toBeTruthy();

    // Dashboard refund reduces safe cap so admin cannot double-refund
    const listAfterDash = await request(app)
      .get(`/api/v1/payments/${payment._id}/refunds`)
      .set('Authorization', `Bearer ${tok}`);
    expect(listAfterDash.body.data.summary.dashboardExternalAmount).toBe(10000);
    expect(listAfterDash.body.data.summary.safeOverallCap).toBe(40000);
  });

  it('encrypts/chunks backups, rejects wrong key & tampering, prunes to retention, skips in orphan cleanup, and restores into empty DB from Cloudinary manifest only', async () => {
    await seedActorsAndPayment({ amount: 50000, allocatedAmount: 50000, unallocatedAmount: 0 });
    const store = makeInMemoryBackupStore();
    setBackupStorageAdapterOverride(store.adapter);

    // Wrong key & tamper checks on AES-256-GCM helper
    const keyBuf = Buffer.from(BACKUP_KEY_HEX, 'hex');
    const wrongBuf = Buffer.from(WRONG_KEY_HEX, 'hex');
    const enc = encryptBackupBuffer(Buffer.from('learnnest-secret-payload'), keyBuf);
    expect(() => decryptBackupBuffer(enc, wrongBuf)).toThrow();
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptBackupBuffer(tampered, keyBuf)).toThrow();

    // Chunked backup with tiny chunk size so multiple part_XXX.enc files + manifest.enc are produced
    const first = await runDatabaseBackup({
      trigger: 'manual',
      forceRun: true,
      chunkPlainBytes: 400,
      keyHexOverride: BACKUP_KEY_HEX,
    });
    expect(first.backup.status).toBe('success');
    expect(first.backup.snapshotMode).toBeTruthy();
    expect(first.backup.chunkCount).toBeGreaterThanOrEqual(2);
    expect([...store.objects.keys()].some((k) => k.endsWith('/manifest.enc'))).toBe(true);

    // Orphan cleanup NEVER deletes backup objects even if old & unreferenced
    setStudyFileAdapterOverride({
      listResources: async ({ prefix }) => [
        {
          public_id: `${prefix}backups/bk_old/part_001.enc`,
          created_at: '2020-01-01T00:00:00Z',
        },
      ],
      deleteFile: async () => {
        throw new Error('Must never delete backup file!');
      },
    });
    const orphanRes = await cleanupOrphanedStudyUploads({
      referencedPublicIds: new Set(),
      nowMs: Date.now(),
    });
    expect(orphanRes.deletedCount).toBe(0);

    // Retention keeps last 2 when retentionCount=2
    await runDatabaseBackup({ trigger: 'manual', forceRun: true, retentionCount: 2, keyHexOverride: BACKUP_KEY_HEX });
    await runDatabaseBackup({ trigger: 'manual', forceRun: true, retentionCount: 2, keyHexOverride: BACKUP_KEY_HEX });
    const successes = await Backup.countDocuments({ status: 'success' });
    const pruned = await Backup.countDocuments({ status: 'pruned' });
    expect(successes).toBe(2);
    expect(pruned).toBe(1);

    // Mid-upload failure cleans up partial chunks and records status='failed'
    const failStore = makeInMemoryBackupStore();
    let upCount = 0;
    setBackupStorageAdapterOverride({
      ...failStore.adapter,
      async uploadRaw(args) {
        upCount += 1;
        if (upCount === 2) throw new Error('Simulated Cloudinary outage');
        return failStore.adapter.uploadRaw(args);
      },
    });
    await expect(
      runDatabaseBackup({
        trigger: 'manual',
        forceRun: true,
        chunkPlainBytes: 400,
        keyHexOverride: BACKUP_KEY_HEX,
      })
    ).rejects.toThrow('Simulated Cloudinary outage');
    expect(failStore.deleted.length).toBe(1);
    expect(await Backup.exists({ status: 'failed' })).toBeTruthy();

    // Restore safety refusals (Requirement #8: refuse learnnest, refuse MONGODB_URI db, refuse non-empty db)
    expect(() => assertSafeRestoreTarget('learnnest', getEnv().MONGODB_URI)).toThrow(/REFUSED/i);
    expect(() => assertSafeRestoreTarget('LearnNest', getEnv().MONGODB_URI)).toThrow(/REFUSED/i);
    expect(() => assertSafeRestoreTarget(mongoose.connection.name, getEnv().MONGODB_URI)).toThrow(/REFUSED/i);

    // Requirement #7: Restore from Cloudinary manifest ONLY with backups collection COMPLETELY EMPTY (simulated DB loss)
    setBackupStorageAdapterOverride(store.adapter);
    const expectedUsers = await User.countDocuments();
    const expectedPayments = await Payment.countDocuments();
    const sourceDbName = mongoose.connection.name;
    await Backup.deleteMany({}); // Wipe backups collection — prove zero reliance on source DB!

    const verifyDbName = `learnnest_restore_verify_${Date.now()}`;
    const baseUri = getEnv().MONGODB_URI;
    const m = baseUri.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)\/[^?]*(\?.*)?$/i);
    const verifyUri = `${m[1]}/${verifyDbName}${m[2] || ''}`;
    const verifyConn = await mongoose.createConnection(verifyUri).asPromise();

    try {
      const report = await restoreBackupToEmptyDb({
        targetDbName: verifyDbName,
        targetMongooseDb: verifyConn.db,
        sourceDbName,
        keyHexOverride: BACKUP_KEY_HEX,
        productionUri: getEnv().MONGODB_URI,
      });
      expect(report.allMatched).toBe(true);
      expect(report.objectIdVerified).toBe(true);
      expect(report.dateVerified).toBe(true);
      expect(await verifyConn.db.collection('users').countDocuments()).toBe(expectedUsers);
      expect(await verifyConn.db.collection('payments').countDocuments()).toBe(expectedPayments);

      // Re-running into now NON-EMPTY DB must refuse!
      await expect(
        restoreBackupToEmptyDb({
          targetDbName: verifyDbName,
          targetMongooseDb: verifyConn.db,
          sourceDbName,
          keyHexOverride: BACKUP_KEY_HEX,
          productionUri: getEnv().MONGODB_URI,
        })
      ).rejects.toThrow(/not empty/i);
    } finally {
      await verifyConn.db.dropDatabase();
      await verifyConn.close();
    }
  }, 120000);

  it('catches up dbBackup strictly once per IST day after 03:00 IST via startupCatchUp', async () => {
    const backupJob = getDailyCatchUpJobs().find((j) => j.name === 'dbBackup');
    expect(backupJob).toBeTruthy();

    let runs = 0;
    const mockJobs = [{ ...backupJob, runner: async () => { runs += 1; return { ok: true }; } }];

    // Before 03:00 IST -> skipped
    setClock(new Date('2026-06-11T20:00:00Z')); // 01:30 IST next day (12th)
    const early = await runStartupCatchUp({ jobs: mockJobs });
    expect(early[0].ran).toBe(false);
    expect(early[0].reason).toBe('before_scheduled_time');
    expect(runs).toBe(0);

    // After 03:00 IST -> runs ONCE
    setClock(new Date('2026-06-11T22:00:00Z')); // 03:30 IST (12th)
    const first = await runStartupCatchUp({ jobs: mockJobs });
    expect(first[0].ran).toBe(true);
    expect(runs).toBe(1);

    // Restart same day -> skipped (DB-locked in Counter)
    const second = await runStartupCatchUp({ jobs: mockJobs });
    expect(second[0].ran).toBe(false);
    expect(second[0].reason).toBe('already_ran_today');
    expect(runs).toBe(1);
    expect(await Counter.exists({ key: /^job_run:dbBackup:/ })).toBeTruthy();
  });
});
