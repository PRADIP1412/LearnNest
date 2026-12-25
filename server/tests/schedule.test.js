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

describe('Section 2.3 — Timetable, calendar, lectures, syllabus sync & forecast', () => {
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
    // Default controllable clock: Monday 2026-06-08 10:00 IST (04:30 UTC)
    setClock('2026-06-08T04:30:00.000Z');
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 23' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
  });

  it('validates effective-dated slots, rejects past dates/unassigned/invalid times, enforces clashes, availability warning & revision 409', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const chem = await Subject.create({ courseId: course._id, name: 'Chemistry' });
    const t1 = await makeUser({
      username: `${PREFIX}t1`,
      role: 'teacher',
      name: 'Teacher One',
      teacherProfile: {
        subjectIds: [phy._id, chem._id],
        // Available Mon 09:00-11:00 only
        availability: [{ day: 1, startMin: 540, endMin: 660 }],
      },
    });
    const b1 = await Batch.create({
      courseId: course._id,
      name: 'Batch A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-01',
      teaching: [{ subjectId: phy._id, teacherId: t1._id }],
    });
    const b2 = await Batch.create({
      courseId: course._id,
      name: 'Batch B',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-01',
      teaching: [{ subjectId: chem._id, teacherId: t1._id }],
    });

    // Past effectiveFrom -> 400 PAST_EFFECTIVE_DATE
    const pastEff = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        effectiveFrom: '2026-06-07',
        slots: [{ day: 1, startMin: 540, endMin: 600, subjectId: String(phy._id) }],
      });
    expect(pastEff.status).toBe(400);
    expect(pastEff.body.error.code).toBe('PAST_EFFECTIVE_DATE');

    // End before start -> 400
    const badTime = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        slots: [{ day: 1, startMin: 600, endMin: 540, subjectId: String(phy._id) }],
      });
    expect(badTime.status).toBe(400);

    // Unassigned subject -> 400 SUBJECT_NOT_ASSIGNED
    const unass = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        slots: [{ day: 1, startMin: 540, endMin: 600, subjectId: String(chem._id) }],
      });
    expect(unass.status).toBe(400);
    expect(unass.body.error.code).toBe('SUBJECT_NOT_ASSIGNED');

    // Valid back-to-back slots + 1 outside availability (warning, non-blocking!)
    const okSlots = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        effectiveFrom: '2026-06-08',
        slots: [
          { day: 1, startMin: 540, endMin: 600, subjectId: String(phy._id) }, // 09:00-10:00 (started today!)
          { day: 1, startMin: 600, endMin: 660, subjectId: String(phy._id) }, // 10:00-11:00
          { day: 1, startMin: 720, endMin: 780, subjectId: String(phy._id) }, // 12:00-13:00 (outside avail!)
        ],
      });
    expect(okSlots.status).toBe(200);
    expect(okSlots.body.data.warnings.some((w) => w.code === 'OUTSIDE_AVAILABILITY')).toBe(true);

    // Stale revision -> 409 REVISION_CONFLICT
    const stale = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: 0, slots: [] });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('REVISION_CONFLICT');

    // Cross-batch teacher clash -> 409 TEACHER_SLOT_CLASH
    const crossClash = await request(app)
      .put(`/api/v1/batches/${b2._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: 0,
        effectiveFrom: '2026-06-08',
        slots: [{ day: 1, startMin: 570, endMin: 630, subjectId: String(chem._id) }],
      });
    expect(crossClash.status).toBe(409);
    expect(crossClash.body.error.code).toBe('TEACHER_SLOT_CLASH');

    // Advance clock to 10:30 IST today — 09:00 slot already started!
    setClock('2026-06-08T05:00:00.000Z');
    await ensureLecturesForBatch(b1._id, '2026-06-08');
    const editToday = await request(app)
      .put(`/api/v1/batches/${b1._id}/slots`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: okSlots.body.data.batch.revision,
        effectiveFrom: '2026-06-08',
        slots: [
          { day: 1, startMin: 840, endMin: 900, subjectId: String(phy._id) }, // 14:00-15:00
        ],
      });
    expect(editToday.status).toBe(200);

    // Already-started 09:00 lecture today MUST still exist!
    const startedLec = await Lecture.findOne({ batchId: b1._id, date: '2026-06-08', startMin: 540 }).lean();
    expect(startedLec).toBeTruthy();
    // Unstarted 12:00 lecture today was cleaned up!
    const unstartedLec = await Lecture.findOne({ batchId: b1._id, date: '2026-06-08', startMin: 720 }).lean();
    expect(unstartedLec).toBeNull();
  });

  it('handles watermarked lazy generation, IST midnight boundary, reschedule never recreated, teacher reassign, and subject removal', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const math = await Subject.create({ courseId: course._id, name: 'Maths' });
    const t1 = await makeUser({ username: `${PREFIX}mt1`, role: 'teacher', name: 'T1', teacherProfile: { subjectIds: [math._id] } });
    const t2 = await makeUser({ username: `${PREFIX}mt2`, role: 'teacher', name: 'T2', teacherProfile: { subjectIds: [math._id] } });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'Math-A',
      academicYear: '2026-27',
      capacity: 15,
      startDate: '2026-06-08', // Monday
      teaching: [{ subjectId: math._id, teacherId: t1._id }],
      slots: [
        { day: 1, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null }, // Mon
        { day: 2, startMin: 600, endMin: 660, subjectId: math._id, validFrom: '2026-06-08', validTo: null }, // Tue
      ],
    });

    // IST midnight boundary: 2026-06-08T18:29:00Z = 2026-06-08 23:59 IST (Monday!)
    setClock('2026-06-08T18:29:00.000Z');
    const g1 = await ensureLecturesForBatch(batch._id, '2026-06-08');
    expect(g1.created).toBe(1);
    expect((await Batch.findById(batch._id).lean()).generatedThrough).toBe('2026-06-08');

    // Repeating on same day is an idempotent no-op
    const gRepeat = await ensureLecturesForBatch(batch._id, '2026-06-08');
    expect(gRepeat.created).toBe(0);

    // Never creates before batch.startDate or slot.validFrom
    expect(await Lecture.countDocuments({ batchId: batch._id, date: { $lt: '2026-06-08' } })).toBe(0);

    // IST midnight boundary: 2026-06-08T18:31:00Z = 2026-06-09 00:01 IST (Tuesday!)
    setClock('2026-06-08T18:31:00.000Z');
    const g2 = await ensureLecturesForBatch(batch._id, '2026-06-09');
    expect(g2.created).toBe(1);
    expect((await Batch.findById(batch._id).lean()).generatedThrough).toBe('2026-06-09');

    // Reschedule Tuesday's slot lecture -> original stays cancelled ("rescheduled"), linked extra created!
    const tueLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-09' }).lean();
    const resched = await request(app)
      .patch(`/api/v1/lectures/${tueLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'reschedule', date: '2026-06-10', startMin: 600, endMin: 660, reason: 'Lab shift' });
    expect(resched.status).toBe(200);
    expect(resched.body.data.lecture.isExtra).toBe(true);
    expect(resched.body.data.lecture.rescheduledFromId).toBe(String(tueLec._id));

    const origAfter = await Lecture.findById(tueLec._id).lean();
    expect(origAfter.status).toBe('cancelled');
    expect(origAfter.cancelReason).toContain('rescheduled');

    // Re-running generation MUST NEVER recreate original Tuesday slot lecture!
    await ensureLecturesForBatch(batch._id, '2026-06-10');
    expect(await Lecture.countDocuments({ batchId: batch._id, slotId: tueLec.slotId, date: '2026-06-09' })).toBe(1);

    // Reassign teacher to t2: past Monday keeps t1, future Wednesday extra moves to t2!
    const reassign = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teaching: [{ subjectId: String(math._id), teacherId: String(t2._id) }] });
    expect(reassign.status).toBe(200);

    const monLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean();
    const wedExtra = await Lecture.findById(resched.body.data.lecture.id).lean();
    expect(String(monLec.teacherId)).toBe(String(t1._id)); // past keeps old teacher
    expect(String(wedExtra.teacherId)).toBe(String(t2._id)); // future moves to new teacher

    // Remove subject from batch: closes slot & deletes future unlogged extra, keeps past Monday!
    const remSubj = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teaching: [] });
    expect(remSubj.status).toBe(200);
    expect(await Lecture.findById(monLec._id).lean()).toBeTruthy();
    expect(await Lecture.findById(wedExtra._id).lean()).toBeNull();
  });

  it('handles blocking events (holidays always true, exams optional), overlapping holidays, kept logged warning & selective restore', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Commerce' });
    const eco = await Subject.create({
      courseId: course._id,
      name: 'Economics',
      units: [{ title: 'Micro', order: 0, status: 'active', topics: [{ name: 'Demand', order: 0, estimatedClasses: 2, status: 'active' }] }],
    });
    const topicId = eco.units[0].topics[0]._id;
    const t = await makeUser({ username: `${PREFIX}ecot`, role: 'teacher', teacherProfile: { subjectIds: [eco._id] } });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'Eco-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      teaching: [{ subjectId: eco._id, teacherId: t._id }],
      slots: [
        { day: 1, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null }, // Mon 09:00
        { day: 2, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null }, // Tue 09:00
        { day: 3, startMin: 540, endMin: 600, subjectId: eco._id, validFrom: '2026-06-08', validTo: null }, // Wed 09:00
      ],
    });

    // Generate Mon-Wed lectures
    setClock('2026-06-10T05:00:00.000Z'); // Wed 10:30 IST
    await ensureLecturesForBatch(batch._id, '2026-06-10');
    const monLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean();
    const tueLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-09' }).lean();
    const wedLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean();

    // Log Monday coverage
    await request(app)
      .put(`/api/v1/lectures/${monLec._id}/coverage`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ topics: [{ topicId: String(topicId), status: 'partial' }] });

    // Manually cancel Wednesday
    await request(app)
      .patch(`/api/v1/lectures/${wedLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'cancel', reason: 'Manual cancel' });

    // Add Holiday covering Mon-Wed (server forces blocksClasses=true even if client passes false!)
    const hol = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Festival Holiday', kind: 'holiday', blocksClasses: false, fromDate: '2026-06-08', toDate: '2026-06-10' });
    expect(hol.status).toBe(201);
    expect(hol.body.data.event.blocksClasses).toBe(true);
    expect(hol.body.data.warnings.some((w) => w.code === 'LOGGED_CLASS_KEPT')).toBe(true);

    // Mon stayed completed; Tue cancelled by holiday; Wed stayed manual cancel
    expect((await Lecture.findById(monLec._id).lean()).status).toBe('completed');
    expect(String((await Lecture.findById(tueLec._id).lean()).cancelledByEventId)).toBe(hol.body.data.event.id);
    expect((await Lecture.findById(wedLec._id).lean()).cancelReason).toBe('Manual cancel');

    // Add overlapping blocking exam on Tue
    const exam = await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Unit Test Day', kind: 'exam', blocksClasses: true, fromDate: '2026-06-09', toDate: '2026-06-09' });
    expect(exam.status).toBe(201);

    // Delete holiday -> Tue stays cancelled (reassigned to exam!); Wed stays manually cancelled!
    await request(app)
      .delete(`/api/v1/events/${hol.body.data.event.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    const tueAfterHol = await Lecture.findById(tueLec._id).lean();
    expect(tueAfterHol.status).toBe('cancelled');
    expect(String(tueAfterHol.cancelledByEventId)).toBe(exam.body.data.event.id);
    expect((await Lecture.findById(wedLec._id).lean()).status).toBe('cancelled');

    // Delete exam -> NOW Tue is restored! Wed STILL manually cancelled!
    await request(app)
      .delete(`/api/v1/events/${exam.body.data.event.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect((await Lecture.findById(tueLec._id).lean()).status).toBe('scheduled');
    expect((await Lecture.findById(wedLec._id).lean()).status).toBe('cancelled');
  });

  it('enforces coverage timing/notes privacy, cancel-report workflow, forecast deduplication, partial>=1, and target fallback', async () => {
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
    const t1Id = dm.units[0].topics[0]._id;
    const t2Id = dm.units[0].topics[1]._id;
    const retiredId = dm.units[0].topics[2]._id;

    const teacher = await makeUser({ username: `${PREFIX}dm_t`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const parent = await makeUser({ username: `${PREFIX}dm_p`, role: 'parent' });
    const student = await makeUser({ username: `${PREFIX}dm_s`, role: 'student', studentProfile: { parentIds: [parent._id] } });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'IT-A',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-08',
      endDate: null, // test "no target" fallback first!
      teaching: [{ subjectId: dm._id, teacherId: teacher._id }],
      slots: [
        { day: 1, startMin: 660, endMin: 720, subjectId: dm._id, validFrom: '2026-06-08', validTo: null }, // Mon 11:00-12:00
        { day: 3, startMin: 660, endMin: 720, subjectId: dm._id, validFrom: '2026-06-08', validTo: null }, // Wed 11:00-12:00
      ],
    });
    await Enrollment.create({ studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [] });

    const tTok = await login(app, teacher.username);
    const sTok = await login(app, student.username);
    const pTok = await login(app, parent.username);

    // 10:00 IST Monday: class starts at 11:00 IST -> CANNOT log coverage yet!
    setClock('2026-06-08T04:30:00.000Z');
    await ensureLecturesForBatch(batch._id, '2026-06-08');
    const monLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-08' }).lean();

    const tooEarly = await request(app)
      .put(`/api/v1/lectures/${monLec._id}/coverage`)
      .set('Authorization', `Bearer ${tTok}`)
      .send({ topics: [{ topicId: String(t1Id), status: 'partial' }] });
    expect(tooEarly.status).toBe(400);
    expect(tooEarly.body.error.code).toBe('LECTURE_NOT_STARTED');

    // Advance to 11:05 IST Monday -> NOW allowed!
    setClock('2026-06-08T05:35:00.000Z');

    // Retired topic cannot be newly logged
    const retiredRes = await request(app)
      .put(`/api/v1/lectures/${monLec._id}/coverage`)
      .set('Authorization', `Bearer ${tTok}`)
      .send({ topics: [{ topicId: String(retiredId), status: 'completed' }] });
    expect(retiredRes.status).toBe(400);
    expect(retiredRes.body.error.code).toBe('TOPIC_RETIRED');

    // Log partial + staff note
    const logOk = await request(app)
      .put(`/api/v1/lectures/${monLec._id}/coverage`)
      .set('Authorization', `Bearer ${tTok}`)
      .send({
        topics: [{ topicId: String(t1Id), status: 'partial' }],
        coverageNote: 'CONFIDENTIAL STAFF NOTE',
      });
    expect(logOk.status).toBe(200);

    // Central usage check recognizes logged topic!
    const inUseCheck = await checkSyllabusItemInUse({ subjectId: dm._id, topicId: t1Id });
    expect(inUseCheck.inUse).toBe(true);

    // Logged lecture cannot be rescheduled
    const noResched = await request(app)
      .patch(`/api/v1/lectures/${monLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'reschedule', date: '2026-06-09', startMin: 660, endMin: 720 });
    expect(noResched.status).toBe(400);

    // Cancelling logged lecture requires confirmSyllabusEffect=true
    const needConfirm = await request(app)
      .patch(`/api/v1/lectures/${monLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'cancel', reason: 'Mistake' });
    expect(needConfirm.status).toBe(409);

    // Coverage note visible to teacher/admin, NEVER to student or parent!
    for (const tok of [sTok, pTok]) {
      const lRes = await request(app).get(`/api/v1/lectures/${monLec._id}`).set('Authorization', `Bearer ${tok}`);
      expect(lRes.status).toBe(200);
      expect(lRes.body.data.lecture.coverageNote).toBeUndefined();
      expect(JSON.stringify(lRes.body)).not.toContain('CONFIDENTIAL STAFF NOTE');
    }

    // No target date -> status = 'no_target'
    const progNoTarget = await request(app)
      .get(`/api/v1/batches/${batch._id}/progress`)
      .set('Authorization', `Bearer ${sTok}`);
    expect(progNoTarget.status).toBe(200);
    expect(progNoTarget.body.data.progress.subjects[0].forecast.status).toBe('no_target');
    // Partial topic (2c est - 1 partial logged) = max(1, 1) = 1; + pending (3c) = 4 remaining!
    expect(progNoTarget.body.data.progress.subjects[0].remainingClasses).toBe(4);
    expect(JSON.stringify(progNoTarget.body)).not.toContain('CONFIDENTIAL STAFF NOTE');

    // Set target date 2026-06-15 (Mon Jun 15): slots ahead = Wed Jun 10, Mon Jun 15 (2 slots)
    await request(app)
      .put(`/api/v1/batches/${batch._id}/subject-targets`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targets: [{ subjectId: String(dm._id), targetDate: '2026-06-15' }] });

    // Create holiday AND manual cancel on Wed Jun 10 -> MUST subtract ONLY ONCE (leaves 1 slot: Mon Jun 15)!
    await ensureLecturesForBatch(batch._id, '2026-06-10');
    const wedLec = await Lecture.findOne({ batchId: batch._id, date: '2026-06-10' }).lean();
    await request(app)
      .patch(`/api/v1/lectures/${wedLec._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'cancel', reason: 'Double test' });
    await request(app)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Wed Holiday', kind: 'holiday', fromDate: '2026-06-10', toDate: '2026-06-10' });

    // Add 1 real extra class on Fri Jun 12 -> total available = 2 (Fri Jun 12 + Mon Jun 15)
    await request(app)
      .post('/api/v1/lectures')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: String(batch._id), subjectId: String(dm._id), date: '2026-06-12', startMin: 660, endMin: 720, title: 'Extra' });

    const progTarget = await request(app)
      .get(`/api/v1/batches/${batch._id}/progress`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(progTarget.body.data.progress.subjects[0].forecast.availableSlots).toBe(2);
    expect(progTarget.body.data.progress.subjects[0].forecast.status).toBe('at_risk');
    expect(progTarget.body.data.progress.subjects[0].forecast.extraClassesNeeded).toBe(2);

    // Mark Preprocessing previously covered -> drops remaining from 4 to 1 -> NOW on track!
    await request(app)
      .put(`/api/v1/batches/${batch._id}/previously-covered`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ items: [{ subjectId: String(dm._id), topicId: String(t2Id), note: 'Pre-app' }] });
    const progOnTrack = await request(app)
      .get(`/api/v1/batches/${batch._id}/progress`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(progOnTrack.body.data.progress.subjects[0].forecast.remainingClasses).toBe(1);
    expect(progOnTrack.body.data.progress.subjects[0].forecast.status).toBe('on_track');

    // Past unlogged class: teacher reports "did not happen", admin approves!
    setClock('2026-06-13T04:00:00.000Z'); // Saturday after Fri extra class
    const friExtra = await Lecture.findOne({ batchId: batch._id, date: '2026-06-12', isExtra: true }).lean();
    const rep = await request(app)
      .post(`/api/v1/lectures/${friExtra._id}/report-cancelled`)
      .set('Authorization', `Bearer ${tTok}`)
      .send({ reason: 'Power outage' });
    expect(rep.status).toBe(200);
    expect(rep.body.data.lecture.cancelRequest.status).toBe('pending');

    const conf = await request(app)
      .post(`/api/v1/lectures/${friExtra._id}/confirm-cancel-request`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve' });
    expect(conf.status).toBe(200);
    expect(conf.body.data.lecture.status).toBe('cancelled');
  });
});
