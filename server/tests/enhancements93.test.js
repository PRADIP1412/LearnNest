import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Lecture } from '../src/models/Lecture.js';
import { TeacherLeave } from '../src/models/TeacherLeave.js';
import { PtmSlot } from '../src/models/PtmSlot.js';
import { StudentIdCard } from '../src/models/StudentIdCard.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';

const PREFIX = `e93_${Date.now()}`;

function tok(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 },
    getEnv().JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Section 9.3 — FE3 (PTM), FE12 (Student ID Card QR) & PWA invariants', () => {
  let app;
  const track = {
    users: [],
    courses: [],
    subjects: [],
    batches: [],
    enrollments: [],
    lectures: [],
    leaves: [],
    slots: [],
    cards: [],
  };

  let cachedHash;
  const makeUser = async (overrides) => {
    if (!cachedHash) cachedHash = await bcrypt.hash('Pass93!123', 4);
    const u = await User.create({
      username: `${PREFIX}_${track.users.length}_${Math.random().toString(36).slice(2, 6)}`,
      name: `User ${track.users.length}`,
      role: 'student',
      email: `${PREFIX}_${track.users.length}@example.com`,
      status: 'active',
      passwordHash: cachedHash,
      mustChangePassword: false,
      ...overrides,
    });
    track.users.push(u._id);
    return u;
  };

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI_TEST);
    }
    await Promise.all([PtmSlot.createIndexes(), StudentIdCard.createIndexes()]);
    app = createApp({
      clientUrl: 'http://localhost:5173',
      enableRateLimit: false,
      enableAuthRateLimit: false,
      enablePublicRateLimit: false,
    });
  });

  afterEach(() => {
    resetClock();
  });

  afterAll(async () => {
    resetClock();
    if (track.users.length) {
      await Notification.deleteMany({ userId: { $in: track.users } });
      await ActivityLog.deleteMany({ actorId: { $in: track.users } });
      await PtmSlot.deleteMany({
        $or: [
          { teacherId: { $in: track.users } },
          { 'booking.studentId': { $in: track.users } },
          { 'booking.parentId': { $in: track.users } },
        ],
      });
      await StudentIdCard.deleteMany({ studentId: { $in: track.users } });
    }
    if (track.leaves.length) await TeacherLeave.deleteMany({ _id: { $in: track.leaves } });
    if (track.lectures.length) await Lecture.deleteMany({ _id: { $in: track.lectures } });
    if (track.enrollments.length) await Enrollment.deleteMany({ _id: { $in: track.enrollments } });
    if (track.batches.length) await Batch.deleteMany({ _id: { $in: track.batches } });
    if (track.subjects.length) await Subject.deleteMany({ _id: { $in: track.subjects } });
    if (track.courses.length) await Course.deleteMany({ _id: { $in: track.courses } });
    if (track.users.length) await User.deleteMany({ _id: { $in: track.users } });
  });

  it('PTM: un-generated timetable clash (#2), booking recheck (#1), concurrent double-book & child overlap (#3), cancel preserves record (#4)', async () => {
    setClock(new Date('2027-04-05T04:00:00.000Z')); // Mon 2027-04-05 09:30 IST

    const admin = await makeUser({ role: 'admin', name: 'Admin 93' });
    const t1 = await makeUser({ role: 'teacher', name: 'Teacher One' });
    const t2 = await makeUser({ role: 'teacher', name: 'Teacher Two' });
    const tOut = await makeUser({ role: 'teacher', name: 'Teacher Outside' });
    const p1 = await makeUser({ role: 'parent', name: 'Parent One' });
    const p2 = await makeUser({ role: 'parent', name: 'Parent Two' });
    const pOther = await makeUser({ role: 'parent', name: 'Unlinked Parent' });
    const child = await makeUser({
      role: 'student',
      name: 'Meera Patel',
      studentProfile: { admissionNo: `${PREFIX}_C1`, parentIds: [p1._id, p2._id] },
    });

    const course = await Course.create({ name: `${PREFIX} C10`, medium: 'English', status: 'active' });
    track.courses.push(course._id);
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX} Sci`, status: 'active' });
    const subj2 = await Subject.create({ courseId: course._id, name: `${PREFIX} Eng`, status: 'active' });
    track.subjects.push(subj._id, subj2._id);

    // Un-generated Tuesday timetable slot for t1 (2027-04-06 is day=2 Tue, 10:00-11:00 = 600-660)!
    const batch = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} B1`,
      academicYear: '2027-28',
      capacity: 30,
      activeCount: 1,
      startDate: '2027-04-01',
      endDate: '2027-05-31',
      status: 'active',
      teaching: [
        { subjectId: subj._id, teacherId: t1._id },
        { subjectId: subj2._id, teacherId: t2._id },
      ],
      slots: [
        { day: 2, startMin: 600, endMin: 660, subjectId: subj._id, validFrom: '2027-04-01', validTo: null },
      ],
      revision: 0,
    });
    track.batches.push(batch._id);
    const enr = await Enrollment.create({
      studentId: child._id,
      batchId: batch._id,
      academicYear: '2027-28',
      status: 'active',
      from: '2027-04-01',
    });
    track.enrollments.push(enr._id);

    // Student gets 403 on PTM
    expect((await request(app).get('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(child)}`)).status).toBe(403);

    // Reject past slot
    expect(
      (await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
        date: '2027-04-04', startMin: 900, endMin: 920, mode: 'in_person',
      })).status
    ).toBe(400);

    // Reject invalid online link
    expect(
      (await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
        date: '2027-04-06', startMin: 900, endMin: 920, mode: 'online', locationOrLink: 'http://insecure.example',
      })).status
    ).toBe(400);

    // Meetings #2: reject slot clashing with UN-GENERATED Tuesday timetable class (600-660)!
    const ttClash = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
      date: '2027-04-06', startMin: 615, endMin: 635, mode: 'in_person',
    });
    expect(ttClash.status).toBe(409);

    // Publish valid slots: t1 15:00-15:20 (900-920), t2 15:10-15:30 (910-930), tOut 16:00-16:20
    const s1 = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
      date: '2027-04-06', startMin: 900, endMin: 920, mode: 'online', locationOrLink: 'https://meet.example.com/ptm1',
    });
    const s2 = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t2)}`).send({
      date: '2027-04-06', startMin: 910, endMin: 930, mode: 'phone', locationOrLink: 'Office desk',
    });
    const sOut = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(tOut)}`).send({
      date: '2027-04-06', startMin: 960, endMin: 980, mode: 'in_person',
    });
    expect(s1.status).toBe(201);
    expect(s2.status).toBe(201);
    expect(sOut.status).toBe(201);

    // Parent cannot book with teacher who doesn't teach child, nor for unlinked child
    expect(
      (await request(app).post(`/api/v1/ptm/slots/${sOut.body.data.id}/book`).set('Authorization', `Bearer ${tok(p1)}`).send({ studentId: child._id })).status
    ).toBe(403);
    expect(
      (await request(app).post(`/api/v1/ptm/slots/${s1.body.data.id}/book`).set('Authorization', `Bearer ${tok(pOther)}`).send({ studentId: child._id })).status
    ).toBe(403);

    // Meetings #3: TWO linked parents racing to book OVERLAPPING slots with DIFFERENT teachers for the SAME child!
    const [raceA, raceB] = await Promise.all([
      request(app).post(`/api/v1/ptm/slots/${s1.body.data.id}/book`).set('Authorization', `Bearer ${tok(p1)}`).send({ studentId: child._id }),
      request(app).post(`/api/v1/ptm/slots/${s2.body.data.id}/book`).set('Authorization', `Bearer ${tok(p2)}`).send({ studentId: child._id }),
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([200, 409]);

    const wonSlotId = raceA.status === 200 ? s1.body.data.id : s2.body.data.id;
    const winnerParent = raceA.status === 200 ? p1 : p2;

    // Meetings #4: parent cancels -> original record stays `cancelled` (booking intact), fresh `available` slot created!
    const cancelRes = await request(app)
      .post(`/api/v1/ptm/slots/${wonSlotId}/cancel`)
      .set('Authorization', `Bearer ${tok(winnerParent)}`)
      .send({ reason: 'Timing issue' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.reopenedSlotId).toBeTruthy();

    const oldRec = await PtmSlot.findById(wonSlotId).lean();
    expect(oldRec.status).toBe('cancelled');
    expect(String(oldRec.booking.parentId)).toBe(String(winnerParent._id));

    const freshId = cancelRes.body.data.reopenedSlotId;
    const freshRec = await PtmSlot.findById(freshId).lean();
    expect(freshRec.status).toBe('available');
    expect(freshRec.booking).toBeNull();

    // Concurrent double-booking of the SAME slot -> exactly 1 wins (200), 1 gets 409!
    const [dbl1, dbl2] = await Promise.all([
      request(app).post(`/api/v1/ptm/slots/${freshId}/book`).set('Authorization', `Bearer ${tok(p1)}`).send({ studentId: child._id }),
      request(app).post(`/api/v1/ptm/slots/${freshId}/book`).set('Authorization', `Bearer ${tok(p2)}`).send({ studentId: child._id }),
    ]);
    expect([dbl1.status, dbl2.status].sort()).toEqual([200, 409]);

    // Meetings #1: refuse booking a slot that has a conflictWarning!
    const conflictSlot = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
      date: '2027-04-06', startMin: 1020, endMin: 1040, mode: 'in_person',
    });
    await PtmSlot.updateOne(
      { _id: conflictSlot.body.data.id },
      { $set: { conflictWarning: { kind: 'class', message: 'Late clash', at: new Date() } } }
    );
    expect(
      (await request(app).post(`/api/v1/ptm/slots/${conflictSlot.body.data.id}/book`).set('Authorization', `Bearer ${tok(p1)}`).send({ studentId: child._id })).status
    ).toBe(409);

    // Check notifications created for both sides
    const notifs = await Notification.countDocuments({ userId: { $in: [p1._id, p2._id, t1._id, t2._id] } });
    expect(notifs).toBeGreaterThanOrEqual(2);

    // Meetings #5: Unlinking parent from child cancels that parent's future booked meeting!
    const bookedParent = dbl1.status === 200 ? p1 : p2;
    const remainParent = dbl1.status === 200 ? p2 : p1;
    const unlinkRes = await request(app)
      .patch(`/api/v1/users/${child._id}`)
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ parentIds: [remainParent._id] });
    expect(unlinkRes.status).toBe(200);
    const afterUnlink = await PtmSlot.findById(freshId).lean();
    expect(afterUnlink.status).toBe('cancelled');
    expect(afterUnlink.cancelReason).toContain('unlinked');

    // Re-link bookedParent so no stray state, test approved leave cancels booked slot!
    const sLeave = await request(app).post('/api/v1/ptm/slots').set('Authorization', `Bearer ${tok(t1)}`).send({
      date: '2027-04-07', startMin: 900, endMin: 920, mode: 'in_person',
    });
    expect(sLeave.status).toBe(201);
    const bLeave = await request(app)
      .post(`/api/v1/ptm/slots/${sLeave.body.data.id}/book`)
      .set('Authorization', `Bearer ${tok(remainParent)}`)
      .send({ studentId: child._id });
    expect(bLeave.status).toBe(200);

    const leaveRes = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ teacherId: t1._id, fromDate: '2027-04-07', toDate: '2027-04-07', reason: 'Personal', autoApprove: true });
    expect(leaveRes.status).toBe(201);
    track.leaves.push(leaveRes.body.data.leave.id);

    const afterLeave = await PtmSlot.findById(sLeave.body.data.id).lean();
    expect(afterLeave.status).toBe('cancelled');
    expect(afterLeave.cancelledByLeaveId).toBeTruthy();

    void bookedParent;
  });

  it('ID Card QR: auto-issue first time only (Answer #2), broken photo fallback, verify roles, revoke/reissue & academicYear Expired (#6)', async () => {
    const admin = await makeUser({ role: 'admin', name: 'ID Admin' });
    const teacher = await makeUser({ role: 'teacher', name: 'ID Teacher' });
    const parent = await makeUser({ role: 'parent', name: 'ID Parent' });
    const student = await makeUser({
      role: 'student',
      name: 'Kabir Joshi',
      // Intentionally broken/unreachable URL to verify safe initials fallback!
      avatar: { url: 'https://invalid.local/does-not-exist.png', publicId: 'broken', type: 'image/png', name: 'bad.png', size: 10 },
      studentProfile: { admissionNo: `${PREFIX}_ID1`, parentIds: [parent._id] },
    });

    const course = await Course.create({ name: `${PREFIX} C11`, medium: 'English', status: 'active' });
    track.courses.push(course._id);
    const batch = await Batch.create({
      courseId: course._id, name: `${PREFIX} IDB`, academicYear: '2026-27', capacity: 20, status: 'active',
    });
    track.batches.push(batch._id);
    const enr = await Enrollment.create({
      studentId: student._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01',
    });
    track.enrollments.push(enr._id);

    // First-time student PDF download auto-issues card and returns valid %PDF- bytes (broken photo does NOT crash!)
    const pdfRes = await request(app)
      .get('/api/v1/id-cards/me/pdf')
      .set('Authorization', `Bearer ${tok(student)}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const card1 = await StudentIdCard.findOne({ studentId: student._id, status: 'active' }).lean();
    expect(card1).toBeTruthy();
    expect(card1.token).toBeTruthy();
    expect(card1.token).not.toContain('Kabir');
    expect(card1.token).not.toContain(`${PREFIX}_ID1`);

    // Verification roles: guest 401, student 403, parent 403, teacher 200 valid, admin 200 valid
    expect((await request(app).get(`/api/v1/id-cards/verify/${card1.token}`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/id-cards/verify/${card1.token}`).set('Authorization', `Bearer ${tok(student)}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/id-cards/verify/${card1.token}`).set('Authorization', `Bearer ${tok(parent)}`)).status).toBe(403);

    const vOk = await request(app)
      .get(`/api/v1/id-cards/verify/${card1.token}`)
      .set('Authorization', `Bearer ${tok(teacher)}`);
    expect(vOk.status).toBe(200);
    expect(vOk.body.data.valid).toBe(true);
    expect(vOk.body.data.card.email).toBeUndefined(); // Teacher-safe!

    // ID card #6: academic year mismatch => Expired!
    await Enrollment.updateOne({ _id: enr._id }, { $set: { academicYear: '2027-28' } });
    const vExp = await request(app)
      .get(`/api/v1/id-cards/verify/${card1.token}`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(vExp.body.data.valid).toBe(false);
    expect(vExp.body.data.status).toBe('expired');
    await Enrollment.updateOne({ _id: enr._id }, { $set: { academicYear: '2026-27' } });

    // Inactive student => Not Valid
    await User.updateOne({ _id: student._id }, { $set: { status: 'inactive' } });
    const vInact = await request(app)
      .get(`/api/v1/id-cards/verify/${card1.token}`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(vInact.body.data.valid).toBe(false);
    expect(vInact.body.data.reason).toBe('student_inactive');
    await User.updateOne({ _id: student._id }, { $set: { status: 'active' } });

    // Answer #2: after revocation, student CANNOT auto-issue again (409)!
    const revRes = await request(app)
      .post(`/api/v1/id-cards/${card1._id}/revoke`)
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ reason: 'Lost card' });
    expect(revRes.status).toBe(200);

    const retryStudent = await request(app)
      .get('/api/v1/id-cards/me/pdf')
      .set('Authorization', `Bearer ${tok(student)}`);
    expect(retryStudent.status).toBe(409);

    const vRev = await request(app)
      .get(`/api/v1/id-cards/verify/${card1.token}`)
      .set('Authorization', `Bearer ${tok(admin)}`);
    expect(vRev.body.data.valid).toBe(false);
    expect(vRev.body.data.reason).toBe('revoked');

    // Admin reissue creates a brand-new valid token
    const reissued = await request(app)
      .post(`/api/v1/id-cards/students/${student._id}/reissue`)
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ reason: 'Replacement' });
    expect(reissued.status).toBe(201);
    const card2 = await StudentIdCard.findOne({ studentId: student._id, status: 'active' }).lean();
    expect(card2.token).not.toBe(card1.token);
    expect(
      (await request(app).get(`/api/v1/id-cards/verify/${card2.token}`).set('Authorization', `Bearer ${tok(teacher)}`)).body.data.valid
    ).toBe(true);
  });

  it('PWA static files & safeRedirect guard (#7, #8, #9, #10)', async () => {
    const clientPub = path.resolve(process.cwd(), '../client/public');
    expect(fs.existsSync(path.join(clientPub, 'manifest.webmanifest'))).toBe(true);
    expect(fs.existsSync(path.join(clientPub, 'offline.html'))).toBe(true);
    expect(fs.existsSync(path.join(clientPub, 'sw.js'))).toBe(true);
    expect(fs.existsSync(path.join(clientPub, 'icons/icon-192.png'))).toBe(true);
    expect(fs.existsSync(path.join(clientPub, 'icons/icon-512.png'))).toBe(true);
    expect(fs.existsSync(path.join(clientPub, 'icons/icon-maskable-512.png'))).toBe(true);

    const sw = fs.readFileSync(path.join(clientPub, 'sw.js'), 'utf8');
    expect(sw).toContain("'/api/'");
    expect(sw).toContain("'/socket.io/'");
    expect(sw).toContain("request.headers.has('authorization')");
    expect(sw).toContain("request.mode === 'navigate'");
    expect(sw).toContain("'/offline.html'");
    expect(sw).toContain('SKIP_WAITING');

    const { getSafeInternalPath } = await import('../../client/src/lib/safeRedirect.js');
    expect(getSafeInternalPath('/verify-id/abc123')).toBe('/verify-id/abc123');
    expect(getSafeInternalPath('https://evil.example/phish')).toBeNull();
    expect(getSafeInternalPath('//evil.example/phish')).toBeNull();
    expect(getSafeInternalPath('/\\evil.example')).toBeNull();
    expect(getSafeInternalPath('javascript:alert(1)')).toBeNull();
  });
});
