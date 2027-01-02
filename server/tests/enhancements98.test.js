import crypto from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_98dummykey';
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_98dummysecret';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_98_secret';
  process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);
  process.env.BACKUP_ENABLED = 'false';
});

import { createApp } from '../src/app.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { getEnv } from '../src/config/env.js';
import { signAuthToken } from '../src/middlewares/auth.js';
import { isAccountantRouteAllowed } from '../src/config/accountantAllowlist.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Doubt } from '../src/models/Doubt.js';
import { SharedDoubt } from '../src/models/SharedDoubt.js';
import { PtmSlot } from '../src/models/PtmSlot.js';
import { StudentIdCard } from '../src/models/StudentIdCard.js';
import { Salary } from '../src/models/Salary.js';
import { Competition } from '../src/models/Competition.js';
import { Lecture } from '../src/models/Lecture.js';
import { Attendance } from '../src/models/Attendance.js';
import { Payment } from '../src/models/Payment.js';
import { Refund } from '../src/models/Refund.js';
import { Backup } from '../src/models/Backup.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { Notification } from '../src/models/Notification.js';
import { Counter } from '../src/models/Counter.js';

const DUMMY_OID = '507f1f77bcf86cd799439011';
const app = createApp({
  clientUrl: 'http://localhost:5173',
  enableRateLimit: false,
  enableAuthRateLimit: false,
  enablePublicRateLimit: false,
});

function collectMountedRoutes(expressApp) {
  const router = expressApp.router || expressApp._router;
  if (!router?.stack) return [];
  const routes = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route?.path) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const p of paths) {
          const full = `${prefix}${p === '/' ? '' : p}`.replace(/:[^/]+/g, DUMMY_OID).replace(/\/+/g, '/');
          for (const [method, enabled] of Object.entries(layer.route.methods || {})) {
            if (enabled && method !== '_all') routes.push({ method: method.toUpperCase(), path: full || '/' });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const seg = typeof layer.rawPath === 'string' ? layer.rawPath : typeof layer.path === 'string' ? layer.path : '';
        walk(layer.handle.stack, `${prefix}${seg}`);
      }
    }
  };
  walk(router.stack, '');
  return routes;
}

async function clearDb() {
  await Promise.all([
    User.deleteMany({}),
    Course.deleteMany({}),
    Subject.deleteMany({}),
    Batch.deleteMany({}),
    Enrollment.deleteMany({}),
    Question.deleteMany({}),
    Test.deleteMany({}),
    Attempt.deleteMany({}),
    Doubt.deleteMany({}),
    SharedDoubt.deleteMany({}),
    PtmSlot.deleteMany({}),
    StudentIdCard.deleteMany({}),
    Salary.deleteMany({}),
    Competition.deleteMany({}),
    Lecture.deleteMany({}),
    Attendance.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    Backup.deleteMany({}),
    ActivityLog.deleteMany({}),
    Notification.deleteMany({}),
    Counter.deleteMany({}),
  ]);
}

async function makeUser(role, suffix, extra = {}) {
  return User.create({
    username: `u98_${role}_${suffix}`,
    name: `${role} ${suffix}`,
    role,
    passwordHash: 'hash',
    status: 'active',
    mustChangePassword: false,
    ...extra,
  });
}

