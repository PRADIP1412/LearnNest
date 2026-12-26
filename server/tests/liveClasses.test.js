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
import { Conversation } from '../src/models/Conversation.js';
import { Message } from '../src/models/Message.js';
import { Event } from '../src/models/Event.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { createApp } from '../src/app.js';
import { resetClock, setClock } from '../src/utils/clock.js';
import { setLiveKitClientOverride } from '../src/services/livekit.service.js';
import {
  mergePresenceSeconds,
  runAutoEndSweep,
  syncLiveLecturePresence,
} from '../src/services/liveClass.service.js';
import { runRecordingReminderSweep } from '../src/services/recordings.service.js';
import { clearChatRateLimits } from '../src/services/chat.service.js';
import { parseYouTubeId } from '../src/utils/youtube.js';

const PREFIX = 't42_';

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

function createMockLiveKit() {
  const state = {
    createdRooms: new Set(),
    deletedRooms: [],
    participantsByRoom: new Map(), // roomName -> [{ identity, tracks: [] }]
    issuedTokens: [],
    micUpdates: [],
    removed: [],
    failMode: null, // null | 'unavailable' | 'limit'
  };
  const adapter = {
    async issueRoomToken(args) {
      if (state.failMode === 'unavailable') {
        throw Object.assign(new Error('LiveKit unreachable'), { status: 503 });
      }
      if (state.failMode === 'limit') {
        throw Object.assign(new Error('quota limit reached'), { status: 429 });
      }
      state.issuedTokens.push(args);
      return { url: 'wss://mock.livekit.test', token: `mock_jwt_${args.identity}_${args.roomName}` };
    },
    async createRoom(roomName) {
      if (state.failMode === 'unavailable') {
        throw Object.assign(new Error('LiveKit unreachable'), { status: 503 });
      }
      state.createdRooms.add(roomName);
    },
    async deleteRoom(roomName) {
      state.deletedRooms.push(roomName);
      state.participantsByRoom.delete(roomName);
    },
    async listParticipants(roomName) {
      if (state.failMode === 'unavailable') {
        throw Object.assign(new Error('LiveKit unreachable'), { status: 503 });
      }
      return state.participantsByRoom.get(roomName) || [];
    },
    async updateParticipantMicPermission(roomName, identity, allowMic) {
      state.micUpdates.push({ roomName, identity, allowMic });
    },
    async removeParticipant(roomName, identity) {
      state.removed.push({ roomName, identity });
      const cur = state.participantsByRoom.get(roomName) || [];
      state.participantsByRoom.set(
        roomName,
        cur.filter((p) => p.identity !== identity)
      );
    },
  };
  return { state, adapter };
}

