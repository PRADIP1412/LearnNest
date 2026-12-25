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
import { Event } from '../src/models/Event.js';
import { Lecture } from '../src/models/Lecture.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { ensureLecturesForBatch } from '../src/services/schedule.service.js';
import { checkSyllabusItemInUse } from '../src/services/syllabusUsage.service.js';

const PREFIX = 't23_';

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
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 2.3 — Timetable, calendar, lectures, syllabus sync & forecast (per-rule)', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

  async function cleanup() {
    await Promise.all([
      Lecture.deleteMany({}),
      Event.deleteMany({}),
      Enrollment.deleteMany({}),
      Batch.deleteMany({}),
      Subject.deleteMany({}),
      Course.deleteMany({}),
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
      Event.syncIndexes(),
      Lecture.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    // Monday 2026-06-08 10:00 IST (04:30 UTC)
    setClock('2026-06-08T04:30:00.000Z');
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 23' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
  });

  it('rejects past effective date, invalid time range, and unassigned subject slots', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const chem = await Subject.create({ courseId: course._id, name: 'Chemistry' });
    const t1 = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Batch A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-01',
      teaching: [{ subjectId: phy._id, teacherId: t1._id }],
    });

    const pastEff = await request(app)
      .put(`/api/v1/batches/${batch._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, effectiveFrom: '2026-06-07', slots: [{ day: 1, startMin: 540, endMin: 600, subjectId: String(phy._id) }] });
    expect(pastEff.status).toBe(400);
    expect(pastEff.body.error.code).toBe('PAST_EFFECTIVE_DATE');

    const badTime = await request(app)
      .put(`/api/v1/batches/${batch._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, slots: [{ day: 1, startMin: 600, endMin: 540, subjectId: String(phy._id) }] });
    expect(badTime.status).toBe(400);

    const unass = await request(app)
      .put(`/api/v1/batches/${batch._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, slots: [{ day: 1, startMin: 540, endMin: 600, subjectId: String(chem._id) }] });
    expect(unass.status).toBe(400);
    expect(unass.body.error.code).toBe('SUBJECT_NOT_ASSIGNED');
  });

  it('enforces cross-batch teacher clashes, warns outside availability, rejects stale revision, and preserves started classes today', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const chem = await Subject.create({ courseId: course._id, name: 'Chemistry' });
    const t1 = await makeUser({
      username: `${PREFIX}t1c`,
      role: 'teacher',
      teacherProfile: { subjectIds: [phy._id, chem._id], availability: [{ day: 1, startMin: 540, endMin: 660 }] },
    });
    const b1 = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10, startDate: '2026-06-01', teaching: [{ subjectId: phy._id, teacherId: t1._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'B2', academicYear: '2026-27', capacity: 10, startDate: '2026-06-01', teaching: [{ subjectId: chem._id, teacherId: t1._id }] });

    const okSlots = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        effectiveFrom: '2026-06-08',
        slots: [
          { day: 1, startMin: 540, endMin: 600, subjectId: String(phy._id) },
          { day: 1, startMin: 600, endMin: 660, subjectId: String(phy._id) },
          { day: 1, startMin: 720, endMin: 780, subjectId: String(phy._id) },
        ],
      });
    expect(okSlots.status).toBe(200);
    expect(okSlots.body.data.warnings.some((w) => w.code === 'OUTSIDE_AVAILABILITY')).toBe(true);

    const stale = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, slots: [] });
    expect(stale.status).toBe(409);

    const crossClash = await request(app)
      .put(`/api/v1/batches/${b2._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, effectiveFrom: '2026-06-08', slots: [{ day: 1, startMin: 570, endMin: 630, subjectId: String(chem._id) }] });
    expect(crossClash.status).toBe(409);

    // 10:30 IST today — 09:00 already started, 12:00 unstarted
    setClock('2026-06-08T05:00:00.000Z');
    await ensureLecturesForBatch(b1._id, '2026-06-08');
    await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: okSlots.body.data.batch.revision,
        effectiveFrom: '2026-06-08',
        slots: [{ day: 1, startMin: 840, endMin: 900, subjectId: String(phy._id) }],
      });

    expect(await Lecture.findOne({ batchId: b1._id, date: '2026-06-08', startMin: 540 }).lean()).toBeTruthy();
    expect(await Lecture.findOne({ batchId: b1._id, date: '2026-06-08', startMin: 720 }).lean()).toBeNull();
  });

  it('Step 0: adding a slot effective today after today was already generated still creates today\'s class', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const t = await makeUser({ username: `${PREFIX}step0_t`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Step0-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-01',
      teaching: [{ subjectId: phy._id, teacherId: t._id }],
      slots: [{ day: 1, startMin: 540, endMin: 600, subjectId: phy._id, validFrom: '2026-06-01', validTo: null }],
    });

    await ensureLecturesForBatch(batch._id, '2026-06-08');
    expect((await Batch.findById(batch._id).lean()).generatedThrough).toBe('2026-06-08');
    const existingSlotId = (await Batch.findById(batch._id).lean()).slots[0]._id;

    // Add a NEW afternoon slot effective TODAY (2026-06-08) after today was already generated!
    const addRes = await request(app)
      .put(`/api/v1/batches/${batch._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        effectiveFrom: '2026-06-08',
        slots: [
          { _id: String(existingSlotId), day: 1, startMin: 540, endMin: 600, subjectId: String(phy._id) },
          { day: 1, startMin: 900, endMin: 960, subjectId: String(phy._id) },
        ],
      });
    expect(addRes.status).toBe(200);
    // Today's new 15:00 class MUST exist now!
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-08', startMin: 900 }).lean()).toBeTruthy();
    // Morning class still exists once (not duplicated!)
    expect(await Lecture.countDocuments({ batchId: batch._id, date: '2026-06-08', startMin: 540 })).toBe(1);
  });

  it('Step 0 + Addition #1: moving batch startDate earlier/later and extending/shrinking endDate handles lectures safely', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Arts' });
    const hist = await Subject.create({
      courseId: course._id,
      name: 'History',
      units: [{ title: 'Ancient', order: 0, status: 'active', topics: [{ name: 'Indus', order: 0, estimatedClasses: 2, status: 'active' }] }],
    });
    const topicId = hist.units[0].topics[0]._id;
    const t = await makeUser({ username: `${PREFIX}rng_t`, role: 'teacher', teacherProfile: { subjectIds: [hist._id] } });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'Hist-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08', // Monday
      endDate: '2026-06-08',
      teaching: [{ subjectId: hist._id, teacherId: t._id }],
      slots: [
        { day: 1, startMin: 540, endMin: 600, subjectId: hist._id, validFrom: '2026-06-01', validTo: null }, // Mon
        { day: 3, startMin: 540, endMin: 600, subjectId: hist._id, validFrom: '2026-06-01', validTo: null }, // Wed
      ],
    });

    setClock('2026-06-12T06:00:00.000Z'); // Friday
    await ensureLecturesForBatch(batch._id, '2026-06-12');
    expect(await Lecture.countDocuments({ batchId: batch._id })).toBe(1); // Mon Jun 08 only (capped at endDate)

    // Move startDate earlier to 2026-06-01 -> creates Mon Jun 01 & Wed Jun 03!
    await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startDate: '2026-06-01' });
    await ensureLecturesForBatch(batch._id, '2026-06-12');
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-01' }).lean()).toBeTruthy();
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-03' }).lean()).toBeTruthy();

    // Extend endDate to 2026-06-12 -> creates Wed Jun 10!
    await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ endDate: '2026-06-12' });
    await ensureLecturesForBatch(batch._id, '2026-06-12');
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean()).toBeTruthy();

    // Shrink startDate later removes unlogged Jun 01 & Jun 03!
    const shrinkOk = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startDate: '2026-06-08' });
    expect(shrinkOk.status).toBe(200);
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-01' }).lean()).toBeNull();

    // Log Wed Jun 10, then try shrinking endDate to Jun 08 -> REFUSED 409!
    const wedLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean();
    await request(app)
      .put(`/api/v1/lectures/${wedLec._id}/coverage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ topics: [{ topicId: String(topicId), status: 'completed' }] });
    const shrinkBlocked = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ endDate: '2026-06-08' });
    expect(shrinkBlocked.status).toBe(409);
    expect(shrinkBlocked.body.error.code).toBe('LOGGED_LECTURES_OUTSIDE_RANGE');
  });

  it('respects IST midnight boundary during watermarked idempotent generation', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const math = await Subject.create({ courseId: course._id, name: 'Maths' });
    const t = await makeUser({ username: `${PREFIX}ist_t`, role: 'teacher', teacherProfile: { subjectIds: [math._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Math-IST',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      teaching: [{ subjectId: math._id, teacherId: t._id }],
      slots: [
        { day: 1, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null },
        { day: 2, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null },
      ],
    });

    setClock('2026-06-08T18:29:00.000Z'); // 23:59 IST Monday
    expect((await ensureLecturesForBatch(batch._id, '2026-06-08')).created).toBe(1);
    expect((await ensureLecturesForBatch(batch._id, '2026-06-08')).created).toBe(0);

    setClock('2026-06-08T18:31:00.000Z'); // 00:01 IST Tuesday
    expect((await ensureLecturesForBatch(batch._id, '2026-06-09')).created).toBe(1);
    expect((await Batch.findById(batch._id).lean()).generatedThrough).toBe('2026-06-09');
  });

  it('reschedule keeps original cancelled and never recreates it; teacher reassign moves future only; subject remove cleans future unlogged', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const math = await Subject.create({ courseId: course._id, name: 'Maths' });
    const t1 = await makeUser({ username: `${PREFIX}mt1`, role: 'teacher', teacherProfile: { subjectIds: [math._id] } });
    const t2 = await makeUser({ username: `${PREFIX}mt2`, role: 'teacher', teacherProfile: { subjectIds: [math._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Math-A',
      academicYear: '2026-27',
      capacity: 15,
      startDate: '2026-06-08',
      teaching: [{ subjectId: math._id, teacherId: t1._id }],
      slots: [
        { day: 1, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null },
        { day: 2, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null },
      ],
    });

    setClock('2026-06-08T18:31:00.000Z'); // Tue 00:01 IST
    await ensureLecturesForBatch(batch._id, '2026-06-09');
    const tueLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-09' }).lean();

    const resched = await request(app)
      .patch(`/api/v1/lectures/${tueLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'reschedule', date: '2026-06-10', startMin: 600, endMin: 660, reason: 'Lab shift' });
    expect(resched.status).toBe(200);
    expect(resched.body.data.lecture.rescheduledFromId).toBe(String(tueLec._id));
    expect((await Lecture.findById(tueLec._id).lean()).status).toBe('cancelled');

    await ensureLecturesForBatch(batch._id, '2026-06-10');
    expect(await Lecture.countDocuments({ batchId: batch._id, slotId: tueLec.slotId, date: '2026-06-09' })).toBe(1);

    await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teaching: [{ subjectId: String(math._id), teacherId: String(t2._id) }] });
    expect(String((await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean()).teacherId)).toBe(String(t1._id));
    expect(String((await Lecture.findById(resched.body.data.lecture.id).lean()).teacherId)).toBe(String(t2._id));

    await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teaching: [] });
    expect(await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean()).toBeTruthy();
    expect(await Lecture.findById(resched.body.data.lecture.id).lean()).toBeNull();
  });

  it('handles blocking events, kept logged warnings, overlapping holidays, and selective restore', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Commerce' });
    const eco = await Subject.create({
      courseId: course._id,
      name: 'Economics',
      units: [{ title: 'Micro', order: 0, status: 'active', topics: [{ name: 'Demand', order: 0, estimatedClasses: 2, status: 'active' }] }],
    });
    const t = await makeUser({ username: `${PREFIX}ecot`, role: 'teacher', teacherProfile: { subjectIds: [eco._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Eco-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      teaching: [{ subjectId: eco._id, teacherId: t._id }],
      slots: [
        { day: 1, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null },
        { day: 2, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null },
        { day: 3, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null },
      ],
    });

    setClock('2026-06-10T05:00:00.000Z');
    await ensureLecturesForBatch(batch._id, '2026-06-10');
    const monLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean();
    const tueLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-09' }).lean();
    const wedLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean();

    await request(app)
      .put(`/api/v1/lectures/${monLec._id}/coverage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ topics: [{ topicId: String(eco.units[0].topics[0]._id), status: 'partial' }] });
    await request(app)
      .patch(`/api/v1/lectures/${wedLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'cancel', reason: 'Manual cancel' });

    const hol = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Festival', kind: 'holiday', blocksClasses: false, fromDate: '2026-06-08', toDate: '2026-06-10' });
    expect(hol.body.data.event.blocksClasses).toBe(true);
    expect(hol.body.data.warnings.some((w) => w.code === 'LOGGED_CLASS_KEPT')).toBe(true);

    const exam = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Unit Test', kind: 'exam', blocksClasses: true, fromDate: '2026-06-09', toDate: '2026-06-09' });

    await request(app).delete(`/api/v1/events/${hol.body.data.event.id}`).set('Authorization', `Bearer ${adminToken}`);
    expect((await Lecture.findById(tueLec._id).lean()).status).toBe('cancelled');
    expect(String((await Lecture.findById(tueLec._id).lean()).cancelledByEventId)).toBe(exam.body.data.event.id);

    await request(app).delete(`/api/v1/events/${exam.body.data.event.id}`).set('Authorization', `Bearer ${adminToken}`);
    expect((await Lecture.findById(tueLec._id).lean()).status).toBe('scheduled');
    expect((await Lecture.findById(wedLec._id).lean()).status).toBe('cancelled');
  });

  it('enforces coverage startAt gate, staff-only notes, forecast deduplication, partial>=1, target fallback, and cancel report workflow', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({
      courseId: course._id,
      name: 'Data Mining',
      units: [
        {
          title: 'Intro',
          order: 0,
          status: 'active',
          topics: [
            { name: 'What is DM', order: 0, estimatedClasses: 2, status: 'active' },
            { name: 'Preprocessing', order: 1, estimatedClasses: 3, status: 'active' },
            { name: 'Old Retired', order: 2, estimatedClasses: 4, status: 'retired' },
          ],
        },
      ],
    });
    const [t1Id, t2Id, retiredId] = dm.units[0].topics.map((t) => t._id);
    const teacher = await makeUser({ username: `${PREFIX}dm_t`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const parent = await makeUser({ username: `${PREFIX}dm_p`, role: 'parent' });
    const student = await makeUser({ username: `${PREFIX}dm_s`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'IT-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      endDate: null,
      teaching: [{ subjectId: dm._id, teacherId: teacher._id }],
      slots: [
        { day: 1, startMin: 660, endMin: 720, subjectId: dm._id, validFrom: '2026-06-08', validTo: null },
        { day: 3, startMin: 660, endMin: 720, subjectId: dm._id, validFrom: '2026-06-08', validTo: null },
      ],
    });
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [] });

    const tTok = await login(app, teacher.username);
    const sTok = await login(app, student.username);
    const pTok = await login(app, parent.username);

    setClock('2026-06-08T04:30:00.000Z');
    await ensureLecturesForBatch(batch._id, '2026-06-08');
    const monLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean();
    expect((await request(app).put(`/api/v1/lectures/${monLec._id}/coverage`).set('Authorization', `Bearer ${tTok}`).send({ topics: [{ topicId: String(t1Id), status: 'partial' }] })).status).toBe(400);

    setClock('2026-06-08T05:35:00.000Z');
    expect((await request(app).put(`/api/v1/lectures/${monLec._id}/coverage`).set('Authorization', `Bearer ${tTok}`).send({ topics: [{ topicId: String(retiredId), status: 'completed' }] })).status).toBe(400);
    expect((await request(app).put(`/api/v1/lectures/${monLec._id}/coverage`).set('Authorization', `Bearer ${tTok}`).send({ topics: [{ topicId: String(t1Id), status: 'partial' }], coverageNote: 'SECRET NOTE' })).status).toBe(200);
    expect((await checkSyllabusItemInUse({ subjectId: dm._id, topicId: t1Id })).inUse).toBe(true);
    expect((await request(app).patch(`/api/v1/lectures/${monLec._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'reschedule', date: '2026-06-09', startMin: 660, endMin: 720 })).status).toBe(400);
    expect((await request(app).patch(`/api/v1/lectures/${monLec._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', reason: 'X' })).status).toBe(409);

    for (const tok of [sTok, pTok]) {
      const lr = await request(app).get(`/api/v1/lectures/${monLec._id}`).set('Authorization', `Bearer ${tok}`);
      expect(lr.body.data.lecture.coverageNote).toBeUndefined();
      expect(JSON.stringify(lr.body)).not.toContain('SECRET NOTE');
    }

    const noTarget = await request(app).get(`/api/v1/batches/${batch._id}/progress`).set('Authorization', `Bearer ${sTok}`);
    expect(noTarget.body.data.progress.subjects[0].forecast.status).toBe('no_target');
    expect(noTarget.body.data.progress.subjects[0].remainingClasses).toBe(4);

    await request(app).put(`/api/v1/batches/${batch._id}/subject-targets`).set('Authorization', `Bearer ${adminToken}`).send({ targets: [{ subjectId: String(dm._id), targetDate: '2026-06-15' }] });
    await ensureLecturesForBatch(batch._id, '2026-06-10');
    const wedLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean();
    await request(app).patch(`/api/v1/lectures/${wedLec._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel', reason: 'Dup' });
    await request(app).post('/api/v1/events').set('Authorization', `Bearer ${adminToken}`).send({ title: 'Wed Hol', kind: 'holiday', fromDate: '2026-06-10', toDate: '2026-06-10' });
    await request(app).post('/api/v1/lectures').set('Authorization', `Bearer ${adminToken}`).send({ batchId: String(batch._id), subjectId: String(dm._id), date: '2026-06-12', startMin: 660, endMin: 720, title: 'Extra' });

    const p1 = await request(app).get(`/api/v1/batches/${batch._id}/progress`).set('Authorization', `Bearer ${adminToken}`);
    expect(p1.body.data.progress.subjects[0].forecast.availableSlots).toBe(2);
    expect(p1.body.data.progress.subjects[0].forecast.status).toBe('at_risk');

    await request(app).put(`/api/v1/batches/${batch._id}/previously-covered`).set('Authorization', `Bearer ${adminToken}`).send({ items: [{ subjectId: String(dm._id), topicId: String(t2Id) }] });
    const p2 = await request(app).get(`/api/v1/batches/${batch._id}/progress`).set('Authorization', `Bearer ${adminToken}`);
    expect(p2.body.data.progress.subjects[0].forecast.status).toBe('on_track');

    setClock('2026-06-13T04:00:00.000Z');
    const friExtra = await Lecture.findOne({ batchId: batch._id, date: '2026-06-12', isExtra: true }).lean();
    expect((await request(app).post(`/api/v1/lectures/${friExtra._id}/report-cancelled`).set('Authorization', `Bearer ${tTok}`).send({ reason: 'Power' })).status).toBe(200);
    expect((await request(app).post(`/api/v1/lectures/${friExtra._id}/confirm-cancel-request`).set('Authorization', `Bearer ${adminToken}`).send({ decision: 'approve' })).status).toBe(200);
    expect((await Lecture.findById(friExtra._id).lean()).status).toBe('cancelled');
  });
});
