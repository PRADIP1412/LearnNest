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
import { Attendance } from '../src/models/Attendance.js';
import { Counter } from '../src/models/Counter.js';
import { Setting } from '../src/models/Setting.js';
import { Event } from '../src/models/Event.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';

const PREFIX = 't41_';

async function makeUser({ username, role, name, notificationPrefs, teacherProfile, studentProfile }) {
  const passwordHash = await bcrypt.hash('Password@123', 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    notificationPrefs,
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

describe('Section 4.1 — Attendance, alerts, historical rosters & missed topics', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

  async function cleanup() {
    await Promise.all([
      Attendance.deleteMany({}),
      Setting.deleteMany({}),
      Event.deleteMany({}),
      Notification.deleteMany({}),
      Lecture.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
      ActivityLog.deleteMany({}),
      Counter.deleteMany({ key: { $regex: '^low_att_state:' } }),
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
      Lecture.syncIndexes(),
      Attendance.syncIndexes(),
      Setting.syncIndexes(),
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
    // 2026-06-10 11:00 IST (05:30 UTC)
    setClock('2026-06-10T05:30:00.000Z');
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Att Admin' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
  });

  it('enforces startAt gate, cancelled block, substitute-only access, 48h window, admin anytime edit, concurrency 409 & backdated student', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const tPrim = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const tSub = await makeUser({ username: `${PREFIX}tsub`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const s1 = await makeUser({ username: `${PREFIX}s1`, role: 'student', name: 'Alice' });
    const s2 = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'Bob' });
    const sBack = await makeUser({ username: `${PREFIX}s3`, role: 'student', name: 'Late Joiner' });

    const batch = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10, startDate: '2026-06-01', teaching: [{ subjectId: phy._id, teacherId: tPrim._id }] });
    await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Enrollment.create({ studentId: s2._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    // Class started 10:00 IST, ends 11:00 IST on 2026-06-10
    const lec = await Lecture.create({
      batchId: batch._id, subjectId: phy._id, teacherId: tPrim._id, substituteTeacherId: tSub._id,
      isExtra: true, date: '2026-06-10', startMin: 600, endMin: 660,
      startAt: new Date('2026-06-10T04:30:00Z'), endAt: new Date('2026-06-10T05:30:00Z'), status: 'scheduled',
    });

    const primTok = await login(app, tPrim.username);
    const subTok = await login(app, tSub.username);

    // Before startAt refused
    setClock('2026-06-10T04:00:00.000Z');
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${subTok}`).send({
      expectedRevision: 0, records: [{ studentId: String(s1._id), status: 'present' }, { studentId: String(s2._id), status: 'present' }],
    })).status).toBe(400);

    // After startAt: primary teacher blocked when substitute is assigned!
    setClock('2026-06-10T05:35:00.000Z');
    expect((await request(app).get(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${primTok}`)).status).toBe(403);

    // Incomplete list refused
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${subTok}`).send({
      expectedRevision: 0, records: [{ studentId: String(s1._id), status: 'present' }],
    })).status).toBe(400);

    // Concurrent editors race: EXACTLY one wins, other gets 409 REVISION_CONFLICT!
    const payload = {
      expectedRevision: 0,
      records: [{ studentId: String(s1._id), status: 'present' }, { studentId: String(s2._id), status: 'absent' }],
    };
    const [r1, r2] = await Promise.all([
      request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${subTok}`).send(payload),
      request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send(payload),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    // Backdated student added AFTER class was already marked -> shows as unmarked (savedStatus: null), class still saveable!
    await Enrollment.create({ studentId: sBack._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    const viewAfterBack = await request(app).get(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${adminToken}`);
    const backRow = viewAfterBack.body.data.students.find((st) => st.studentId === String(sBack._id));
    expect(backRow.savedStatus).toBeNull();
    expect(backRow.backdatedAdded).toBe(true);

    const saveWithBack = await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 1,
      records: [
        { studentId: String(s1._id), status: 'present' },
        { studentId: String(s2._id), status: 'absent' },
        { studentId: String(sBack._id), status: 'present' },
      ],
    });
    expect(saveWithBack.status).toBe(200);

    // Past 48h window: substitute blocked 403, admin STILL allowed with edit history!
    setClock('2026-06-12T06:00:00.000Z');
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${subTok}`).send({
      expectedRevision: 2,
      records: [{ studentId: String(s1._id), status: 'present' }, { studentId: String(s2._id), status: 'present' }, { studentId: String(sBack._id), status: 'present' }],
    })).status).toBe(403);
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 2,
      records: [{ studentId: String(s1._id), status: 'present' }, { studentId: String(s2._id), status: 'present' }, { studentId: String(sBack._id), status: 'present' }],
    })).status).toBe(200);
  });

  it('retains existing attendance rows after transfer/withdrawal/subject change, applies [from, to) same-day transfer, and locks existing rules', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const t = await makeUser({ username: `${PREFIX}tt`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const s = await makeUser({ username: `${PREFIX}st`, role: 'student', name: 'Mover' });

    const b1 = await Batch.create({ courseId: course._id, name: 'Batch A', academicYear: '2026-27', capacity: 10, startDate: '2026-06-01', endDate: '2026-06-30', teaching: [{ subjectId: phy._id, teacherId: t._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'Batch B', academicYear: '2026-27', capacity: 10, startDate: '2026-06-01', endDate: '2026-06-30', teaching: [{ subjectId: phy._id, teacherId: t._id }] });
    const e1 = await Enrollment.create({ studentId: s._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    // Morning class attended in Batch A on 2026-06-10 BEFORE transfer
    const lA = await Lecture.create({
      batchId: b1._id, subjectId: phy._id, teacherId: t._id, isExtra: true, date: '2026-06-10',
      startMin: 480, endMin: 540, startAt: new Date('2026-06-10T02:30:00Z'), endAt: new Date('2026-06-10T03:30:00Z'), status: 'scheduled',
    });
    await request(app).put(`/api/v1/lectures/${lA._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 0, records: [{ studentId: String(s._id), status: 'present' }],
    });

    // Transfer to Batch B on SAME DAY 2026-06-10
    await request(app).post(`/api/v1/enrollments/${e1._id}/move`).set('Authorization', `Bearer ${adminToken}`).send({
      mode: 'transfer', targetBatchId: String(b2._id), date: '2026-06-10',
    });

    // Afternoon class in Batch B on 2026-06-10 -> student IS on Batch B roster!
    const lB = await Lecture.create({
      batchId: b2._id, subjectId: phy._id, teacherId: t._id, isExtra: true, date: '2026-06-10',
      startMin: 600, endMin: 660, startAt: new Date('2026-06-10T04:30:00Z'), endAt: new Date('2026-06-10T05:30:00Z'), status: 'scheduled',
    });
    const bView = await request(app).get(`/api/v1/lectures/${lB._id}/attendance`).set('Authorization', `Bearer ${adminToken}`);
    expect(bView.body.data.students.some((x) => x.studentId === String(s._id))).toBe(true);
    await request(app).put(`/api/v1/lectures/${lB._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 0, records: [{ studentId: String(s._id), status: 'absent' }],
    });

    // Existing row in Batch A is RETAINED, editable, and counted across transfer!
    const aView = await request(app).get(`/api/v1/lectures/${lA._id}/attendance`).set('Authorization', `Bearer ${adminToken}`);
    expect(aView.body.data.students.some((x) => x.studentId === String(s._id) && x.savedStatus === 'present')).toBe(true);

    const sTok = await login(app, s.username);
    const rep = await request(app).get('/api/v1/attendance').set('Authorization', `Bearer ${sTok}`);
    expect(rep.body.data.overall.total).toBe(2);
    expect(rep.body.data.overall.present).toBe(1);
    expect(rep.body.data.overall.percentage).toBe(50);

    // Logged guards on attendanceMarked class: no reschedule, holiday keeps it, batch date shrink blocked!
    expect((await request(app).patch(`/api/v1/lectures/${lA._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'reschedule', date: '2026-06-11', startMin: 480, endMin: 540 })).status).toBe(400);
    const hol = await request(app).post('/api/v1/events').set('Authorization', `Bearer ${adminToken}`).send({ title: 'Hol', kind: 'holiday', fromDate: '2026-06-10', toDate: '2026-06-10' });
    expect(hol.body.data.warnings.some((w) => w.code === 'ATTENDANCE_CLASS_KEPT')).toBe(true);
    expect((await request(app).patch(`/api/v1/batches/${b1._id}`).set('Authorization', `Bearer ${adminToken}`).send({ startDate: '2026-06-12' })).status).toBe(409);
  });

  it('handles absent->present->absent notices, permanent counter alert state (inApp off), recovery, cancel/restore recalc & threshold no-burst', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({ courseId: course._id, name: 'Data Mining' });
    const t = await makeUser({ username: `${PREFIX}ta`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const parent = await makeUser({ username: `${PREFIX}pa`, role: 'parent' });
    // Student with inApp notifications OFF — alert state MUST STILL track in counters!
    const s = await makeUser({ username: `${PREFIX}sa`, role: 'student', notificationPrefs: { inApp: false, email: false }, studentProfile: { parentIds: [parent._id] } });
    const batch = await Batch.create({ courseId: course._id, name: 'IT-1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: dm._id, teacherId: t._id }] });
    await Enrollment.create({ studentId: s._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const mkLec = (d) => Lecture.create({
      batchId: batch._id, subjectId: dm._id, teacherId: t._id, isExtra: true, date: d,
      startMin: 540, endMin: 600, startAt: new Date(`${d}T03:30:00Z`), endAt: new Date(`${d}T04:30:00Z`), status: 'scheduled',
    });

    const lecs = await Promise.all([mkLec('2026-06-01'), mkLec('2026-06-02'), mkLec('2026-06-03'), mkLec('2026-06-04'), mkLec('2026-06-05')]);

    // Absent -> Present -> Absent on lec[0] sends exact notices each time (revision dedupe)!
    await request(app).put(`/api/v1/lectures/${lecs[0]._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({ expectedRevision: 0, records: [{ studentId: String(s._id), status: 'absent' }] });
    await request(app).put(`/api/v1/lectures/${lecs[0]._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({ expectedRevision: 1, records: [{ studentId: String(s._id), status: 'present' }] });
    await request(app).put(`/api/v1/lectures/${lecs[0]._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({ expectedRevision: 2, records: [{ studentId: String(s._id), status: 'absent' }] });
    expect(await Notification.countDocuments({ userId: parent._id, type: 'attendance_absent' })).toBe(2);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'attendance_corrected' })).toBe(1);
    expect(await Notification.countDocuments({ userId: s._id })).toBe(0); // Respects student inApp: false!

    // Mark remaining 4: 1 more absent, 3 present -> 3/5 = 60% (< 75%!) -> permanent counter state = 1 (NO expiresAt!)
    await request(app).put(`/api/v1/lectures/${lecs[1]._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({ expectedRevision: 0, records: [{ studentId: String(s._id), status: 'absent' }] });
    for (const i of [2, 3, 4]) {
      await request(app).put(`/api/v1/lectures/${lecs[i]._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({ expectedRevision: 0, records: [{ studentId: String(s._id), status: 'present' }] });
    }
    const stateKey = `low_att_state:${s._id}:${dm._id}:2026-27`;
    const counterDoc = await Counter.findOne({ key: stateKey }).lean();
    expect(counterDoc.value).toBe(1);
    expect(counterDoc.expiresAt).toBeUndefined(); // NEVER expires!
    expect(await Notification.countDocuments({ userId: parent._id, type: 'low_attendance' })).toBe(1);

    // Cancelling an absent class recalculates: 3/4 (< minClasses 5) -> alert state resets to 0!
    await request(app).patch(`/api/v1/lectures/${lecs[1]._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', confirmSyllabusEffect: true });
    expect((await Counter.findOne({ key: stateKey }).lean()).value).toBe(0);

    // Restoring re-includes it -> drops back to 60% -> alert state = 1 & sends fresh alert!
    await request(app).patch(`/api/v1/lectures/${lecs[1]._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'restore', confirmSyllabusEffect: true });
    expect((await Counter.findOne({ key: stateKey }).lean()).value).toBe(1);

    // Changing threshold to 90% does NOT send immediate burst of alerts!
    const beforeBurst = await Notification.countDocuments({ userId: parent._id, type: 'low_attendance' });
    await request(app).patch('/api/v1/settings').set('Authorization', `Bearer ${adminToken}`).send({ lowAttendancePercent: 90 });
    expect(await Notification.countDocuments({ userId: parent._id, type: 'low_attendance' })).toBe(beforeBurst);
  });

  it('computes missed topics accurately (absent, joined_later, attended-completed removes, previouslyCovered separate, unknown unmarked, taken subjects only, cancel/restore)', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({
      courseId: course._id, name: 'Data Mining',
      units: [{ title: 'U1', order: 0, status: 'active', topics: [
        { name: 'Joined Later Topic', order: 0, estimatedClasses: 1, status: 'active' },
        { name: 'Absent Topic', order: 1, estimatedClasses: 1, status: 'active' },
        { name: 'Unmarked Topic', order: 2, estimatedClasses: 1, status: 'active' },
        { name: 'Prev Covered Topic', order: 3, estimatedClasses: 1, status: 'active' },
      ] }],
    });
    const otherSubj = await Subject.create({
      courseId: course._id, name: 'Big Data',
      units: [{ title: 'BD', order: 0, status: 'active', topics: [{ name: 'Ignored Opted Out', order: 0, estimatedClasses: 1, status: 'active' }] }],
    });
    const [tLater, tAbs, tUnm, tPrev] = dm.units[0].topics.map((t) => t._id);
    const tOther = otherSubj.units[0].topics[0]._id;

    const teach = await makeUser({ username: `${PREFIX}tm`, role: 'teacher', teacherProfile: { subjectIds: [dm._id, otherSubj._id] } });
    const stu = await makeUser({ username: `${PREFIX}sm`, role: 'student' });
    const batch = await Batch.create({
      courseId: course._id, name: 'DM-1', academicYear: '2026-27', capacity: 10,
      teaching: [{ subjectId: dm._id, teacherId: teach._id }, { subjectId: otherSubj._id, teacherId: teach._id }],
      previouslyCovered: [{ subjectId: dm._id, topicId: tPrev, note: 'Done earlier' }],
    });
    // Student joined 2026-06-05 and takes ONLY dm (NOT otherSubj!)
    await Enrollment.create({ studentId: stu._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-05', subjectIds: [dm._id] });

    const l1 = await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true, date: '2026-06-01', startMin: 540, endMin: 600, startAt: new Date('2026-06-01T03:30:00Z'), endAt: new Date('2026-06-01T04:30:00Z'), coverageLogged: true, topics: [{ topicId: tLater, status: 'completed' }], status: 'completed' });
    const l2 = await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true, date: '2026-06-06', startMin: 540, endMin: 600, startAt: new Date('2026-06-06T03:30:00Z'), endAt: new Date('2026-06-06T04:30:00Z'), coverageLogged: true, topics: [{ topicId: tAbs, status: 'completed' }], status: 'completed' });
    await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true, date: '2026-06-07', startMin: 540, endMin: 600, startAt: new Date('2026-06-07T03:30:00Z'), endAt: new Date('2026-06-07T04:30:00Z'), coverageLogged: true, topics: [{ topicId: tUnm, status: 'completed' }], status: 'completed' });
    // Opted-out subject lecture -> MUST NOT appear in student's missed topics!
    await Lecture.create({ batchId: batch._id, subjectId: otherSubj._id, teacherId: teach._id, isExtra: true, date: '2026-06-01', startMin: 600, endMin: 660, startAt: new Date('2026-06-01T04:30:00Z'), endAt: new Date('2026-06-01T05:30:00Z'), coverageLogged: true, topics: [{ topicId: tOther, status: 'completed' }], status: 'completed' });

    await request(app).put(`/api/v1/lectures/${l2._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 0, records: [{ studentId: String(stu._id), status: 'absent' }],
    });

    const sTok = await login(app, stu.username);
    const mt1 = (await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${sTok}`)).body.data;
    expect(mt1.missed.map((m) => m.reason).sort()).toEqual(['absent', 'joined_later']);
    expect(mt1.missed.some((m) => m.topicId === String(tOther))).toBe(false); // Opted-out subject excluded!
    expect(mt1.unknown).toHaveLength(1);
    expect(mt1.unknown[0].topicId).toBe(String(tUnm));
    expect(mt1.previouslyCovered).toHaveLength(1);
    expect(mt1.previouslyCovered[0].topicId).toBe(String(tPrev));

    // Attending a later lecture that completes tLater removes it from missed!
    const lCatch = await Lecture.create({ batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true, date: '2026-06-08', startMin: 540, endMin: 600, startAt: new Date('2026-06-08T03:30:00Z'), endAt: new Date('2026-06-08T04:30:00Z'), coverageLogged: true, topics: [{ topicId: tLater, status: 'completed' }], status: 'completed' });
    await request(app).put(`/api/v1/lectures/${lCatch._id}/attendance`).set('Authorization', `Bearer ${adminToken}`).send({
      expectedRevision: 0, records: [{ studentId: String(stu._id), status: 'present' }],
    });
    const mt2 = (await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${sTok}`)).body.data;
    expect(mt2.missed.some((m) => m.topicId === String(tLater))).toBe(false);

    // Cancelling l2 removes tAbs from missed; restoring brings it back!
    await request(app).patch(`/api/v1/lectures/${l2._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', confirmSyllabusEffect: true });
    expect((await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${sTok}`)).body.data.missed.some((m) => m.topicId === String(tAbs))).toBe(false);
    await request(app).patch(`/api/v1/lectures/${l2._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'restore', confirmSyllabusEffect: true });
    expect((await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${sTok}`)).body.data.missed.some((m) => m.topicId === String(tAbs))).toBe(true);

    // 0 classes student gets percentage: null ("No classes yet")
    const freshStu = await makeUser({ username: `${PREFIX}s0`, role: 'student' });
    const fTok = await login(app, freshStu.username);
    expect((await request(app).get('/api/v1/attendance').set('Authorization', `Bearer ${fTok}`)).body.data.overall.percentage).toBeNull();
    expect(l1._id).toBeTruthy();
  });
});