describe('Section 4.2 — Live classes, permissions, chat, presence, recorder lock & YouTube recording links', () => {
  const app = createApp({
    clientUrl: 'http://localhost:5173',
    enableRateLimit: false,
    enableAuthRateLimit: false,
  });

  let admin;
  let adminToken;
  let mock;

  async function cleanup() {
    clearChatRateLimits();
    await Promise.all([
      Message.deleteMany({}),
      Conversation.deleteMany({}),
      Attendance.deleteMany({}),
      Event.deleteMany({}),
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
      Conversation.syncIndexes(),
      Message.syncIndexes(),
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
    setClock('2026-06-15T04:25:00.000Z'); // 09:55 IST (5 min before 10:00 IST class)
    mock = createMockLiveKit();
    setLiveKitClientOverride(mock.adapter);
    await cleanup();
    admin = await makeUser({ username: `${PREFIX}admin`, role: 'admin', name: 'Live Admin' });
    adminToken = await login(app, admin.username);
  });

  afterEach(() => {
    resetClock();
    setLiveKitClientOverride(null);
  });

  it('pure helpers: strict YouTube parsing and overlap-merged presence seconds', () => {
    expect(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeId('https://evil.example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseYouTubeId('javascript:alert(1)')).toBeNull();

    // Overlapping [0, 300] and [150, 450] + [600, 900] => 450 + 300 = 750 sec (no double count!)
    const sec = mergePresenceSeconds(
      [
        { joinedAt: new Date(0), leftAt: new Date(300_000) },
        { joinedAt: new Date(150_000), leftAt: new Date(450_000) },
        { joinedAt: new Date(600_000), leftAt: new Date(900_000) },
      ],
      0,
      1_000_000
    );
    expect(sec).toBe(750);
  });

  it('enforces start gate (-10m), live immutability guards, hard SFU grants, parent 403, restart before endAt & LiveKit errors', async () => {
    const course = await Course.create({ name: 'Class 12', stream: 'Science' });
    const phy = await Subject.create({ courseId: course._id, name: 'Physics' });
    const chem = await Subject.create({ courseId: course._id, name: 'Chemistry' });
    const tPrim = await makeUser({ username: `${PREFIX}t1`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const tSub = await makeUser({ username: `${PREFIX}ts`, role: 'teacher', teacherProfile: { subjectIds: [phy._id] } });
    const parent = await makeUser({ username: `${PREFIX}p1`, role: 'parent' });
    const sElig = await makeUser({ username: `${PREFIX}s1`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const sOther = await makeUser({ username: `${PREFIX}s2`, role: 'student' });

    const batch = await Batch.create({
      courseId: course._id,
      name: 'B1',
      academicYear: '2026-27',
      capacity: 10,
      startDate: '2026-06-01',
      endDate: '2026-06-30',
      teaching: [{ subjectId: phy._id, teacherId: tPrim._id }],
    });
    await Enrollment.create({ studentId: sElig._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [phy._id] });
    await Enrollment.create({ studentId: sOther._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01', subjectIds: [chem._id] });

    // Class 10:00-11:00 IST (04:30Z - 05:30Z)
    const lec = await Lecture.create({
      batchId: batch._id, subjectId: phy._id, teacherId: tPrim._id, substituteTeacherId: tSub._id,
      isExtra: true, date: '2026-06-15', startMin: 600, endMin: 660,
      startAt: new Date('2026-06-15T04:30:00.000Z'), endAt: new Date('2026-06-15T05:30:00.000Z'),
      status: 'scheduled',
    });

    const primTok = await login(app, tPrim.username);
    const subTok = await login(app, tSub.username);
    const sTok = await login(app, sElig.username);
    const sOtherTok = await login(app, sOther.username);
    const pTok = await login(app, parent.username);

    // Too early (> 10 min before) -> 400
    setClock('2026-06-15T04:10:00.000Z');
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${subTok}`)).status).toBe(400);

    // Primary teacher blocked while substitute assigned
    setClock('2026-06-15T04:25:00.000Z');
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${primTok}`)).status).toBe(403);

    // Substitute starts cleanly!
    const started = await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${subTok}`);
    expect(started.status).toBe(200);
    expect(started.body.data.status).toBe('live');
    expect(await Notification.countDocuments({ userId: sElig._id, type: 'live_class_started' })).toBe(1);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'live_class_started' })).toBe(0);

    // Live immutability guards!
    expect((await request(app).patch(`/api/v1/lectures/${lec._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'cancel' })).status).toBe(409);
    expect((await request(app).patch(`/api/v1/lectures/${lec._id}`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'reschedule', date: '2026-06-16', startMin: 600, endMin: 660 })).status).toBe(409);
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/cover`).set('Authorization', `Bearer ${adminToken}`).send({ action: 'remove_substitute' })).status).toBe(409);
    expect((await request(app).patch(`/api/v1/batches/${batch._id}`).set('Authorization', `Bearer ${adminToken}`).send({ startDate: '2026-06-18' })).status).toBe(409);
    expect((await request(app).patch(`/api/v1/users/${tSub._id}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'inactive' })).status).toBe(409);
    const hol = await request(app).post('/api/v1/events').set('Authorization', `Bearer ${adminToken}`).send({ title: 'Hol', kind: 'holiday', fromDate: '2026-06-15', toDate: '2026-06-15' });
    expect(hol.body.data.warnings.some((w) => w.code === 'LIVE_CLASS_KEPT')).toBe(true);

    // Permissions: parent 403, opted-out student 403, eligible student canPublish=false, admin observer canPublish=false
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${sOtherTok}`)).status).toBe(403);

    const sJoin = await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${sTok}`);
    expect(sJoin.status).toBe(200);
    expect(JSON.stringify(sJoin.body)).not.toContain('LIVEKIT_API_SECRET');
    const sTokenArgs = mock.state.issuedTokens.find((t) => t.identity === `student_${sElig._id}`);
    expect(sTokenArgs.canPublish).toBe(false);
    expect(sTokenArgs.canPublishSources).toEqual([]);

    const aJoin = await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${adminToken}`);
    expect(aJoin.status).toBe(200);
    const aTokenArgs = mock.state.issuedTokens.find((t) => t.identity === `admin_${admin._id}`);
    expect(aTokenArgs.canPublish).toBe(false);

    // End class, then restart BEFORE endAt preserves conversation & liveStartedAt
    const ended = await request(app).post(`/api/v1/lectures/${lec._id}/end`).set('Authorization', `Bearer ${subTok}`);
    expect(ended.status).toBe(200);
    expect(mock.state.deletedRooms.length).toBeGreaterThanOrEqual(1);
    const convId = started.body.data.conversationId;
    setClock('2026-06-15T04:40:00.000Z');
    const restarted = await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${subTok}`);
    expect(restarted.status).toBe(200);
    expect(restarted.body.data.status).toBe('live');
    expect(restarted.body.data.conversationId).toBe(convId);

    // LiveKit unavailable returns livekitError gracefully (never crashes)
    mock.state.failMode = 'unavailable';
    const failJoin = await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${sTok}`);
    expect(failJoin.status).toBe(200);
    expect(failJoin.body.data.livekitError.code).toBe('LIVEKIT_UNAVAILABLE');
  });

  it('handles raise-hand mic-only grant, mute all, remove+re-kick old token, ineligible re-kick, recorder lock 409 & chat rules', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({ courseId: course._id, name: 'Data Mining' });
    const teach = await makeUser({ username: `${PREFIX}tc`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const s1 = await makeUser({ username: `${PREFIX}sc1`, role: 'student', name: 'Riya' });
    const s2 = await makeUser({ username: `${PREFIX}sc2`, role: 'student', name: 'Dev' });
    const batch = await Batch.create({ courseId: course._id, name: 'IT-1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: dm._id, teacherId: teach._id }] });
    await Enrollment.create({ studentId: s1._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Enrollment.create({ studentId: s2._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const lec = await Lecture.create({
      batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true,
      date: '2026-06-15', startMin: 600, endMin: 660,
      startAt: new Date('2026-06-15T04:30:00.000Z'), endAt: new Date('2026-06-15T05:30:00.000Z'),
      status: 'scheduled',
    });

    const tTok = await login(app, teach.username);
    const s1Tok = await login(app, s1.username);
    const s2Tok = await login(app, s2.username);

    const st = await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${tTok}`);
    const convId = st.body.data.conversationId;
    const roomName = (await Lecture.findById(lec._id).lean()).roomName;

    // Single-recorder lock: device A succeeds, device B gets 409 RECORDING_ALREADY_ACTIVE!
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/recording-state`).set('Authorization', `Bearer ${tTok}`).send({ active: true, deviceId: 'tab-A' })).status).toBe(200);
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/recording-state`).set('Authorization', `Bearer ${tTok}`).send({ active: true, deviceId: 'tab-B' })).status).toBe(409);
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/recording-state`).set('Authorization', `Bearer ${tTok}`).send({ active: false, deviceId: 'tab-A' })).status).toBe(200);

    // Raise hand + grant/revoke MIC only
    await request(app).post(`/api/v1/lectures/${lec._id}/hand`).set('Authorization', `Bearer ${s1Tok}`).send({ raised: true });
    await request(app).post(`/api/v1/lectures/${lec._id}/participants/${s1._id}/mic`).set('Authorization', `Bearer ${tTok}`).send({ allow: true });
    expect(mock.state.micUpdates[0].allowMic).toBe(true);

    // Mute all revokes mic
    await request(app).post(`/api/v1/lectures/${lec._id}/mute-all`).set('Authorization', `Bearer ${tTok}`);
    expect(mock.state.micUpdates.some((u) => u.identity === `student_${s1._id}` && u.allowMic === false)).toBe(true);

    // Remove s2 -> blocked from rejoin + re-kicked if reconnecting with old token!
    await request(app).post(`/api/v1/lectures/${lec._id}/participants/${s2._id}/remove`).set('Authorization', `Bearer ${tTok}`);
    expect((await request(app).post(`/api/v1/lectures/${lec._id}/join`).set('Authorization', `Bearer ${s2Tok}`)).status).toBe(403);
    mock.state.participantsByRoom.set(roomName, [
      { identity: `teacher_${teach._id}`, tracks: [] },
      { identity: `student_${s2._id}`, tracks: [] }, // old token reconnect!
    ]);
    await syncLiveLecturePresence(lec._id);
    expect(mock.state.removed.some((r) => r.identity === `student_${s2._id}`)).toBe(true);

    // Ineligible (withdrawn) s1 reconnecting with old token is also kicked!
    await Enrollment.updateOne({ studentId: s1._id, batchId: batch._id }, { $set: { status: 'left' } });
    mock.state.participantsByRoom.set(roomName, [
      { identity: `teacher_${teach._id}`, tracks: [] },
      { identity: `student_${s1._id}`, tracks: [] },
    ]);
    await syncLiveLecturePresence(lec._id);
    expect(mock.state.removed.some((r) => r.identity === `student_${s1._id}`)).toBe(true);

    // Chat: send, soft delete, disable, rate limit (5/10s -> 6th returns 429)
    const msg1 = await request(app).post(`/api/v1/conversations/${convId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: 'Welcome class' });
    expect(msg1.status).toBe(201);
    const del = await request(app).delete(`/api/v1/conversations/${convId}/messages/${msg1.body.data.message.id}`).set('Authorization', `Bearer ${tTok}`);
    expect(del.status).toBe(200);
    const listAfterDel = await request(app).get(`/api/v1/conversations/${convId}/messages`).set('Authorization', `Bearer ${tTok}`);
    expect(listAfterDel.body.data[0].deleted).toBe(true);
    expect(listAfterDel.body.data[0].text).toBe('');

    for (let i = 0; i < 4; i += 1) {
      expect((await request(app).post(`/api/v1/conversations/${convId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: `m${i}` })).status).toBe(201);
    }
    expect((await request(app).post(`/api/v1/conversations/${convId}/messages`).set('Authorization', `Bearer ${tTok}`).send({ text: 'too fast' })).status).toBe(429);

    // Disable chat blocks students
    await Enrollment.updateOne({ studentId: s1._id, batchId: batch._id }, { $set: { status: 'active' } });
    await request(app).post(`/api/v1/lectures/${lec._id}/chat-toggle`).set('Authorization', `Bearer ${tTok}`).send({ disabled: true });
    expect((await request(app).post(`/api/v1/conversations/${convId}/messages`).set('Authorization', `Bearer ${s1Tok}`).send({ text: 'hi' })).status).toBe(403);
  });

  it('tracks server-confirmed presence only, auto-ends on read, isolates unconfirmed suggestions, respects YouTube incomplete & manual marks, and manages recording links + 24h reminder', async () => {
    const course = await Course.create({ name: 'B.Sc', stream: 'IT' });
    const dm = await Subject.create({
      courseId: course._id, name: 'DBMS',
      units: [{ title: 'U1', order: 0, status: 'active', topics: [{ name: 'Normalization', order: 0, estimatedClasses: 1, status: 'active' }] }],
    });
    const topicId = dm.units[0].topics[0]._id;
    const teach = await makeUser({ username: `${PREFIX}tp`, role: 'teacher', teacherProfile: { subjectIds: [dm._id] } });
    const parent = await makeUser({ username: `${PREFIX}pp`, role: 'parent' });
    const sPresent = await makeUser({ username: `${PREFIX}sp`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const sAbsent = await makeUser({ username: `${PREFIX}sa`, role: 'student', studentProfile: { parentIds: [parent._id] } });
    const sOutsider = await makeUser({ username: `${PREFIX}so`, role: 'student' });

    const batch = await Batch.create({ courseId: course._id, name: 'DB-1', academicYear: '2026-27', capacity: 10, teaching: [{ subjectId: dm._id, teacherId: teach._id }] });
    await Enrollment.create({ studentId: sPresent._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });
    await Enrollment.create({ studentId: sAbsent._id, batchId: batch._id, academicYear: '2026-27', status: 'active', from: '2026-06-01' });

    const lec = await Lecture.create({
      batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true,
      date: '2026-06-15', startMin: 600, endMin: 660,
      startAt: new Date('2026-06-15T04:30:00.000Z'), endAt: new Date('2026-06-15T05:30:00.000Z'),
      status: 'scheduled',
    });

    const tTok = await login(app, teach.username);
    const sPresTok = await login(app, sPresent.username);
    const sAbsTok = await login(app, sAbsent.username);
    const sOutTok = await login(app, sOutsider.username);
    const pTok = await login(app, parent.username);

    setClock('2026-06-15T04:30:00.000Z');
    await request(app).post(`/api/v1/lectures/${lec._id}/start`).set('Authorization', `Bearer ${tTok}`);
    const roomName = (await Lecture.findById(lec._id).lean()).roomName;

    // LiveKit confirms teacher + sPresent at t=0 and t=40m; sAbsent never appears.
    mock.state.participantsByRoom.set(roomName, [
      { identity: `teacher_${teach._id}`, tracks: [] },
      { identity: `student_${sPresent._id}`, tracks: [] },
    ]);
    await syncLiveLecturePresence(lec._id);
    setClock('2026-06-15T05:10:00.000Z');
    await syncLiveLecturePresence(lec._id);

    // Teacher disappears for 16 min -> auto-end triggers ON READ (GET /lectures/:id/live)!
    mock.state.participantsByRoom.set(roomName, [{ identity: `student_${sPresent._id}`, tracks: [] }]);
    setClock('2026-06-15T05:26:00.000Z');
    const liveRead = await request(app).get(`/api/v1/lectures/${lec._id}/live`).set('Authorization', `Bearer ${tTok}`);
    expect(liveRead.body.data.status).toBe('completed');

    // Suggestions created as source='live', confirmed=false -> DO NOT count in percentages or send absent notices!
    const sugPresent = await Attendance.findOne({ lectureId: lec._id, studentId: sPresent._id }).lean();
    const sugAbsent = await Attendance.findOne({ lectureId: lec._id, studentId: sAbsent._id }).lean();
    expect(sugPresent.confirmed).toBe(false);
    expect(sugPresent.status).toBe('present');
    expect(sugAbsent.confirmed).toBe(false);
    expect(sugAbsent.status).toBe('absent');
    expect(await Notification.countDocuments({ userId: sAbsent._id, type: 'attendance_absent' })).toBe(0);
    expect(await Notification.countDocuments({ userId: parent._id, type: 'attendance_absent' })).toBe(0);
    const pctBefore = await request(app).get('/api/v1/attendance').set('Authorization', `Bearer ${sAbsTok}`);
    expect(pctBefore.body.data.overall.total).toBe(0);
    expect(pctBefore.body.data.overall.percentage).toBeNull();

    // Verify attendance view shows suggestedStatus while savedStatus stays null until teacher confirms!
    const attView = await request(app).get(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${tTok}`);
    expect(attView.body.data.lecture.attendanceMarked).toBe(false);
    expect(attView.body.data.students.find((x) => x.studentId === String(sPresent._id)).suggestedStatus).toBe('present');

    // Log topic & confirm attendance -> NOW sAbsent gets absent notice and sees topic in Missed Topics!
    await request(app).put(`/api/v1/lectures/${lec._id}/coverage`).set('Authorization', `Bearer ${tTok}`).send({ topics: [{ topicId: String(topicId), status: 'completed' }] });
    await request(app).put(`/api/v1/lectures/${lec._id}/attendance`).set('Authorization', `Bearer ${tTok}`).send({
      expectedRevision: 0,
      records: [
        { studentId: String(sPresent._id), status: 'present' },
        { studentId: String(sAbsent._id), status: 'absent' },
      ],
    });
    expect(await Notification.countDocuments({ userId: sAbsent._id, type: 'attendance_absent' })).toBe(1);

    // Ordered recording links: empty -> "Recording not available yet"; outsider/parent -> 403
    expect((await request(app).get(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${sAbsTok}`)).body.data.message).toBe('Recording not available yet');
    expect((await request(app).get(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${sOutTok}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${pTok}`)).status).toBe(403);

    // Reject invalid URL, save valid ordered links (notifies eligible students ONCE!)
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${tTok}`).send({ parts: [{ title: 'Bad', url: 'https://evil.test/x' }] })).status).toBe(400);
    const savedLinks = await request(app).put(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${tTok}`).send({
      parts: [
        { title: 'Part 1', url: 'https://youtu.be/aaaaaaaaaaa' },
        { title: 'Part 2', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb' },
      ],
    });
    expect(savedLinks.status).toBe(200);
    expect(savedLinks.body.data.notifiedStudents).toBe(true);
    expect((await request(app).put(`/api/v1/lectures/${lec._id}/recording-links`).set('Authorization', `Bearer ${tTok}`).send({ parts: [{ title: 'Part 1', url: 'https://youtu.be/aaaaaaaaaaa' }] })).body.data.notifiedStudents).toBe(false);
    expect(await Notification.countDocuments({ userId: sAbsTok ? sAbsent._id : null, type: 'recording_available' })).toBe(1);

    // Missed topics reports hasRecording: true for sAbsent!
    const missed = await request(app).get('/api/v1/attendance/missed-topics').set('Authorization', `Bearer ${sAbsTok}`);
    expect(missed.body.data.missed[0].hasRecording).toBe(true);
    expect(sPresTok).toBeTruthy();

    // Test YouTube backup mid-class -> NEVER suggests anyone absent!
    const lecYt = await Lecture.create({
      batchId: batch._id, subjectId: dm._id, teacherId: teach._id, isExtra: true,
      date: '2026-06-16', startMin: 600, endMin: 660,
      startAt: new Date('2026-06-16T04:30:00.000Z'), endAt: new Date('2026-06-16T05:30:00.000Z'),
      status: 'scheduled',
    });
    setClock('2026-06-16T04:30:00.000Z');
    await request(app).post(`/api/v1/lectures/${lecYt._id}/start`).set('Authorization', `Bearer ${tTok}`);
    await request(app).post(`/api/v1/lectures/${lecYt._id}/youtube`).set('Authorization', `Bearer ${tTok}`).send({ url: 'https://youtube.com/live/ccccccccccc' });
    setClock('2026-06-16T05:00:00.000Z');
    await request(app).post(`/api/v1/lectures/${lecYt._id}/end`).set('Authorization', `Bearer ${tTok}`);
    expect(await Attendance.countDocuments({ lectureId: lecYt._id, status: 'absent' })).toBe(0);
    expect((await Lecture.findById(lecYt._id).lean()).liveSuggestionsIncomplete).toBe(true);
    // Live backup youtubeId is strictly separate from recordingParts!
    expect((await Lecture.findById(lecYt._id).lean()).youtubeId).toBe('ccccccccccc');
    expect((await Lecture.findById(lecYt._id).lean()).recordingParts).toHaveLength(0);

    // 24h teacher reminder fires ONCE for lecYt (which has no recording links)!
    setClock('2026-06-17T05:05:00.000Z');
    const rem1 = await runRecordingReminderSweep();
    expect(rem1.sent).toBe(1);
    const rem2 = await runRecordingReminderSweep();
    expect(rem2.sent).toBe(0);
    expect((await runAutoEndSweep()).length).toBe(0);
  });
});
