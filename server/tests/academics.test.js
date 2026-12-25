import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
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
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';

const PREFIX = 't21_';

async function makeUser({
  username,
  role,
  name,
  email,
  password = 'Password@123',
  status = 'active',
  studentProfile,
  teacherProfile,
}) {
  const passwordHash = await bcrypt.hash(password, 4);
  return User.create({
    username: username.toLowerCase(),
    role,
    name: name || username,
    email,
    status,
    passwordHash,
    mustChangePassword: false,
    tokenVersion: 0,
    studentProfile,
    teacherProfile,
  });
}

async function login(app, username, password = 'Password@123') {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ username, password });
  return res.body.data.token;
}

describe('Section 2.1 — Courses, subjects, batches, enrollments, remarks (integration)', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;

  async function cleanup() {
    await Promise.all([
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
    for (const model of [Course, Subject, Batch]) {
      const idxs = await model.collection.indexes().catch(() => []);
      for (const idx of idxs) {
        if (idx.name !== '_id_' && idx.unique && !idx.collation) {
          await model.collection.dropIndex(idx.name).catch(() => {});
        }
      }
    }
    await Promise.all([
      User.syncIndexes(),
      Course.syncIndexes(),
      Subject.syncIndexes(),
      Batch.syncIndexes(),
      Enrollment.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Admin 21' });
    adminToken = await login(app, admin.username);
  });

  it('manages courses, subjects, stable topic IDs, archive rules, and blocks using archived records', async () => {
    const courseRes = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Class 11', stream: 'Science' });
    expect(courseRes.status).toBe(201);
    const courseId = courseRes.body.data.course.id;

    // Duplicate course + stream -> 409
    const dupCourse = await request(app)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Class 11', stream: 'Science' });
    expect(dupCourse.status).toBe(409);

    // Subject with units & topics
    const subjRes = await request(app)
      .post('/api/v1/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId,
        name: 'Physics',
        units: [
          {
            title: 'Mechanics',
            topics: [
              { name: 'Kinematics', estimatedClasses: 2 },
              { name: 'Laws of Motion', estimatedClasses: 3 },
            ],
          },
        ],
      });
    expect(subjRes.status).toBe(201);
    const subjectId = subjRes.body.data.subject.id;
    const detail1 = await request(app)
      .get(`/api/v1/subjects/${subjectId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detail1.status).toBe(200);
    const unit1 = detail1.body.data.subject.units[0];
    const origTopics = unit1.topics;
    expect(origTopics).toHaveLength(2);

    // Edit topic name, reorder & add topic via draft -> confirm — existing _id must stay identical!
    const saveDraft = await request(app)
      .put(`/api/v1/subjects/${subjectId}/syllabus/draft`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        expectedRevision: detail1.body.data.subject.revision,
        units: [
          {
            _id: unit1._id,
            title: 'Mechanics',
            topics: [
              { _id: origTopics[1]._id, name: 'Newton Laws', estimatedClasses: 3 },
              { _id: origTopics[0]._id, name: 'Kinematics 1D', estimatedClasses: 2 },
              { name: 'Work & Energy', estimatedClasses: 2 },
            ],
          },
        ],
      });
    expect(saveDraft.status).toBe(200);
    const pubRes = await request(app)
      .post(`/api/v1/subjects/${subjectId}/syllabus/confirm`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ expectedRevision: saveDraft.body.data.revision });
    expect(pubRes.status).toBe(200);
    const updatedTopics = pubRes.body.data.subject.units[0].topics;
    expect(updatedTopics[0]._id).toBe(origTopics[1]._id);
    expect(updatedTopics[0].name).toBe('Newton Laws');
    expect(updatedTopics[1]._id).toBe(origTopics[0]._id);

    // Archive course when no batches -> allowed, then blocks new subject/batch
    const archCourse = await request(app)
      .patch(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'archived' });
    expect(archCourse.status).toBe(200);

    const subjInArchived = await request(app)
      .post('/api/v1/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: 'Chemistry' });
    expect(subjInArchived.status).toBe(400);

    const batchInArchived = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId, name: 'Batch X', academicYear: '2026-27', capacity: 10 });
    expect(batchInArchived.status).toBe(400);

    // Restore course, archive subject, verify archived subject cannot be assigned to batch
    await request(app)
      .patch(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'active' });
    await request(app)
      .patch(`/api/v1/subjects/${subjectId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'archived' });

    const teacher = await makeUser({
      username: `${PREFIX}t_arch`,
      role: 'teacher',
      teacherProfile: { subjectIds: [subjectId] },
    });

    const batchWithArchSubj = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId,
        name: 'Batch Arch',
        academicYear: '2026-27',
        capacity: 10,
        teaching: [{ subjectId, teacherId: String(teacher._id) }],
      });
    expect(batchWithArchSubj.status).toBe(400);
    expect(batchWithArchSubj.body.error.code).toBe('SUBJECT_ARCHIVED');
  });

  it('validates academic year, teaching qualification, availability overlap, capacity, and archive locks', async () => {
    const c1 = await Course.create({ name: 'Class 11', stream: 'Science' });
    const c2 = await Course.create({ name: 'Class 12', stream: 'Science' });
    const physics = await Subject.create({ courseId: c1._id, name: 'Physics' });
    const bio12 = await Subject.create({ courseId: c2._id, name: 'Biology' });

    const teacher = await makeUser({
      username: `${PREFIX}t_qual`,
      role: 'teacher',
      name: 'Teacher Qual',
    });

    // Invalid academic year format
    const badYear = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courseId: String(c1._id), name: 'Bad', academicYear: '2026-28', capacity: 5 });
    expect(badYear.status).toBe(400);

    // Unqualified teacher rejected
    const unqual = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId: String(c1._id),
        name: 'Batch A',
        academicYear: '2026-27',
        capacity: 2,
        teaching: [{ subjectId: String(physics._id), teacherId: String(teacher._id) }],
      });
    expect(unqual.status).toBe(400);
    expect(unqual.body.error.code).toBe('TEACHER_NOT_QUALIFIED');

    // Overlapping availability rejected
    const badAvail = await request(app)
      .patch(`/api/v1/users/${teacher._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        teacherProfile: {
          subjectIds: [String(physics._id)],
          availability: [
            { day: 1, startMin: 540, endMin: 660 },
            { day: 1, startMin: 600, endMin: 720 },
          ],
        },
      });
    expect(badAvail.status).toBe(400);
    expect(badAvail.body.error.code).toBe('AVAILABILITY_OVERLAP');

    // Set qualification & valid availability
    const goodTeacher = await request(app)
      .patch(`/api/v1/users/${teacher._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        teacherProfile: {
          subjectIds: [String(physics._id)],
          availability: [
            { day: 1, startMin: 540, endMin: 660 },
            { day: 1, startMin: 660, endMin: 780 },
          ],
        },
      });
    expect(goodTeacher.status).toBe(200);

    // Subject from another course rejected
    const wrongCourse = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId: String(c1._id),
        name: 'Batch A',
        academicYear: '2026-27',
        capacity: 2,
        teaching: [{ subjectId: String(bio12._id), teacherId: String(teacher._id) }],
      });
    expect(wrongCourse.status).toBe(400);
    expect(wrongCourse.body.error.code).toBe('SUBJECT_COURSE_MISMATCH');

    // Valid batch creation
    const batchRes = await request(app)
      .post('/api/v1/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId: String(c1._id),
        name: 'Batch A',
        academicYear: '2026-27',
        capacity: 2,
        teaching: [{ subjectId: String(physics._id), teacherId: String(teacher._id) }],
      });
    expect(batchRes.status).toBe(201);
    const batchId = batchRes.body.data.batch.id;

    // Cannot archive course or subject while batch is active
    expect(
      (
        await request(app)
          .patch(`/api/v1/courses/${c1._id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'archived' })
      ).status
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`/api/v1/subjects/${physics._id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'archived' })
      ).status
    ).toBe(409);

    // Cannot deactivate assigned teacher or remove their actively assigned subject
    expect(
      (
        await request(app)
          .patch(`/api/v1/users/${teacher._id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'inactive' })
      ).status
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`/api/v1/users/${teacher._id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ teacherProfile: { subjectIds: [] } })
      ).status
    ).toBe(409);

    // Duplicate subject in teaching rejected
    const dupTeach = await request(app)
      .patch(`/api/v1/batches/${batchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        teaching: [
          { subjectId: String(physics._id), teacherId: String(teacher._id) },
          { subjectId: String(physics._id), teacherId: String(teacher._id) },
        ],
      });
    expect(dupTeach.status).toBe(400);
  });

  it('handles racing enrollments for the last seat atomically and prevents duplicate active year enrollments', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const batch = await Batch.create({
      courseId: course._id,
      name: 'One Seat Batch',
      academicYear: '2026-27',
      capacity: 1,
      activeCount: 0,
    });
    const s1 = await makeUser({ username: `${PREFIX}s1`, role: 'student', name: 'S1' });
    const s2 = await makeUser({ username: `${PREFIX}s2`, role: 'student', name: 'S2' });

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/enrollments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ studentId: String(s1._id), batchId: String(batch._id) }),
      request(app)
        .post('/api/v1/enrollments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ studentId: String(s2._id), batchId: String(batch._id) }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const refreshedBatch = await Batch.findById(batch._id).lean();
    expect(refreshedBatch.activeCount).toBe(1);

    // Cannot lower capacity below activeCount
    const badCap = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ capacity: 0 });
    expect(badCap.status).toBe(400);

    // Cannot change academicYear or courseId after enrollment
    const lockYear = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ academicYear: '2027-28' });
    expect(lockYear.status).toBe(409);

    // Cannot archive batch with active students
    const archBatch = await request(app)
      .patch(`/api/v1/batches/${batch._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'archived' });
    expect(archBatch.status).toBe(409);

    // Cannot deactivate enrolled student
    const enrolledStudentId =
      r1.status === 201 ? s1._id : s2._id;
    const deactStud = await request(app)
      .patch(`/api/v1/users/${enrolledStudentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'inactive' });
    expect(deactStud.status).toBe(409);
  });

  it('enforces transfer/promote rules, rollback when target full, double-click safety, concession & subject prompts, and withdraw/re-enroll', async () => {
    const c11 = await Course.create({ name: 'Class 11', stream: 'Science' });
    const c12 = await Course.create({ name: 'Class 12', stream: 'Science' });
    const phy11 = await Subject.create({ courseId: c11._id, name: 'Physics 11' });
    const phy12 = await Subject.create({ courseId: c12._id, name: 'Physics 12' });

    const b1 = await Batch.create({
      courseId: c11._id,
      name: '11-A',
      academicYear: '2026-27',
      capacity: 5,
      activeCount: 0,
    });
    const b2Full = await Batch.create({
      courseId: c11._id,
      name: '11-Full',
      academicYear: '2026-27',
      capacity: 1,
      activeCount: 1,
    });
    const b3Open = await Batch.create({
      courseId: c11._id,
      name: '11-B',
      academicYear: '2026-27',
      capacity: 5,
      activeCount: 0,
    });
    const bNextYear = await Batch.create({
      courseId: c12._id,
      name: '12-A',
      academicYear: '2027-28',
      capacity: 5,
      activeCount: 0,
    });

    const student = await makeUser({ username: `${PREFIX}move_s`, role: 'student', name: 'Mover' });

    // Enroll with 20% concession & phy11
    const enrollRes = await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: String(student._id),
        batchId: String(b1._id),
        concessionPercent: 20,
        subjectIds: [String(phy11._id)],
      });
    expect(enrollRes.status).toBe(201);
    const enrollmentId = enrollRes.body.data.enrollment.id;

    // Moving to same batch -> 400
    expect(
      (
        await request(app)
          .post(`/api/v1/enrollments/${enrollmentId}/move`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ mode: 'transfer', targetBatchId: String(b1._id), concessionPercent: 20 })
      ).status
    ).toBe(400);

    // Transfer to later year rejected; promote to same year rejected
    expect(
      (
        await request(app)
          .post(`/api/v1/enrollments/${enrollmentId}/move`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ mode: 'transfer', targetBatchId: String(bNextYear._id), subjectIds: [String(phy12._id)], concessionPercent: 0 })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .post(`/api/v1/enrollments/${enrollmentId}/move`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ mode: 'promote', targetBatchId: String(b3Open._id), concessionPercent: 0 })
      ).status
    ).toBe(400);

    // Promote without choosing target subjects -> 409 SUBJECTS_REQUIRED_FOR_TARGET
    const needSubj = await request(app)
      .post(`/api/v1/enrollments/${enrollmentId}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'promote', targetBatchId: String(bNextYear._id), concessionPercent: 20 });
    expect(needSubj.status).toBe(409);
    expect(needSubj.body.error.code).toBe('SUBJECTS_REQUIRED_FOR_TARGET');

    // Transfer without concession decision -> 409 CONCESSION_DECISION_REQUIRED
    const needConcession = await request(app)
      .post(`/api/v1/enrollments/${enrollmentId}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'transfer', targetBatchId: String(b3Open._id) });
    expect(needConcession.status).toBe(409);
    expect(needConcession.body.error.code).toBe('CONCESSION_DECISION_REQUIRED');

    // Transfer rollback when target batch is full!
    const fullMove = await request(app)
      .post(`/api/v1/enrollments/${enrollmentId}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'transfer', targetBatchId: String(b2Full._id), concessionPercent: 20 });
    expect(fullMove.status).toBe(409);
    expect(fullMove.body.error.code).toBe('BATCH_FULL');
    expect((await Enrollment.findById(enrollmentId).lean()).status).toBe('active');
    expect((await Batch.findById(b1._id).lean()).activeCount).toBe(1);
    expect((await Batch.findById(b2Full._id).lean()).activeCount).toBe(1);

    // Double-click concurrent transfer: exactly 1 succeeds, 1 fails 409, counts stay exact!
    const [m1, m2] = await Promise.all([
      request(app)
        .post(`/api/v1/enrollments/${enrollmentId}/move`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ mode: 'transfer', targetBatchId: String(b3Open._id), concessionPercent: 20 }),
      request(app)
        .post(`/api/v1/enrollments/${enrollmentId}/move`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ mode: 'transfer', targetBatchId: String(b3Open._id), concessionPercent: 20 }),
    ]);
    expect([m1.status, m2.status].sort()).toEqual([200, 409]);
    expect((await Batch.findById(b1._id).lean()).activeCount).toBe(0);
    expect((await Batch.findById(b3Open._id).lean()).activeCount).toBe(1);

    const transferredEnrollmentId =
      m1.status === 200 ? m1.body.data.enrollment.id : m2.body.data.enrollment.id;

    // Promote to next year
    const promo = await request(app)
      .post(`/api/v1/enrollments/${transferredEnrollmentId}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        mode: 'promote',
        targetBatchId: String(bNextYear._id),
        subjectIds: [String(phy12._id)],
        concessionPercent: 10,
      });
    expect(promo.status).toBe(200);
    const promoId = promo.body.data.enrollment.id;

    // Double-close safety
    const [cl1, cl2] = await Promise.all([
      request(app)
        .post(`/api/v1/enrollments/${promoId}/close`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Moving away' }),
      request(app)
        .post(`/api/v1/enrollments/${promoId}/close`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Moving away' }),
    ]);
    expect([cl1.status, cl2.status].sort()).toEqual([200, 409]);
    expect((await Batch.findById(bNextYear._id).lean()).activeCount).toBe(0);
    const withdrawnStudent = await User.findById(student._id).lean();
    expect(withdrawnStudent.studentProfile.leftReason).toBe('Moving away');

    // Re-enroll clears leftOn & leftReason while keeping history!
    const reEnroll = await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: String(student._id), batchId: String(bNextYear._id) });
    expect(reEnroll.status).toBe(201);
    const reEnrolledStudent = await User.findById(student._id).lean();
    expect(reEnrolledStudent.studentProfile.leftOn).toBeUndefined();
    expect(reEnrolledStudent.studentProfile.leftReason).toBeUndefined();

    const historyCount = await Enrollment.countDocuments({ studentId: student._id });
    expect(historyCount).toBe(4); // active + transferred + promoted + left

    // Step 0: GET /enrollments filters & admin-only check
    const listRes = await request(app)
      .get(`/api/v1/enrollments?studentId=${student._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.enrollments).toHaveLength(4);
    expect(listRes.body.meta.total).toBe(4);

    // Step 0: duplicate active enrollment in same academic year across two open batches -> 409 ALREADY_ENROLLED
    const bSecondOpen = await Batch.create({
      courseId: c12._id,
      name: '12-B',
      academicYear: '2027-28',
      capacity: 5,
      activeCount: 0,
    });
    const dupYearRes = await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: String(student._id), batchId: String(bSecondOpen._id) });
    expect(dupYearRes.status).toBe(409);
    expect(dupYearRes.body.error.code).toBe('ALREADY_ENROLLED');

    // Non-admin blocked from GET /enrollments
    const sTok = await login(app, student.username);
    expect(
      (await request(app).get('/api/v1/enrollments').set('Authorization', `Bearer ${sTok}`)).status
    ).toBe(403);

    // Step 0: promote rollback when target academic year already has an active enrollment
    const bEarlier = await Batch.create({
      courseId: c11._id,
      name: '11-Early',
      academicYear: '2026-27',
      capacity: 5,
      activeCount: 0,
    });
    const sPromo = await makeUser({ username: `${PREFIX}promo_clash`, role: 'student', name: 'Promo Clash' });
    const eEarly = await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: String(sPromo._id), batchId: String(bEarlier._id) });
    await Enrollment.create({
      studentId: sPromo._id,
      batchId: bSecondOpen._id,
      academicYear: '2027-28',
      status: 'active',
      from: '2027-06-01',
    });
    const clashPromote = await request(app)
      .post(`/api/v1/enrollments/${eEarly.body.data.enrollment.id}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'promote', targetBatchId: String(bNextYear._id), concessionPercent: 0 });
    expect(clashPromote.status).toBe(409);
    expect(clashPromote.body.error.code).toBe('ALREADY_ENROLLED');
    expect((await Batch.findById(bEarlier._id).lean()).activeCount).toBe(1);
    expect((await Batch.findById(bNextYear._id).lean()).activeCount).toBe(1);
  });

  it('enforces role privacy, teacher access revocation after transfer, remarks visibility, and activity logs', async () => {
    const course = await Course.create({ name: 'Class 11', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });

    const t1 = await makeUser({
      username: `${PREFIX}t1`,
      role: 'teacher',
      name: 'Teacher One',
      teacherProfile: { subjectIds: [phy._id] },
    });
    const t2 = await makeUser({
      username: `${PREFIX}t2`,
      role: 'teacher',
      name: 'Teacher Two',
      teacherProfile: { subjectIds: [phy._id] },
    });
    const parent = await makeUser({ username: `${PREFIX}p1`, role: 'parent', name: 'Parent One' });
    const student = await makeUser({
      username: `${PREFIX}stud`,
      role: 'student',
      name: 'Student One',
      email: 'private@example.com',
      studentProfile: {
        admissionNo: `${PREFIX}ADM9`,
        parentIds: [parent._id],
        address: 'Secret Addr',
        dob: '2010-01-01',
      },
    });
    const classmate = await makeUser({
      username: `${PREFIX}mate`,
      role: 'student',
      name: 'Classmate Two',
      email: 'mate-private@example.com',
    });

    const b1 = await Batch.create({
      courseId: course._id,
      name: 'B1',
      academicYear: '2026-27',
      capacity: 10,
      teaching: [{ subjectId: phy._id, teacherId: t1._id }],
    });
    const b2 = await Batch.create({
      courseId: course._id,
      name: 'B2',
      academicYear: '2026-27',
      capacity: 10,
      teaching: [{ subjectId: phy._id, teacherId: t2._id }],
    });

    const e1 = await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: String(student._id), batchId: String(b1._id), concessionPercent: 25 });
    await request(app)
      .post('/api/v1/enrollments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: String(classmate._id), batchId: String(b1._id) });

    const t1Token = await login(app, t1.username);
    const t2Token = await login(app, t2.username);
    const pToken = await login(app, parent.username);
    const sToken = await login(app, student.username);

    // Teacher 1 sees B1 (limited student fields: NO concession, NO address/email/dob/documents/consent)
    const t1Batch = await request(app)
      .get(`/api/v1/batches/${b1._id}`)
      .set('Authorization', `Bearer ${t1Token}`);
    expect(t1Batch.status).toBe(200);
    const row = t1Batch.body.data.batch.students.find((x) => x.studentId === String(student._id));
    expect(row.concessionPercent).toBeUndefined();
    expect(row.feePlanId).toBeUndefined();
    expect(row.email).toBeUndefined();
    expect(row.address).toBeUndefined();

    // Teacher 2 cannot access B1 or add remark to B1 student
    expect(
      (await request(app).get(`/api/v1/batches/${b1._id}`).set('Authorization', `Bearer ${t2Token}`))
        .status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/users/${student._id}/remarks`)
          .set('Authorization', `Bearer ${t2Token}`)
          .send({ text: 'Unauthorized remark', visibleToParent: true })
      ).status
    ).toBe(403);

    // Teacher 1 adds one private remark & one parent-visible remark
    expect(
      (
        await request(app)
          .post(`/api/v1/users/${student._id}/remarks`)
          .set('Authorization', `Bearer ${t1Token}`)
          .send({ text: 'Internal staff note', visibleToParent: false })
      ).status
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/v1/users/${student._id}/remarks`)
          .set('Authorization', `Bearer ${t1Token}`)
          .send({ text: 'Great improvement!', visibleToParent: true })
      ).status
    ).toBe(201);

    // Parent sees ONLY visibleToParent remark
    const parentView = await request(app)
      .get(`/api/v1/users/${student._id}`)
      .set('Authorization', `Bearer ${pToken}`);
    expect(parentView.status).toBe(200);
    expect(parentView.body.data.user.studentProfile.remarks).toHaveLength(1);
    expect(parentView.body.data.user.studentProfile.remarks[0].text).toBe('Great improvement!');

    // Student NEVER receives remarks or classmates' private data from ANY endpoint
    const sMe = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${sToken}`);
    expect(sMe.body.data.user.studentProfile?.remarks).toBeUndefined();
    const sLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ username: student.username, password: 'Password@123' });
    expect(sLogin.body.data.user.studentProfile?.remarks).toBeUndefined();
    const sBatch = await request(app)
      .get(`/api/v1/batches/${b1._id}`)
      .set('Authorization', `Bearer ${sToken}`);
    expect(sBatch.status).toBe(200);
    expect(sBatch.body.data.batch.students).toBeUndefined();
    expect(JSON.stringify(sBatch.body)).not.toContain('mate-private@example.com');

    // Transfer student from B1 (t1) -> B2 (t2): t1 IMMEDIATELY loses access!
    const moved = await request(app)
      .post(`/api/v1/enrollments/${e1.body.data.enrollment.id}/move`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mode: 'transfer', targetBatchId: String(b2._id), concessionPercent: 25 });
    expect(moved.status).toBe(200);

    expect(
      (await request(app).get(`/api/v1/users/${student._id}`).set('Authorization', `Bearer ${t1Token}`))
        .status
    ).toBe(403);
    expect(
      (await request(app).get(`/api/v1/users/${student._id}`).set('Authorization', `Bearer ${t2Token}`))
        .status
    ).toBe(200);

    // Activity logs recorded for academic changes
    const logCount = await ActivityLog.countDocuments({});
    expect(logCount).toBeGreaterThanOrEqual(5);
  });
});