describe('Prompt 9.8 — Final Verification: Bug Fixes, All-Route Security Matrix & Section 9 Cross-User Guards', () => {
  beforeAll(async () => {
    await connectDB(getEnv().MONGODB_URI);
  });

  beforeEach(async () => {
    await clearDb();
    setClock(new Date('2026-07-10T06:00:00Z'));
  });

  afterAll(async () => {
    resetClock();
    await clearDb();
    await disconnectDB();
  });

  it('Bug fix #1: XP leaderboard caps tied names at 10, reports tiedMoreCount, and always returns myEntry', async () => {
    const course = await Course.create({ name: 'C98 XP', medium: 'English', status: 'active' });
    const subject = await Subject.create({ courseId: course._id, name: 'Math', status: 'active', units: [] });
    const batch = await Batch.create({
      name: 'B98 Tie',
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 12,
      startDate: '2026-07-01',
      status: 'active',
    });
    const teacher = await makeUser('teacher', 'xp', { teacherProfile: { subjectIds: [subject._id] } });
    const lec = await Lecture.create({
      batchId: batch._id,
      subjectId: subject._id,
      teacherId: teacher._id,
      date: '2026-07-05',
      startMin: 600,
      endMin: 660,
      startAt: new Date('2026-07-05T04:30:00Z'),
      endAt: new Date('2026-07-05T05:30:00Z'),
      status: 'completed',
      attendanceMarked: true,
    });

    const students = [];
    for (let i = 1; i <= 12; i += 1) {
      const s = await makeUser('student', `tie_${String(i).padStart(2, '0')}`, {
        name: `Tied Student ${String(i).padStart(2, '0')}`,
        studentProfile: { admissionNo: `ADM98-${i}` },
      });
      students.push(s);
      await Enrollment.create({
        studentId: s._id,
        batchId: batch._id,
        academicYear: '2026-27',
        from: '2026-07-01',
        status: 'active',
      });
      // Every single student gets identical confirmed present attendance => all 12 tied at #1!
      await Attendance.create({
        lectureId: lec._id,
        studentId: s._id,
        batchId: batch._id,
        subjectId: subject._id,
        date: '2026-07-05',
        status: 'present',
        confirmed: true,
      });
    }

    const lastStudent = students[11];
    const res = await request(app)
      .get('/api/v1/gamification/me')
      .set('Authorization', `Bearer ${signAuthToken(lastStudent)}`);
    expect(res.status).toBe(200);
    const lb = res.body.data.batchLeaderboard;
    expect(lb.top).toHaveLength(10);
    expect(lb.tiedMoreCount).toBe(2);
    expect(lb.myEntry).toBeTruthy();
    expect(lb.myEntry.rank).toBe(1);
    expect(lb.myEntry.isMe).toBe(true);
    expect(lb.myEntry.xp).toBeGreaterThan(0);
  });

  it('Bug fix #2: questionStats reports real Attempted count + pendingMarking while descriptive marking is pending', async () => {
    const course = await Course.create({ name: 'C98 QS', medium: 'English', status: 'active' });
    const topicId = new mongoose.Types.ObjectId();
    const subject = await Subject.create({
      courseId: course._id,
      name: 'Physics',
      status: 'active',
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'U1', order: 0, status: 'active', topics: [{ _id: topicId, name: 'Motion', order: 0, estimatedClasses: 2, status: 'active' }] }],
    });
    const teacher = await makeUser('teacher', 'qs', { teacherProfile: { subjectIds: [subject._id] } });
    const student = await makeUser('student', 'qs');
    const batch = await Batch.create({
      name: 'B98 QS',
      courseId: course._id,
      academicYear: '2026-27',
      capacity: 30,
      activeCount: 1,
      startDate: '2026-07-01',
      status: 'active',
      teaching: [{ subjectId: subject._id, teacherId: teacher._id }],
    });
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', from: '2026-07-01', status: 'active' });

    const opt1 = new mongoose.Types.ObjectId();
    const opt2 = new mongoose.Types.ObjectId();
    const qSingle = await Question.create({
      subjectId: subject._id,
      topicId,
      type: 'single',
      difficulty: 'easy',
      text: 'SI unit of force?',
      normalizedText: 'si unit of force?',
      options: [{ _id: opt1, text: 'Newton' }, { _id: opt2, text: 'Joule' }],
      correct: [opt1],
      marks: 1,
      approved: true,
      createdBy: teacher._id,
    });
    const qDesc = await Question.create({
      subjectId: subject._id,
      topicId,
      type: 'descriptive',
      difficulty: 'medium',
      text: 'State Newton second law.',
      normalizedText: 'state newton second law.',
      modelAnswer: 'F = ma',
      marks: 4,
      approved: true,
      createdBy: teacher._id,
    });
    const test = await Test.create({
      title: 'T98 Pending Stats',
      kind: 'test',
      batchIds: [batch._id],
      subjectId: subject._id,
      published: true,
      durationMin: 20,
      maxMarks: 5,
      opensAt: new Date('2026-07-08T04:00:00Z'),
      closesAt: new Date('2026-07-09T04:00:00Z'),
      items: [{ questionId: qSingle._id, marks: 1 }, { questionId: qDesc._id, marks: 4 }],
      createdBy: teacher._id,
    });
    await Attempt.create({
      testId: test._id,
      studentId: student._id,
      batchId: batch._id,
      status: 'submitted',
      gradingStatus: 'pending',
      startedAt: new Date('2026-07-08T05:00:00Z'),
      submittedAt: new Date('2026-07-08T05:10:00Z'),
      answers: [
        { questionId: qSingle._id, topicId, selected: [opt1], isCorrect: true, marksAwarded: 1 },
        { questionId: qDesc._id, topicId, textAnswer: 'Force equals mass times acceleration', isCorrect: null, marksAwarded: null },
      ],
    });

    const tTok = signAuthToken(teacher);
    const resPending = await request(app)
      .get(`/api/v1/tests/${test._id}/results`)
      .set('Authorization', `Bearer ${tTok}`);
    expect(resPending.status).toBe(200);
    const qsSingle = resPending.body.data.questionStats.find((q) => q.questionId === String(qSingle._id));
    const qsDesc = resPending.body.data.questionStats.find((q) => q.questionId === String(qDesc._id));

    // Must report real attempted=1 & pendingMarking=1 instead of Attempted: 0!
    expect(qsSingle.attempted).toBe(1);
    expect(qsSingle.pendingMarking).toBe(1);
    expect(qsSingle.correct).toBe(0);
    expect(qsSingle.accuracyPercent).toBeNull();
    expect(qsDesc.attempted).toBe(1);
    expect(qsDesc.pendingMarking).toBe(1);
  });

  it('Security matrix: every mounted route rejects unauthenticated (401), accountant respects strict allowlist, and all Section 9 cross-user accesses fail (403)', async () => {
    const routes = collectMountedRoutes(app);
    expect(routes.length).toBeGreaterThan(80);

    const PUBLIC_ROUTES = new Set([
      'GET /api/v1/health',
      'GET /api/v1/public',
      'POST /api/v1/auth/login',
      'POST /api/v1/auth/forgot-password',
      'POST /api/v1/auth/reset-password',
      'POST /api/v1/payments/webhook',
      'POST /api/v1/tickets',
    ]);

    const accountant = await makeUser('accountant', 'sec');
    const teacherA = await makeUser('teacher', 'secA');
    const teacherB = await makeUser('teacher', 'secB');
    const parentA = await makeUser('parent', 'secA');
    const parentB = await makeUser('parent', 'secB');
    const studentA = await makeUser('student', 'secA', { studentProfile: { parentIds: [parentA._id] } });
    const studentB = await makeUser('student', 'secB', { studentProfile: { parentIds: [parentB._id] } });

    const accTok = signAuthToken(accountant);
    const tATok = signAuthToken(teacherA);
    const tBTok = signAuthToken(teacherB);
    const sATok = signAuthToken(studentA);
    const pATok = signAuthToken(parentA);

    // Check unauthenticated 401 across ALL non-public mounted routes
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC_ROUTES.has(key)) continue;
      if (r.path.startsWith('/api/v1/public')) continue;
      const res = await request(app)[r.method.toLowerCase()](r.path);
      expect(res.status, `Expected 401 for unauthenticated ${key}`).toBe(401);
    }

    // Check accountant 403 across ALL non-allowlisted mounted routes (including ALL 9.7 refund/backup routes)
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC_ROUTES.has(key)) continue;
      if (r.path.startsWith('/api/v1/public')) continue;
      if (isAccountantRouteAllowed(r.method, r.path)) continue;
      const res = await request(app)[r.method.toLowerCase()](r.path).set('Authorization', `Bearer ${accTok}`);
      expect(res.status, `Expected 403 for accountant on ${key}`).toBe(403);
    }

    // Seed Section 9 resources for cross-user IDOR checks
    const course = await Course.create({ name: 'C98 Sec', medium: 'English', status: 'active' });
    const subj = await Subject.create({ courseId: course._id, name: 'Sci', status: 'active', units: [] });
    const batchA = await Batch.create({
      name: 'B98 SecA', courseId: course._id, academicYear: '2026-27', capacity: 20, activeCount: 1,
      startDate: '2026-07-01', status: 'active', teaching: [{ subjectId: subj._id, teacherId: teacherA._id }],
    });
    await Enrollment.create({ studentId: studentA._id, batchId: batchA._id, academicYear: '2026-27', from: '2026-07-01', status: 'active' });

    const salB = await Salary.create({
      teacherId: teacherB._id, month: '2026-06', base: 1000000, additions: [], deductions: [], net: 1000000,
      status: 'paid', paidDate: '2026-07-01', paidAt: new Date(), paidMethod: 'bank', paidBy: accountant._id,
      slipNo: 'SLIP-SEC-B-1', createdBy: accountant._id,
    });
    const cardA = await StudentIdCard.create({
      studentId: studentA._id, token: crypto.randomBytes(32).toString('hex'), status: 'active',
      courseId: course._id, batchId: batchA._id, academicYear: '2026-27', issuedBy: teacherA._id,
    });

    // Cross-user assertions across ALL Section 9 features:
    // 9.1 Doubt response times blocked for student/parent/accountant
    expect((await request(app).get('/api/v1/doubts/response-times').set('Authorization', `Bearer ${sATok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/doubts/response-times').set('Authorization', `Bearer ${pATok}`)).status).toBe(403);
    // 9.2 XP cross-user & parent-on-unrelated-child blocked
    expect((await request(app).get(`/api/v1/gamification/students/${studentB._id}`).set('Authorization', `Bearer ${sATok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/gamification/students/${studentB._id}`).set('Authorization', `Bearer ${pATok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/gamification/batches/${batchA._id}/leaderboard`).set('Authorization', `Bearer ${pATok}`)).status).toBe(403);
    // 9.3 ID card QR verification blocked for student/parent
    expect((await request(app).get(`/api/v1/id-cards/verify/${cardA.token}`).set('Authorization', `Bearer ${sATok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/id-cards/verify/${cardA.token}`).set('Authorization', `Bearer ${pATok}`)).status).toBe(403);
    // 9.6 Teacher A cannot read Teacher B's salary or slip; Teacher A cannot read Teacher B's performance
    expect((await request(app).get(`/api/v1/salaries/${salB._id}`).set('Authorization', `Bearer ${tATok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/salaries/${salB._id}/slip`).set('Authorization', `Bearer ${tATok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/teachers/${teacherB._id}/performance`).set('Authorization', `Bearer ${tATok}`)).status).toBe(403);
    // Teacher B cannot access Teacher A's batch leaderboard
    expect((await request(app).get(`/api/v1/gamification/batches/${batchA._id}/leaderboard`).set('Authorization', `Bearer ${tBTok}`)).status).toBe(403);
    // 9.7 Admin-only refunds & backups denied to teacher/student/parent
    expect((await request(app).get('/api/v1/refunds').set('Authorization', `Bearer ${tATok}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/backups').set('Authorization', `Bearer ${sATok}`)).status).toBe(403);
  });
});
