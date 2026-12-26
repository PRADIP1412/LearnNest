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
import { WatchProgress } from '../src/models/WatchProgress.js';
import { Bookmark } from '../src/models/Bookmark.js';
import { Conversation } from '../src/models/Conversation.js';
import { Message } from '../src/models/Message.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { setLiveKitClientOverride } from '../src/services/livekit.service.js';
import { clearProgressRateLimits, mergeWatchedRanges } from '../src/services/recordings.service.js';

const PREFIX = 't43_';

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
  const res = await request(app).post('/api/v1/auth/login').send({ username, password: 'Password@123' });
  return res.body.data.token;
}

describe('Section 4.3 — Recorded lectures, uploaded videos, watch progress, bookmarks & live polls', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;
  let lkParticipants;

  async function cleanup() {
    clearProgressRateLimits();
    await Promise.all([
      Bookmark.deleteMany({}),
      WatchProgress.deleteMany({}),
      Message.deleteMany({}),
      Conversation.deleteMany({}),
      Attendance.deleteMany({}),
      Notification.deleteMany({}),
      Lecture.deleteMany({}),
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
      Lecture.syncIndexes(),
      Attendance.syncIndexes(),
      WatchProgress.syncIndexes(),
      Bookmark.syncIndexes(),
      Notification.syncIndexes(),
      ActivityLog.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    resetClock();
    setLiveKitClientOverride(null);
    await cleanup();
    await disconnectDB();
  });

  beforeEach(async () => {
    setClock('2026-06-20T05:00:00.000Z');
    lkParticipants = [];
    setLiveKitClientOverride({
      async issueRoomToken(args) {
        return { url: 'wss://mock.lk', token: `tok_${args.identity}` };
      },
      async createRoom() {},
      async deleteRoom() {},
      async listParticipants() {
        return lkParticipants;
      },
      async updateParticipantMicPermission() {},
      async removeParticipant() {},
    });
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Rec Admin' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
    setLiveKitClientOverride(null);
  });

  it('merges watched ranges cleanly and clamps out-of-bounds ranges', () => {
    const r = mergeWatchedRanges([[0, 120], [500, 9999]], [[100, 300], [-50, 20], [400, 350]], 600);
    expect(r.ranges).toEqual([[0, 300], [500, 600]]);
    expect(r.watchedSec).toBe(400);
  });

  it('enforces current-batch (incl. before join) vs old-batch [from, to) access, parent 403, and archived batch/subject still viewable (#6)', async () => {
    const course = await Course.create({ name: 'BCA', stream: 'IT' });
    const subj = await Subject.create({ courseId: course._id, name: 'OS', status: 'archived' });
    const teach = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const parent = await makeUser({ username: `${PREFIX}p1`, role: 'parent' });
    const stu = await makeUser({ username: `${PREFIX}s1`, role: 'student', studentProfile: { parentIds: [parent._id] } });

    const bOld = await Batch.create({ courseId: course._id, name: 'Old', academicYear: '2026-27', capacity: 10, status: 'archived', teaching: [{ subjectId: subj._id, teacherId: teach._id }] });
    const bCur = await Batch.create({ courseId: course._id, name: 'Cur', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: teach._id }] });

    await Enrollment.create({ studentId: stu._id, batchId: bOld._id, academicYear: '2026-27', status: 'transferred', from: '2026-06-05', to: '2026-06-10' });
    await Enrollment.create({ studentId: stu._id, batchId: bCur._id, academicYear: '2026-27', status: 'active', from: '2026-06-10' });

    const mkRec = (batchId, date, yt) => Lecture.create({
      batchId, subjectId: subj._id, teacherId: teach._id, isExtra: true, title: `Rec ${date}`,
      date, startMin: 540, endMin: 600, startAt: new Date(`${date}T03:30:00Z`), endAt: new Date(`${date}T04:30:00Z`),
      status: 'completed', recordingParts: [{ title: 'P1', youtubeId: yt, order: 0 }],
    });

    const oldInside = await mkRec(bOld._id, '2026-06-06', '11111111111');
    const oldAfter = await mkRec(bOld._id, '2026-06-12', '22222222222');
    const curBeforeJoin = await mkRec(bCur._id, '2026-06-02', '33333333333');

    const sTok = await login(app, stu.username);
    const pTok = await login(app, parent.username);

    // Parent strictly 403
    expect((await request(app).get('/api/v1/lectures/recordings').set('Authorization', `Bearer ${pTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/lectures/${oldInside._id}/recording-links`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // Student sees oldInside (archived batch + archived subject #6!) and curBeforeJoin (active batch before joining), NEVER oldAfter!
    const list = (await request(app).get('/api/v1/lectures/recordings').set('Authorization', `Bearer ${sTok}`)).body.data;
    const ids = list.map((x) => x.id);
    expect(ids).toContain(String(oldInside._id));
    expect(ids).toContain(String(curBeforeJoin._id));
    expect(ids).not.toContain(String(oldAfter._id));
    expect((await request(app).get(`/api/v1/lectures/${oldAfter._id}/recording-links`).set('Authorization', `Bearer ${sTok}`)).status).toBe(403);
  });

  it('handles uploaded videos isolation, uploader/admin-only edit/soft-delete (#3), one-time share notices (#4), watch progress validation/no-shrink (#2), caught-up 80%, replaced reset & youtubeId bookmarks (#1)', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({
      courseId: course._id, name: 'DBMS',
      units: [{ title: 'U1', order: 0, status: 'active', topics: [{ name: 'Joins', order: 0, estimatedClasses: 1, status: 'active' }] }],
    });
    const topicId = dm.units[0].topics[0]._id;
    const t1 = await makeUser({ username: `${PREFIX}tv1`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const t2 = await makeUser({ username: `${PREFIX}tv2`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const s1 = await makeUser({ username: `${PREFIX}sv1`, role: 'student' });
    const s2 = await makeUser({ username: `${PREFIX}sv2`, role: 'student' });

    const b1 = await Batch.create({ courseId: course._id, name: 'B1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: dm._id, teacherId: t1._id }] });
    const b2 = await Batch.create({ courseId: course._id, name: 'B2', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: dm._id, teacherId: t1._id }] });
    await Enrollment.create({ studentId: s1._id, batchId: b1._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Enrollment.create({ studentId: s2._id, batchId: b2._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const t1Tok = await login(app, t1.username);
    const t2Tok = await login(app, t2.username);
    const s1Tok = await login(app, s1.username);
    const s2Tok = await login(app, s2.username);

    // Teacher t1 uploads standalone video to b1 -> notifies s1 ONCE (#4)
    const up = await request(app).post('/api/v1/lectures/videos').set('Authorization', `Bearer ${t1Tok}`).send({
      title: 'SQL Joins Extra',
      subjectId: String(dm._id),
      batchIds: [String(b1._id)],
      topicIds: [String(topicId)],
      parts: [{ title: 'P1', url: 'https://youtu.be/aaaaaaaaaaa' }],
    });
    expect(up.status).toBe(201);
    const vidId = up.body.data.lectureId;
    expect(await Notification.countDocuments({ userId: s1._id, type: 'recording_available' })).toBe(1);
    expect(await Notification.countDocuments({ userId: s2._id, type: 'recording_available' })).toBe(0);

    // Uploaded video NEVER appears in timetable lectures or syllabus progress!
    const lecList = (await request(app).get('/api/v1/lectures').set('Authorization', `Bearer ${t1Tok}`)).body.data.lectures;
    expect(lecList.some((l) => l.id === vidId)).toBe(false);
    const prog = (await request(app).get(`/api/v1/batches/${b1._id}/progress`).set('Authorization', `Bearer ${t1Tok}`)).body.data.progress;
    expect(prog.subjects[0].completedTopicCount).toBe(0);

    // Other teacher t2 CANNOT edit or delete (#3)
    expect((await request(app).patch(`/api/v1/lectures/videos/${vidId}`).set('Authorization', `Bearer ${t2Tok}`).send({ title: 'Hacked' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/lectures/videos/${vidId}`).set('Authorization', `Bearer ${t2Tok}`)).status).toBe(403);

    // Sharing with b2 notifies s2 ONCE without double-notifying s1 (#4)
    await request(app).patch(`/api/v1/lectures/videos/${vidId}`).set('Authorization', `Bearer ${t1Tok}`).send({ batchIds: [String(b1._id), String(b2._id)] });
    expect(await Notification.countDocuments({ userId: s1._id, type: 'recording_available' })).toBe(1);
    expect(await Notification.countDocuments({ userId: s2._id, type: 'recording_available' })).toBe(1);

    // Watch progress: duration CANNOT shrink (#2), multi-device union merge works!
    await request(app).put(`/api/v1/lectures/${vidId}/progress`).set('Authorization', `Bearer ${s1Tok}`).send({
      youtubeId: 'aaaaaaaaaaa', positionSec: 50, durationSec: 1000, watchedRanges: [[0, 200]],
    });
    const shrinkAttempt = await request(app).put(`/api/v1/lectures/${vidId}/progress`).set('Authorization', `Bearer ${s1Tok}`).send({
      youtubeId: 'aaaaaaaaaaa', positionSec: 10, durationSec: 100, watchedRanges: [[180, 400]],
    });
    expect(shrinkAttempt.body.data.durationSec).toBe(1000); // Duration did NOT shrink!
    expect(shrinkAttempt.body.data.watchedSec).toBe(400); // Merged [0,200] + [180,400]!
    expect(shrinkAttempt.body.data.partCompleted).toBe(false);

    // Soft-delete hides video & preserves WatchProgress history (#3)!
    expect((await request(app).delete(`/api/v1/lectures/videos/${vidId}`).set('Authorization', `Bearer ${t1Tok}`)).status).toBe(200);
    expect((await request(app).get('/api/v1/lectures/recordings').set('Authorization', `Bearer ${s1Tok}`)).body.data.some((x) => x.id === vidId)).toBe(false);
    expect(await WatchProgress.exists({ studentId: s1._id, lectureId: vidId })).toBeTruthy();

    // Class with 2 parts + absent s1 -> caught up after 80% of BOTH parts; attendance stays ABSENT!
    const cls = await Lecture.create({
      batchId: b1._id, subjectId: dm._id, teacherId: t1._id, isExtra: true, date: '2026-06-18',
      startMin: 540, endMin: 600, startAt: new Date('2026-06-18T03:30:00Z'), endAt: new Date('2026-06-18T04:30:00Z'),
      status: 'completed', coverageLogged: true, topics: [{ topicId, status: 'completed' }],
      attendanceMarked: true, attendanceRevision: 1,
      recordingParts: [
        { title: 'Part 1', youtubeId: 'bbbbbbbbbbb', order: 0 },
        { title: 'Part 2', youtubeId: 'ccccccccccc', order: 1 },
      ],
    });
    await Attendance.create({ lectureId: cls._id, studentId: s1._id, batchId: b1._id, subjectId: dm._id, date: '2026-06-18', status: 'absent', confirmed: true });

    // Watch 85% of Part 1 only -> NOT caught up yet!
    await request(app).put(`/api/v1/lectures/${cls._id}/progress`).set('Authorization', `Bearer ${s1Tok}`).send({
      youtubeId: 'bbbbbbbbbbb', positionSec: 85, durationSec: 100, watchedRanges: [[0, 85]],
    });
    let mt = (await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(mt.missed[0].caughtUp).toBe(false);

    // Watch 82% of Part 2 -> NOW caught up through recording, attendance STILL absent!
    await request(app).put(`/api/v1/lectures/${cls._id}/progress`).set('Authorization', `Bearer ${s1Tok}`).send({
      youtubeId: 'ccccccccccc', positionSec: 82, durationSec: 100, watchedRanges: [[0, 82]],
    });
    mt = (await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(mt.missed[0].caughtUp).toBe(true);
    expect((await Attendance.findOne({ lectureId: cls._id, studentId: s1._id }).lean()).status).toBe('absent');

    // Private bookmark stores youtubeId (#1), safe on reorder, unavailable when replaced!
    const bm = await request(app).post('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`).send({
      kind: 'video', refId: String(cls._id), youtubeId: 'bbbbbbbbbbb', positionSec: 40, note: 'Key point',
    });
    expect(bm.status).toBe(201);
    expect(bm.body.data.bookmark.youtubeId).toBe('bbbbbbbbbbb');
    // Private: s2 cannot see or delete s1's bookmark
    expect((await request(app).get('/api/v1/bookmarks').set('Authorization', `Bearer ${s2Tok}`)).body.data).toHaveLength(0);
    expect((await request(app).delete(`/api/v1/bookmarks/${bm.body.data.bookmark.id}`).set('Authorization', `Bearer ${s2Tok}`)).status).toBe(404);

    // Reordering keeps bookmark available!
    await request(app).put(`/api/v1/lectures/${cls._id}/recording-links`).set('Authorization', `Bearer ${t1Tok}`).send({
      parts: [
        { title: 'Part 2', url: 'https://youtu.be/ccccccccccc' },
        { title: 'Part 1', url: 'https://youtu.be/bbbbbbbbbbb' },
      ],
    });
    expect((await request(app).get('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`)).body.data[0].available).toBe(true);

    // Replacing bbbbbbbbbbb resets Part 1 progress AND marks bookmark unavailable (#1)!
    await request(app).put(`/api/v1/lectures/${cls._id}/recording-links`).set('Authorization', `Bearer ${t1Tok}`).send({
      parts: [
        { title: 'Part 2', url: 'https://youtu.be/ccccccccccc' },
        { title: 'Part 1 Replaced', url: 'https://youtu.be/ddddddddddd' },
      ],
    });
    expect((await request(app).get('/api/v1/bookmarks').set('Authorization', `Bearer ${s1Tok}`)).body.data[0].available).toBe(false);
    mt = (await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${s1Tok}`)).body.data;
    expect(mt.missed[0].caughtUp).toBe(false);

    // Report broken recording notifies teacher once per 24h
    await request(app).post(`/api/v1/lectures/${cls._id}/recording-report`).set('Authorization', `Bearer ${s1Tok}`).send({ youtubeId: 'ddddddddddd' });
    await request(app).post(`/api/v1/lectures/${cls._id}/recording-report`).set('Authorization', `Bearer ${s1Tok}`).send({ youtubeId: 'ddddddddddd' });
    expect(await Notification.countDocuments({ userId: t1._id, type: 'recording_broken_report' })).toBe(1);
    expect(adminToken).toBeTruthy();
  });

  it('enforces live poll rules: 2-6 options, one open, in-room-only atomic vote (#5), results hidden until close, End Class closes & restart keeps closed (#5)', async () => {
    const course = await Course.create({ name: 'BCA', stream: 'IT' });
    const subj = await Subject.create({ courseId: course._id, name: 'AI' });
    const teach = await makeUser({ username: `${PREFIX}tp`, role: 'teacher', teacherProfile: { subjectIds: [subj._id] } });
    const sIn = await makeUser({ username: `${PREFIX}sin`, role: 'student' });
    const sOut = await makeUser({ username: `${PREFIX}sout`, role: 'student' });
    const batch = await Batch.create({ courseId: course._id, name: 'AI-1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: subj._id, teacherId: teach._id }] });
    await Enrollment.create({ studentId: sIn._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Enrollment.create({ studentId: sOut._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const lec = await Lecture.create({
      batchId: batch._id, subjectId: subj._id, teacherId: teach._id, isExtra: true,
      date: '2026-06-20', startMin: 600, endMin: 720,
      startAt: new Date('2026-06-20T04:30:00Z'), endAt: new Date('2026-06-20T06:30:00Z'),
      status: 'scheduled',
    });

    const tTok = await login(app, teach.username);
    const sInTok = await login(app, sIn.username);
    const sOutTok = await login(app, sOut.username);

    await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${tTok}`);
    lkParticipants = [{ identity: `teacher_${teach._id}` }, { identity: `student_${sIn._id}` }];

    // Reject 1 option
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${tTok}`).send({ question: 'Bad?', options: ['OnlyOne'] })).status).toBe(400);

    // Create valid poll; second open poll returns 409
    const p1 = await request(app).post(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${tTok}`).send({ question: 'Understood?', options: ['Yes', 'No'] });
    expect(p1.status).toBe(201);
    const pollId = p1.body.data.poll.id;
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${tTok}`).send({ question: 'Dup?', options: ['A', 'B'] })).status).toBe(409);

    // Student NOT in LiveKit room cannot vote (#5)
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/polls/${pollId}/vote`).set('Authorization', `Bearer ${sOutTok}`).send({ option: 'Yes' })).status).toBe(403);

    // Eligible student IN room votes atomically; second vote gets 409; NO live counts returned!
    const [v1, v2] = await Promise.all([
      request(app).post(`/api/v1/lectures/${lec._id}/polls/${pollId}/vote`).set('Authorization', `Bearer ${sInTok}`).send({ option: 'Yes' }),
      request(app).post(`/api/v1/lectures/${lec._id}/polls/${pollId}/vote`).set('Authorization', `Bearer ${sInTok}`).send({ option: 'No' }),
    ]);
    expect([v1.status, v2.status].sort()).toEqual([200, 409]);
    const okVote = v1.status === 200 ? v1 : v2;
    expect(okVote.body.data.poll.results).toBeUndefined();

    // Teacher sees live counts while open
    const tList = (await request(app).get(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${tTok}`)).body.data;
    expect(tList[0].totalVotes).toBe(1);

    // End Class closes open poll automatically, and restarting before endAt keeps old poll CLOSED (#5)!
    await request(app).post(`/api/v1/lectures/${lec._id}/end`).set('Authorization', `Bearer ${tTok}`);
    const sAfterEnd = (await request(app).get(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${sInTok}`)).body.data;
    expect(sAfterEnd[0].isOpen).toBe(false);
    expect(sAfterEnd[0].results).toBeDefined();
    expect(sAfterEnd[0].totalVotes).toBe(1);

    await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${tTok}`);
    const afterRestart = (await request(app).get(`/api/v1/lectures/${lec._id}/polls`).set('Authorization', `Bearer ${tTok}`)).body.data;
    expect(afterRestart[0].isOpen).toBe(false);
  });
});
