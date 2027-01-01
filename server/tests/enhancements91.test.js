import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { setClock, resetClock } from '../src/utils/clock.js';
import { scoreDoubtMatch, tokenizeForDoubtMatch } from '../src/utils/textMatch.js';
import { User } from '../src/models/User.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { Enrollment } from '../src/models/Enrollment.js';
import { Doubt } from '../src/models/Doubt.js';
import { SharedDoubt } from '../src/models/SharedDoubt.js';
import { Question } from '../src/models/Question.js';
import { Test } from '../src/models/Test.js';
import { Attempt } from '../src/models/Attempt.js';
import { Lecture } from '../src/models/Lecture.js';
import { Material } from '../src/models/Material.js';
import { WatchProgress } from '../src/models/WatchProgress.js';
import { RevisionItem } from '../src/models/RevisionItem.js';
import { ActivityLog } from '../src/models/ActivityLog.js';

const PREFIX = `e91_${Date.now()}`;

function tok(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, tv: user.tokenVersion || 0 },
    getEnv().JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Section 9.1 — FE7 (Similar Doubts, Response Times) & FE6 (Learning Path, Video Timestamps)', () => {
  let app;
  const track = {
    users: [],
    courses: [],
    subjects: [],
    batches: [],
    enrollments: [],
    doubts: [],
    questions: [],
    tests: [],
    lectures: [],
    materials: [],
  };

  const makeUser = async (overrides) => {
    const pw = await bcrypt.hash('Pass91!123', 4);
    const u = await User.create({
      username: `${PREFIX}_${track.users.length}_${Math.random().toString(36).slice(2, 6)}`,
      name: 'User 91',
      role: 'student',
      email: `${PREFIX}_${track.users.length}@example.com`,
      status: 'active',
      passwordHash: pw,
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
    await SharedDoubt.createIndexes();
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
    await SharedDoubt.deleteMany({ sourceDoubtId: { $in: track.doubts } });
    await Doubt.deleteMany({ _id: { $in: track.doubts } });
    await RevisionItem.deleteMany({ studentId: { $in: track.users } });
    await Attempt.deleteMany({ testId: { $in: track.tests } });
    await Test.deleteMany({ _id: { $in: track.tests } });
    await Question.deleteMany({ _id: { $in: track.questions } });
    await WatchProgress.deleteMany({ lectureId: { $in: track.lectures } });
    await Lecture.deleteMany({ _id: { $in: track.lectures } });
    await Material.deleteMany({ _id: { $in: track.materials } });
    await Enrollment.deleteMany({ _id: { $in: track.enrollments } });
    await Batch.deleteMany({ _id: { $in: track.batches } });
    await Subject.deleteMany({ _id: { $in: track.subjects } });
    await Course.deleteMany({ _id: { $in: track.courses } });
    await ActivityLog.deleteMany({ actorId: { $in: track.users } });
    await User.deleteMany({ _id: { $in: track.users } });
  });

  it('pure Unicode matcher handles English, Gujarati & Hindi and requires same topic OR >= 2 shared words (#5)', () => {
    const guTokens = tokenizeForDoubtMatch('ગણિત માં દ્વિઘાત સમીકરણ કેમ ઉકેલવું?');
    expect(guTokens).toContain('દ્વિઘાત');
    expect(guTokens).toContain('સમીકરણ');
    expect(guTokens).not.toContain('માં');
    expect(guTokens).not.toContain('કેમ');

    const hiTokens = tokenizeForDoubtMatch('त्रिकोणमिति और साइन थीटा का सूत्र बताओ');
    expect(hiTokens).toContain('त्रिकोणमिति');
    expect(hiTokens).toContain('साइन');
    expect(hiTokens).not.toContain('और');

    // Only 1 shared word and different topic -> REJECTED (#5)
    expect(
      scoreDoubtMatch({
        queryTopicId: 't1',
        queryTokens: ['quadratic', 'roots'],
        candidateTopicId: 't2',
        candidateTokens: ['quadratic', 'parabola'],
      })
    ).toBeNull();

    // 2 shared meaningful words (Gujarati) and different topic -> MATCHED!
    const guMatch = scoreDoubtMatch({
      queryTopicId: 't1',
      queryTokens: guTokens,
      candidateTopicId: 't2',
      candidateTokens: tokenizeForDoubtMatch('દ્વિઘાત સમીકરણ ના બીજ'),
    });
    expect(guMatch).not.toBeNull();
    expect(guMatch.sharedCount).toBeGreaterThanOrEqual(2);

    // Same topic even with 0 overlapping words -> MATCHED!
    const topicMatch = scoreDoubtMatch({
      queryTopicId: 't1',
      queryTokens: ['alpha'],
      candidateTopicId: 't1',
      candidateTokens: ['beta'],
    });
    expect(topicMatch).not.toBeNull();
    expect(topicMatch.sameTopic).toBe(true);
  });

  it('Similar solved doubts: privacy, share/edit vs unshare (#3), POST /similar (#4), copy-chain open-test guard (#1), source status guard (#2) & follow-up race (#2)', async () => {
    const admin = await makeUser({ role: 'admin', name: 'E91 Admin' });
    const tA = await makeUser({ role: 'teacher', name: 'Teacher A' });
    const tCo = await makeUser({ role: 'teacher', name: 'Co Teacher' });
    const tOther = await makeUser({ role: 'teacher', name: 'Other Teacher' });
    const stu1 = await makeUser({ role: 'student', name: 'Private Student One' });
    const stu2 = await makeUser({ role: 'student', name: 'Student Two' });
    const parent = await makeUser({ role: 'parent', name: 'Parent One' });

    const course = await Course.create({ name: `${PREFIX} C1`, medium: 'English', status: 'active' });
    track.courses.push(course._id);
    const topic1 = new mongoose.Types.ObjectId();
    const topic2 = new mongoose.Types.ObjectId();
    const subj = await Subject.create({
      courseId: course._id,
      name: `${PREFIX} Maths`,
      units: [{ _id: new mongoose.Types.ObjectId(), title: 'Algebra', order: 0, status: 'active', topics: [
        { _id: topic1, name: 'Quadratic', order: 0, estimatedClasses: 2, status: 'active' },
        { _id: topic2, name: 'Linear', order: 1, estimatedClasses: 2, status: 'active' },
      ] }],
    });
    const otherSubj = await Subject.create({ courseId: course._id, name: `${PREFIX} Bio` });
    track.subjects.push(subj._id, otherSubj._id);

    const b1 = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} B1`,
      academicYear: '2026-27',
      capacity: 10,
      teaching: [
        { subjectId: subj._id, teacherId: tA._id },
        { subjectId: otherSubj._id, teacherId: tCo._id },
      ],
    });
    const b2 = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} B2`,
      academicYear: '2026-27',
      capacity: 10,
      teaching: [{ subjectId: subj._id, teacherId: tCo._id }],
    });
    // Also add tCo to b1 with subj so we can test #3 (non-assigned teacher currently teaching that subject in THAT batch!)
    await Batch.updateOne({ _id: b1._id }, { $push: { teaching: { subjectId: subj._id, teacherId: tCo._id } } });
    track.batches.push(b1._id, b2._id);

    const [e1, e2] = await Enrollment.create([
      { studentId: stu1._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [subj._id] },
      { studentId: stu2._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [otherSubj._id] },
    ]);
    track.enrollments.push(e1._id, e2._id);

    // Doubt 1: answered normal doubt with private image
    const d1 = await Doubt.create({
      studentId: stu1._id,
      batchId: b1._id,
      subjectId: subj._id,
      topicId: topic2,
      title: 'Solve quadratic discriminant formula',
      text: 'Private student text from Private Student One',
      images: [{ url: 'authenticated://image/x', publicId: 'learnnest/learnnest_test/doubts/x/a.png', type: 'image/png', name: 'a.png', size: 100 }],
      assignedTo: tA._id,
      status: 'assigned',
      assignedAt: new Date(),
    });
    track.doubts.push(d1._id);

    // Cannot share while `assigned` (409)
    expect((await request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(tA)}`).send({
      title: 'Discriminant formula',
      questionText: 'How to solve quadratic discriminant?',
      answerText: 'Use D = b^2 - 4ac.',
    })).status).toBe(409);

    // Mark answered via teacher reply
    await Doubt.updateOne({ _id: d1._id }, { $set: { status: 'answered', lastAnsweredAt: new Date() } });

    // Student, parent, tOther, and non-assigned co-teacher tCo CANNOT share/edit (#3)!
    for (const badUser of [stu1, parent, tOther, tCo]) {
      const r = await request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(badUser)}`).send({
        title: 'Discriminant formula',
        questionText: 'How to solve quadratic discriminant?',
        answerText: 'Use D = b^2 - 4ac.',
      });
      expect(r.status).toBe(403);
    }

    // Assigned teacher teaching subject in batch CAN share cleaned copy
    const sharedRes = await request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(tA)}`).send({
      title: 'Quadratic discriminant formula',
      questionText: 'How to compute quadratic discriminant formula?',
      answerText: 'Compute D = b^2 - 4ac.',
    });
    expect(sharedRes.status).toBe(201);
    const sharedId = sharedRes.body.data.shared.id;
    const rawShared = await SharedDoubt.findById(sharedId).lean();
    expect(rawShared.studentId).toBeUndefined();
    expect(rawShared.studentName).toBeUndefined();
    expect(rawShared.images).toBeUndefined();

    // Student 1 (takes subj) queries POST /doubts/similar -> matches with 2+ words even on different topic!
    const simOk = await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu1)}`).send({
      subjectId: String(subj._id),
      title: 'quadratic discriminant',
      text: 'help me understand',
    });
    expect(simOk.status).toBe(200);
    expect(simOk.body.data).toHaveLength(1);
    expect(simOk.body.data[0].studentId).toBeUndefined();
    expect(simOk.body.data[0].sourceDoubtId).toBeUndefined();
    expect(JSON.stringify(simOk.body.data[0])).not.toContain('Private Student One');

    // Only 1 shared word without topic match -> 0 results (#5)
    const simOneWord = await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu1)}`).send({
      subjectId: String(subj._id),
      title: 'quadratic graph',
      text: 'shape',
    });
    expect(simOneWord.status).toBe(200);
    expect(simOneWord.body.data).toHaveLength(0);

    // Student 2 does NOT take subj -> 403!
    expect((await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu2)}`).send({
      subjectId: String(subj._id),
      title: 'quadratic discriminant',
    })).status).toBe(403);

    // Addition #2: If source doubt status drops out of answered/resolved directly in DB, read HIDES shared copy!
    await Doubt.updateOne({ _id: d1._id }, { $set: { status: 'assigned' } });
    const hiddenCheck = await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu1)}`).send({
      subjectId: String(subj._id),
      title: 'quadratic discriminant',
    });
    expect(hiddenCheck.body.data).toHaveLength(0);
    await Doubt.updateOne({ _id: d1._id }, { $set: { status: 'answered' } });

    // Addition #3: Co-teacher tCo CAN see shared list (without sourceDoubtId!) and unshare,
    // while private GET /doubts/:id remains 403!
    expect((await request(app).get(`/api/v1/doubts/${d1._id}`).set('Authorization', `Bearer ${tok(tCo)}`)).status).toBe(403);
    const sharedList = await request(app).get('/api/v1/doubts/shared').set('Authorization', `Bearer ${tok(tCo)}`);
    expect(sharedList.status).toBe(200);
    expect(sharedList.body.data).toHaveLength(1);
    expect(sharedList.body.data[0].sourceDoubtId).toBeUndefined();
    const unshareRes = await request(app).delete(`/api/v1/doubts/shared/${sharedId}`).set('Authorization', `Bearer ${tok(tCo)}`);
    expect(unshareRes.status).toBe(200);
    expect(await SharedDoubt.countDocuments({ _id: sharedId })).toBe(0);

    // Re-share then test share vs follow-up race (#2): student follow-up auto-unshares!
    await request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(tA)}`).send({
      title: 'Quadratic discriminant formula',
      questionText: 'How to compute quadratic discriminant formula?',
      answerText: 'D = b^2 - 4ac.',
    });
    expect(await SharedDoubt.countDocuments({ sourceDoubtId: d1._id })).toBe(1);
    await Promise.all([
      request(app).post(`/api/v1/doubts/${d1._id}/replies`).set('Authorization', `Bearer ${tok(stu1)}`).send({ text: 'Still confused!' }),
      request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(tA)}`).send({
        title: 'Race share',
        questionText: 'Race question',
        answerText: 'Race answer',
      }),
    ]);
    const finalDoubt = await Doubt.findById(d1._id).lean();
    expect(finalDoubt.status).toBe('assigned');
    // Regardless of ordering, reading similar MUST return 0 because source doubt is now `assigned`!
    const afterRace = await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu1)}`).send({
      subjectId: String(subj._id),
      title: 'Quadratic discriminant formula',
    });
    expect(afterRace.body.data).toHaveLength(0);

    // Addition #1: Copy-chain open-test guard (`replacesQuestionId` BOTH directions!)
    const o1 = new mongoose.Types.ObjectId();
    const o2 = new mongoose.Types.ObjectId();
    const qOrig = await Question.create({
      subjectId: subj._id,
      topicId: topic1,
      type: 'single',
      text: `${PREFIX} Orig Q`,
      normalizedText: `${PREFIX} orig q`,
      options: [{ _id: o1, text: 'A' }, { _id: o2, text: 'B' }],
      correct: [o1],
      approved: true,
      createdBy: tA._id,
    });
    const qCopy = await Question.create({
      subjectId: subj._id,
      topicId: topic1,
      type: 'single',
      text: `${PREFIX} Copy Q`,
      normalizedText: `${PREFIX} copy q`,
      options: [{ _id: o1, text: 'A' }, { _id: o2, text: 'B' }],
      correct: [o1],
      replacesQuestionId: qOrig._id,
      approved: true,
      createdBy: tA._id,
    });
    track.questions.push(qOrig._id, qCopy._id);

    const dQ = await Doubt.create({
      studentId: stu1._id,
      batchId: b1._id,
      subjectId: subj._id,
      topicId: topic1,
      title: 'Chain question doubt',
      text: 'Question copy chain test',
      sourceRef: { kind: 'test_question', refId: qOrig._id, label: 'Q1' },
      assignedTo: tA._id,
      status: 'answered',
      lastAnsweredAt: new Date(),
    });
    track.doubts.push(dQ._id);

    // Share succeeds while no copy is in an open test
    const qShareOk = await request(app).post(`/api/v1/doubts/${dQ._id}/share`).set('Authorization', `Bearer ${tok(admin)}`).send({
      title: 'Chain question explanation',
      questionText: 'Chain question test',
      answerText: 'Option A is right.',
    });
    expect(qShareOk.status).toBe(201);

    // Now put qCopy (DESCENDANT!) into an OPEN published test in b2 -> BOTH read & share must BLOCK!
    const openCopyTest = await Test.create({
      title: `${PREFIX} Open Copy Test`,
      kind: 'test',
      batchIds: [b2._id],
      subjectId: subj._id,
      published: true,
      durationMin: 15,
      maxMarks: 2,
      opensAt: new Date(Date.now() - 3600_000),
      closesAt: new Date(Date.now() + 3600_000),
      items: [{ questionId: qCopy._id, marks: 2 }],
      createdBy: tCo._id,
    });
    track.tests.push(openCopyTest._id);

    const blockedRead = await request(app).post('/api/v1/doubts/similar').set('Authorization', `Bearer ${tok(stu1)}`).send({
      subjectId: String(subj._id),
      topicId: String(topic1),
      title: 'Chain question',
    });
    expect(blockedRead.body.data).toHaveLength(0);

    const blockedShare = await request(app).post(`/api/v1/doubts/${dQ._id}/share`).set('Authorization', `Bearer ${tok(admin)}`).send({
      title: 'Blocked',
      questionText: 'Blocked',
      answerText: 'Blocked',
    });
    expect(blockedShare.status).toBe(403);
    expect(blockedShare.body.error.code).toBe('QUESTION_IN_OPEN_TEST');

    // Removing tA from b1 teaching removes tA's ability to share/edit even if still assigned (#3)
    await Batch.updateOne({ _id: b1._id }, { $pull: { teaching: { teacherId: tA._id, subjectId: subj._id } } });
    await Doubt.updateOne({ _id: d1._id }, { $set: { status: 'answered' } });
    expect((await request(app).post(`/api/v1/doubts/${d1._id}/share`).set('Authorization', `Bearer ${tok(tA)}`).send({
      title: 'Should fail',
      questionText: 'No longer teaching',
      answerText: 'Denied',
    })).status).toBe(403);
  });

  it('Response times: first teacher reply only, credits replier after reassignment, IST date filters, median & No data', async () => {
    const admin = await makeUser({ role: 'admin', name: 'RT Admin' });
    const t1 = await makeUser({ role: 'teacher', name: 'RT Teacher 1' });
    const t2 = await makeUser({ role: 'teacher', name: 'RT Teacher 2' });
    const stu = await makeUser({ role: 'student', name: 'RT Student' });
    const parent = await makeUser({ role: 'parent', name: 'RT Parent' });

    const course = await Course.create({ name: `${PREFIX} RTC`, medium: 'English' });
    track.courses.push(course._id);
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX} Physics` });
    track.subjects.push(subj._id);
    const batch = await Batch.create({ courseId: course._id, name: `${PREFIX} RTB`, academicYear: '2026-27', capacity: 5 });
    track.batches.push(batch._id);

    // Day 1 IST: 2026-10-10 00:30 IST = 2026-10-09T19:00:00Z
    const base1 = new Date('2026-10-09T19:00:00Z');
    // Doubt A: admin reply at +5m (ignored!), teacher t1 reply at +30m, then reassigned to t2 -> credits t1 with 30m!
    const dA = await Doubt.create({
      studentId: stu._id,
      batchId: batch._id,
      subjectId: subj._id,
      title: 'RT A',
      assignedTo: t2._id, // reassigned later!
      status: 'answered',
      createdAt: base1,
      replies: [
        { userId: admin._id, text: 'Admin checking', at: new Date(base1.getTime() + 5 * 60_000) },
        { userId: t1._id, text: 'T1 answer', at: new Date(base1.getTime() + 30 * 60_000) },
        { userId: t2._id, text: 'T2 followup', at: new Date(base1.getTime() + 120 * 60_000) },
      ],
    });
    // Doubt B: created 2026-10-10 10:00 IST, teacher t1 reply at +60m
    const base2 = new Date('2026-10-10T04:30:00Z');
    const dB = await Doubt.create({
      studentId: stu._id,
      batchId: batch._id,
      subjectId: subj._id,
      title: 'RT B',
      assignedTo: t1._id,
      status: 'answered',
      createdAt: base2,
      replies: [{ userId: t1._id, text: 'T1 answer 2', at: new Date(base2.getTime() + 60 * 60_000) }],
    });
    // Doubt C: unanswered, assigned to t2
    const dC = await Doubt.create({
      studentId: stu._id,
      batchId: batch._id,
      subjectId: subj._id,
      title: 'RT C',
      assignedTo: t2._id,
      status: 'assigned',
      createdAt: base2,
      assignedAt: base2,
      replies: [],
    });
    // Doubt D: answered solely by admin
    const dD = await Doubt.create({
      studentId: stu._id,
      batchId: batch._id,
      subjectId: subj._id,
      title: 'RT D',
      assignedTo: t2._id,
      status: 'answered',
      createdAt: base2,
      replies: [{ userId: admin._id, text: 'Admin only', at: new Date(base2.getTime() + 15 * 60_000) }],
    });
    track.doubts.push(dA._id, dB._id, dC._id, dD._id);

    // Student & parent get 403
    expect((await request(app).get('/api/v1/doubts/response-times').set('Authorization', `Bearer ${tok(stu)}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/doubts/response-times').set('Authorization', `Bearer ${tok(parent)}`)).status).toBe(403);

    // Teacher t1 sees ONLY own (30m & 60m -> median 45m) and cannot query t2 (403)
    expect((await request(app).get(`/api/v1/doubts/response-times?teacherId=${t2._id}`).set('Authorization', `Bearer ${tok(t1)}`)).status).toBe(403);
    const t1Res = await request(app).get(`/api/v1/doubts/response-times?fromDate=2026-10-10&toDate=2026-10-10&subjectId=${subj._id}`).set('Authorization', `Bearer ${tok(t1)}`);
    expect(t1Res.status).toBe(200);
    expect(t1Res.body.data.overall.repliedCount).toBe(2);
    expect(t1Res.body.data.overall.medianMinutes).toBe(45);
    expect(t1Res.body.data.overall.unansweredCount).toBe(0);

    // Admin sees byTeacher & bySubject, adminOnlyAnsweredCount = 1, t2 has median null ("No data")!
    const admRes = await request(app).get(`/api/v1/doubts/response-times?fromDate=2026-10-10&toDate=2026-10-10&subjectId=${subj._id}`).set('Authorization', `Bearer ${tok(admin)}`);
    expect(admRes.status).toBe(200);
    expect(admRes.body.data.overall.adminOnlyAnsweredCount).toBe(1);
    const rowT1 = admRes.body.data.byTeacher.find((r) => r.id === String(t1._id));
    const rowT2 = admRes.body.data.byTeacher.find((r) => r.id === String(t2._id));
    expect(rowT1.repliedCount).toBe(2);
    expect(rowT1.medianMinutes).toBe(45);
    expect(rowT2.repliedCount).toBe(0);
    expect(rowT2.unansweredCount).toBe(1);
    expect(rowT2.medianMinutes).toBeNull();
    expect(rowT2.medianDisplay).toBe('No data');

    // Day outside IST range (2026-10-09) must NOT match dA created at 2026-10-10 00:30 IST!
    const emptyRes = await request(app).get(`/api/v1/doubts/response-times?fromDate=2026-10-09&toDate=2026-10-09&subjectId=${subj._id}`).set('Authorization', `Bearer ${tok(admin)}`);
    expect(emptyRes.body.data.overall.repliedCount).toBe(0);
    expect(emptyRes.body.data.overall.medianMinutes).toBeNull();
    expect(emptyRes.body.data.overall.medianDisplay).toBe('No data');
  });

  it('Learning path: student-only, active batch only (#6), class coverage (#9), online practice rules (#7), revision sync (#8), notes excluded & empty omitted', async () => {
    const admin = await makeUser({ role: 'admin', name: 'LP Admin' });
    const teacher = await makeUser({ role: 'teacher', name: 'LP Teacher' });
    const parent = await makeUser({ role: 'parent', name: 'LP Parent' });
    const stu = await makeUser({ role: 'student', name: 'LP Student' });

    const course = await Course.create({ name: `${PREFIX} LPC`, medium: 'English' });
    track.courses.push(course._id);
    const t1 = new mongoose.Types.ObjectId();
    const t2 = new mongoose.Types.ObjectId();
    const tRet = new mongoose.Types.ObjectId();
    const subj = await Subject.create({
      courseId: course._id,
      name: `${PREFIX} Chem`,
      units: [
        { _id: new mongoose.Types.ObjectId(), title: 'Ch 1 Active', order: 0, status: 'active', topics: [
          { _id: t1, name: 'Atoms', order: 0, estimatedClasses: 2, status: 'active' },
          { _id: tRet, name: 'Retired Topic', order: 1, estimatedClasses: 1, status: 'retired' },
        ] },
        { _id: new mongoose.Types.ObjectId(), title: 'Ch 2 Empty', order: 1, status: 'active', topics: [] },
        { _id: new mongoose.Types.ObjectId(), title: 'Ch Retired', order: 2, status: 'retired', topics: [{ _id: t2, name: 'Old', order: 0, estimatedClasses: 1, status: 'active' }] },
      ],
    });
    track.subjects.push(subj._id);

    const bActive = await Batch.create({ courseId: course._id, name: `${PREFIX} ActiveBatch`, academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: teacher._id }] });
    const bOld = await Batch.create({ courseId: course._id, name: `${PREFIX} OldBatch`, academicYear: '2025-26', capacity: 10 });
    track.batches.push(bActive._id, bOld._id);

    const [eOld, eAct] = await Enrollment.create([
      { studentId: stu._id, batchId: bOld._id, academicYear: '2025-26', status: 'promoted', from: '2025-06-01', to: '2026-03-31', subjectIds: [] },
      { studentId: stu._id, batchId: bActive._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [] },
    ]);
    track.enrollments.push(eOld._id, eAct._id);

    // Class coverage on active batch marks t1 completed
    const lec = await Lecture.create({
      batchId: bActive._id,
      subjectId: subj._id,
      teacherId: teacher._id,
      date: '2026-12-01',
      startMin: 540,
      endMin: 600,
      startAt: new Date('2026-12-01T03:30:00Z'),
      endAt: new Date('2026-12-01T04:30:00Z'),
      status: 'completed',
      coverageLogged: true,
      topics: [{ topicId: t1, status: 'completed' }],
      recordingParts: [{ title: 'P1', youtubeId: 'lpVideo1234', order: 0, addedBy: teacher._id }],
    });
    track.lectures.push(lec._id);

    await WatchProgress.create({
      studentId: stu._id,
      lectureId: lec._id,
      completed: true,
      parts: [{ youtubeId: 'lpVideo1234', durationSec: 100, watchedSec: 90, completed: true }],
    });

    // Note attached to t1 (must NOT be counted in progress denominator!)
    const mat = await Material.create({
      batchIds: [bActive._id],
      subjectId: subj._id,
      topicId: t1,
      kind: 'note',
      title: 'Atoms Notes',
      createdDate: '2026-12-01',
      uploadedBy: teacher._id,
      files: [{ url: 'authenticated://raw/learnnest/learnnest_test/study/x/n.pdf', publicId: 'learnnest/learnnest_test/study/x/n.pdf', type: 'application/pdf', name: 'n.pdf', size: 100 }],
    });
    track.materials.push(mat._id);

    // Questions: 1 approved, 1 voided
    const o1 = new mongoose.Types.ObjectId();
    const o2 = new mongoose.Types.ObjectId();
    const q1 = await Question.create({
      subjectId: subj._id, topicId: t1, type: 'single', text: `${PREFIX} LPQ1`, normalizedText: `${PREFIX} lpq1`,
      options: [{ _id: o1, text: 'A' }, { _id: o2, text: 'B' }], correct: [o1], approved: true, createdBy: teacher._id,
    });
    track.questions.push(q1._id);

    // Closed test WITH submitted wrong answer -> triggers revision item via syncStudentRevisionItems (#8)!
    const closedTest = await Test.create({
      title: `${PREFIX} Closed Prac`,
      kind: 'test',
      batchIds: [bActive._id],
      subjectId: subj._id,
      published: true,
      durationMin: 10,
      maxMarks: 2,
      opensAt: new Date(Date.now() - 3 * 86_400_000),
      closesAt: new Date(Date.now() - 86_400_000),
      items: [{ questionId: q1._id, marks: 2 }],
      createdBy: teacher._id,
    });
    // Offline exam (MUST be ignored!)
    const offlineExam = await Test.create({
      title: `${PREFIX} Offline`,
      kind: 'offline',
      batchIds: [bActive._id],
      subjectId: subj._id,
      published: true,
      maxMarks: 10,
      opensAt: new Date(Date.now() - 3 * 86_400_000),
      closesAt: new Date(Date.now() - 86_400_000),
      items: [{ questionId: q1._id, marks: 2 }],
      createdBy: teacher._id,
    });
    // Future test not yet open (MUST be ignored!)
    const futureTest = await Test.create({
      title: `${PREFIX} Future`,
      kind: 'test',
      batchIds: [bActive._id],
      subjectId: subj._id,
      published: true,
      durationMin: 10,
      maxMarks: 2,
      opensAt: new Date(Date.now() + 86_400_000),
      closesAt: new Date(Date.now() + 2 * 86_400_000),
      items: [{ questionId: q1._id, marks: 2 }],
      createdBy: teacher._id,
    });
    track.tests.push(closedTest._id, offlineExam._id, futureTest._id);

    await Attempt.create({
      testId: closedTest._id,
      studentId: stu._id,
      batchId: bActive._id,
      status: 'submitted',
      startedAt: new Date(Date.now() - 2 * 86_400_000),
      submittedAt: new Date(Date.now() - 2 * 86_400_000 + 60_000),
      score: 0,
      answers: [{ questionId: q1._id, topicId: t1, selected: [o2], isCorrect: false, marks: 0 }],
    });

    // Non-students get 403!
    for (const u of [admin, teacher, parent]) {
      expect((await request(app).get(`/api/v1/subjects/${subj._id}/learning-path`).set('Authorization', `Bearer ${tok(u)}`)).status).toBe(403);
    }

    const res = await request(app).get(`/api/v1/subjects/${subj._id}/learning-path`).set('Authorization', `Bearer ${tok(stu)}`);
    expect(res.status).toBe(200);
    const lp = res.body.data;
    expect(lp.batchId).toBe(String(bActive._id));
    expect(lp.chapters).toHaveLength(2); // Retired unit excluded!

    const ch1 = lp.chapters[0];
    expect(ch1.topicCount).toBe(1); // Retired topic excluded!
    expect(ch1.classCoverage.label).toBe('Class coverage');
    expect(ch1.classCoverage.status).toBe('completed');
    expect(ch1.notes.countedInProgress).toBe(false);
    expect(ch1.notes.items).toHaveLength(1);
    expect(ch1.recordings.status).toBe('completed');
    expect(ch1.practice.items).toHaveLength(1); // Offline & future ignored!
    expect(ch1.practice.status).toBe('completed');
    // Revision sync ran automatically (#8) -> wrong answer created revision item (in_progress, NOT mastered)!
    expect(ch1.revision).not.toBeNull();
    expect(ch1.revision.status).toBe('in_progress');
    expect(ch1.completedSteps).toBe(3); // classCoverage + recordings + practice done
    expect(ch1.totalSteps).toBe(4); // revision not yet mastered; notes NOT counted!
    expect(ch1.progressPercent).toBe(75);

    const ch2 = lp.chapters[1];
    expect(ch2.progressPercent).toBeNull(); // 0 applicable steps -> null, never 0%!
  });

  it('Video timestamps: youtubeId-keyed, atomic 30-limit & duplicate check, replaced hides, uploader/admin rules & parent 403', async () => {
    const admin = await makeUser({ role: 'admin', name: 'VM Admin' });
    const tUploader = await makeUser({ role: 'teacher', name: 'VM Uploader' });
    const tOther = await makeUser({ role: 'teacher', name: 'VM Other' });
    const stu = await makeUser({ role: 'student', name: 'VM Student' });
    const parent = await makeUser({ role: 'parent', name: 'VM Parent' });

    const course = await Course.create({ name: `${PREFIX} VMC`, medium: 'English' });
    track.courses.push(course._id);
    const subj = await Subject.create({ courseId: course._id, name: `${PREFIX} CS` });
    track.subjects.push(subj._id);
    const batch = await Batch.create({
      courseId: course._id,
      name: `${PREFIX} VMB`,
      academicYear: '2026-27',
      capacity: 10,
      teaching: [{ subjectId: subj._id, teacherId: tUploader._id }],
    });
    track.batches.push(batch._id);
    const enr = await Enrollment.create({ studentId: stu._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [] });
    track.enrollments.push(enr._id);

    const yt1 = 'dQw4w9WgXcQ';
    const yt2 = 'M7lc1UVf-VE';
    const vid = await Lecture.create({
      kind: 'video',
      mode: 'youtube',
      batchId: batch._id,
      subjectId: subj._id,
      teacherId: tUploader._id,
      uploadedBy: tUploader._id,
      title: `${PREFIX} Uploaded Video`,
      date: '2026-12-10',
      startMin: 0,
      endMin: 1,
      startAt: new Date('2026-12-10T00:00:00Z'),
      endAt: new Date('2026-12-10T00:01:00Z'),
      status: 'completed',
      recordingParts: [
        { title: 'Part 1', youtubeId: yt1, order: 0, addedBy: tUploader._id },
        { title: 'Part 2', youtubeId: yt2, order: 1, addedBy: tUploader._id },
      ],
    });
    track.lectures.push(vid._id);

    // Parent gets 403; non-uploader teacher & student cannot add
    expect((await request(app).get(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(parent)}`)).status).toBe(403);
    expect((await request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(stu)}`).send({ youtubeId: yt1, timeSec: 60, label: 'Intro' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(tOther)}`).send({ youtubeId: yt1, timeSec: 60, label: 'Intro' })).status).toBe(403);

    // Atomic duplicate check: two concurrent POSTs for exact same (yt1, 60s) -> exactly one 201, one 409!
    const [dupA, dupB] = await Promise.all([
      request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(tUploader)}`).send({ youtubeId: yt1, timeSec: 60, label: 'Intro A' }),
      request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(tUploader)}`).send({ youtubeId: yt1, timeSec: 60, label: 'Intro B' }),
    ]);
    const dupStatuses = [dupA.status, dupB.status].sort();
    expect(dupStatuses).toEqual([201, 409]);

    // Pre-fill yt1 up to 29 markers, then fire 3 concurrent requests for #30 -> strictly 1 succeeds, total == 30!
    const extraMarkers = Array.from({ length: 28 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      youtubeId: yt1,
      timeSec: 100 + i * 10,
      label: `Mark ${i + 2}`,
      createdBy: tUploader._id,
      createdAt: new Date(),
    }));
    await Lecture.updateOne({ _id: vid._id }, { $push: { videoMarkers: { $each: extraMarkers } } });

    const race30 = await Promise.all([
      request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(admin)}`).send({ youtubeId: yt1, timeSec: 901, label: 'Race 1' }),
      request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(admin)}`).send({ youtubeId: yt1, timeSec: 902, label: 'Race 2' }),
      request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(admin)}`).send({ youtubeId: yt1, timeSec: 903, label: 'Race 3' }),
    ]);
    expect(race30.filter((r) => r.status === 201)).toHaveLength(1);
    expect(race30.filter((r) => r.status === 409)).toHaveLength(2);
    const yt1List = await request(app).get(`/api/v1/lectures/${vid._id}/markers?youtubeId=${yt1}`).set('Authorization', `Bearer ${tok(stu)}`);
    expect(yt1List.body.data.markers).toHaveLength(30);

    // Marker on yt2 works independently of yt1's 30 limit!
    const yt2Add = await request(app).post(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(tUploader)}`).send({ youtubeId: yt2, timeSec: 120, label: 'Part 2 Start' });
    expect(yt2Add.status).toBe(201);

    // Replacing yt1 (removing it from recordingParts) automatically HIDES yt1's markers on read!
    await Lecture.updateOne(
      { _id: vid._id },
      { $set: { recordingParts: [{ title: 'Part 2 Only', youtubeId: yt2, order: 0, addedBy: tUploader._id }] } }
    );
    const afterReplace = await request(app).get(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(stu)}`);
    expect(afterReplace.body.data.markers).toHaveLength(1);
    expect(afterReplace.body.data.markers[0].youtubeId).toBe(yt2);

    // Delete works
    const del = await request(app).delete(`/api/v1/lectures/${vid._id}/markers/${yt2Add.body.data.marker.id}`).set('Authorization', `Bearer ${tok(tUploader)}`);
    expect(del.status).toBe(200);
    expect((await request(app).get(`/api/v1/lectures/${vid._id}/markers`).set('Authorization', `Bearer ${tok(stu)}`)).body.data.markers).toHaveLength(0);
  });
});
