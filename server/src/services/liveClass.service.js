import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Conversation } from '../models/Conversation.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { parseYouTubeId } from '../utils/youtube.js';
import { getIO } from '../sockets/index.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import * as livekit from './livekit.service.js';

const START_EARLY_MS = 10 * 60 * 1000;
const AUTO_END_TEACHER_ABSENT_MS = 15 * 60 * 1000;
const AUTO_END_HARD_CAP_MS = 120 * 60 * 1000;
const RECORDING_LOCK_STALE_MS = 20 * 60 * 1000;
const SUGGEST_PRESENT_RATIO = 0.5;

export function buildRoomName(lectureId, epoch = 0) {
  return `ln_${String(lectureId)}_e${epoch}`;
}

export function getActualTeacherId(lecture) {
  return String(lecture.substituteTeacherId || lecture.teacherId);
}

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

export async function isEligibleStudentForLecture(lecture, studentId) {
  const user = await User.findById(studentId).select('_id role status name').lean();
  if (!user || user.role !== 'student' || user.status !== 'active') return false;
  const enr = await Enrollment.findOne({
    studentId,
    batchId: lecture.batchId,
    status: 'active',
  })
    .select('subjectIds')
    .lean();
  if (!enr) return false;
  return enrollmentTakesSubject(enr, lecture.subjectId);
}

export async function getEligibleStudentIdsForLecture(lecture) {
  const enrollments = await Enrollment.find({
    batchId: lecture.batchId,
    status: 'active',
  })
    .select('studentId subjectIds')
    .lean();
  const ids = enrollments
    .filter((e) => enrollmentTakesSubject(e, lecture.subjectId))
    .map((e) => String(e.studentId));
  if (!ids.length) return [];
  const activeUsers = await User.find({ _id: { $in: ids }, role: 'student', status: 'active' })
    .select('_id')
    .lean();
  return activeUsers.map((u) => String(u._id));
}

export async function assertLiveAccess(lecture, user, { requireTeacher = false, allowEnded = false } = {}) {
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (user.role === 'parent') {
    throw new AppError('Parents cannot join live classes.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const actualTeacherId = getActualTeacherId(lecture);
  const isTeacher = user.role === 'teacher' && String(user._id) === actualTeacherId;
  const isAdmin = user.role === 'admin';

  if (requireTeacher && !isTeacher) {
    throw new AppError(
      'Only the assigned teacher (or substitute when assigned) can perform this action.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }

  if (isTeacher || isAdmin) {
    return { isTeacher, isAdmin, isStudent: false };
  }

  if (user.role === 'student') {
    const blocked = (lecture.blockedUserIds || []).map(String).includes(String(user._id));
    if (blocked && !allowEnded) {
      throw new AppError('You were removed from this live class.', {
        statusCode: 403,
        code: 'REMOVED_FROM_CLASS',
      });
    }
    const eligible = await isEligibleStudentForLecture(lecture, user._id);
    if (!eligible) {
      throw new AppError('You are not enrolled in this batch and subject.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    return { isTeacher: false, isAdmin: false, isStudent: true };
  }

  throw new AppError('Access denied.', { statusCode: 403, code: 'FORBIDDEN' });
}

export async function ensureLectureConversation(lecture) {
  const existing = await Conversation.findOne({ kind: 'lecture', lectureId: lecture._id }).lean();
  if (existing) return existing;
  try {
    const created = await Conversation.create({
      kind: 'lecture',
      batchId: lecture.batchId,
      lectureId: lecture._id,
      memberIds: [],
    });
    return created.toObject();
  } catch (err) {
    if (err?.code === 11000) {
      return Conversation.findOne({ kind: 'lecture', lectureId: lecture._id }).lean();
    }
    throw err;
  }
}

export function emitClassEvent(lectureId, event, payload) {
  const io = getIO();
  if (!io) return;
  io.to(`lecture:${String(lectureId)}`).emit(event, payload);
}

/**
 * Merges overlapping [joinedAt, leftAt] intervals inside [windowStart, windowEnd]
 * so two tabs or rapid reconnects can never double-count presence time.
 */
export function mergePresenceSeconds(intervals, windowStartMs, windowEndMs) {
  if (!Array.isArray(intervals) || !intervals.length) return 0;
  const clamped = [];
  for (const iv of intervals) {
    const rawStart = new Date(iv.joinedAt).getTime();
    const rawEnd = new Date(iv.leftAt || iv.lastSeenAt || windowEndMs).getTime();
    const s = Math.max(windowStartMs, rawStart);
    const e = Math.min(windowEndMs, rawEnd);
    if (e > s) clamped.push([s, e]);
  }
  if (!clamped.length) return 0;
  clamped.sort((a, b) => a[0] - b[0]);
  let totalMs = 0;
  let [curS, curE] = clamped[0];
  for (let i = 1; i < clamped.length; i += 1) {
    const [s, e] = clamped[i];
    if (s <= curE) {
      if (e > curE) curE = e;
    } else {
      totalMs += curE - curS;
      curS = s;
      curE = e;
    }
  }
  totalMs += curE - curS;
  return Math.max(0, Math.round(totalMs / 1000));
}

/**
 * Builds unconfirmed live attendance suggestions (`source: 'live', confirmed: false`).
 * - NEVER overwrites manual or confirmed attendance rows.
 * - NEVER sends absent notices or affects percentages/alerts/locks.
 * - If class switched to YouTube backup (`liveSuggestionsIncomplete`), NEVER suggests absent!
 */
export async function computeLiveAttendanceSuggestions(lecture, endedAt) {
  const full = await Lecture.findById(lecture._id)
    .select('+livePresence batchId subjectId date liveStartedAt liveEndedAt liveSuggestionsIncomplete mode')
    .lean();
  if (!full || !full.liveStartedAt) return { created: 0, skippedConfirmed: 0, incomplete: true };

  const startMs = new Date(full.liveStartedAt).getTime();
  const endMs = Math.max(startMs + 1000, new Date(endedAt || full.liveEndedAt || getNow()).getTime());
  const durationSec = Math.max(1, Math.round((endMs - startMs) / 1000));
  const incomplete = Boolean(full.liveSuggestionsIncomplete || full.mode === 'youtube');

  const eligibleIds = await getEligibleStudentIdsForLecture(full);
  const presenceByStudent = new Map();
  for (const iv of full.livePresence || []) {
    if (iv.role !== 'student') continue;
    const sid = String(iv.userId);
    if (!presenceByStudent.has(sid)) presenceByStudent.set(sid, []);
    presenceByStudent.get(sid).push(iv);
  }

  const allIds = [...new Set([...eligibleIds, ...presenceByStudent.keys()])];
  if (!allIds.length) return { created: 0, skippedConfirmed: 0, incomplete };

  const existingRows = await Attendance.find({
    lectureId: full._id,
    studentId: { $in: allIds },
  }).lean();
  const existingMap = new Map(existingRows.map((r) => [String(r.studentId), r]));

  let created = 0;
  let skippedConfirmed = 0;
  for (const sid of allIds) {
    const existing = existingMap.get(sid);
    if (existing && (existing.confirmed || existing.source === 'manual')) {
      skippedConfirmed += 1;
      continue;
    }

    const joinedSec = mergePresenceSeconds(presenceByStudent.get(sid) || [], startMs, endMs);
    const meetsThreshold = joinedSec >= Math.ceil(durationSec * SUGGEST_PRESENT_RATIO);

    // If class moved to YouTube backup, NEVER suggest anyone as absent!
    if (incomplete && !meetsThreshold) {
      // Remove any earlier unconfirmed absent suggestion if present.
      if (existing && !existing.confirmed) {
        await Attendance.deleteOne({ _id: existing._id });
      }
      continue;
    }

    const suggestedStatus = meetsThreshold ? 'present' : 'absent';
    await Attendance.findOneAndUpdate(
      { lectureId: full._id, studentId: sid },
      {
        $set: {
          batchId: full.batchId,
          subjectId: full.subjectId,
          date: full.date,
          status: suggestedStatus,
          source: 'live',
          confirmed: false,
          joinedSec,
        },
      },
      { upsert: true }
    );
    created += 1;
  }

  return { created, skippedConfirmed, incomplete, durationSec };
}

/**
 * Ends a live class atomically:
 * - Disconnects & deletes the LiveKit room (bumping roomEpoch invalidates old tokens).
 * - Closes open presence intervals.
 * - Computes live suggestions (never overwriting manual marks / never sending absent notices).
 * - Broadcasts `class:status` with status='completed'.
 */
export async function finalizeEndClass({
  lectureId,
  actorId = null,
  reason = 'ended_by_teacher',
  now = getNow(),
}) {
  const full = await Lecture.findById(lectureId).select('+livePresence').lean();
  if (!full || full.status !== 'live') return full;

  const oldRoomName = full.roomName;
  const closedPresence = (full.livePresence || []).map((iv) => ({
    ...iv,
    leftAt: iv.leftAt || now,
  }));

  const nextEpoch = (full.roomEpoch || 0) + 1;
  const durationSec = full.liveStartedAt
    ? Math.max(0, Math.round((now.getTime() - new Date(full.liveStartedAt).getTime()) / 1000))
    : 0;

  const updated = await Lecture.findOneAndUpdate(
    { _id: full._id, status: 'live' },
    {
      $set: {
        status: 'completed',
        liveEndedAt: now,
        liveEndedReason: reason,
        durationSec,
        roomEpoch: nextEpoch,
        roomName: buildRoomName(full._id, nextEpoch),
        isRecording: false,
        recordingOwnerId: null,
        recordingLockId: '',
        recordingLockAt: null,
        raisedHands: [],
        livePresence: closedPresence,
        // Close all open polls automatically when class ends (restarting never reopens them!).
        'polls.$[].isOpen': false,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    return Lecture.findById(lectureId).lean();
  }

  // Delete LiveKit room best-effort so everyone is disconnected and old tokens cannot rejoin.
  if (oldRoomName) {
    await livekit.deleteRoom(oldRoomName);
  }

  const suggestions = await computeLiveAttendanceSuggestions(updated, now);

  emitClassEvent(updated._id, 'class:status', {
    lectureId: String(updated._id),
    status: 'completed',
    reason,
    mode: updated.mode,
    isRecording: false,
    liveEndedAt: now.toISOString(),
    liveSuggestionsIncomplete: Boolean(updated.liveSuggestionsIncomplete),
  });
  if ((full.polls || []).some((p) => p.isOpen)) {
    emitClassEvent(updated._id, 'poll:update', {
      lectureId: String(updated._id),
      isOpen: false,
      action: 'auto_closed',
    });
  }

  if (actorId) {
    await recordActivity({
      actorId,
      action: 'lecture.live_end',
      entity: 'lectures',
      entityId: updated._id,
      before: { status: 'live' },
      after: {
        status: 'completed',
        reason,
        durationSec,
        suggestionsCreated: suggestions.created,
        liveSuggestionsIncomplete: Boolean(updated.liveSuggestionsIncomplete),
      },
    });
  }

  return { lecture: updated, suggestions };
}

/**
 * Polls LiveKit for real server-confirmed participants ONLY:
 * - Updates presence intervals ONLY for users LiveKit confirms are in the room.
 * - Re-kicks any blocked or newly-ineligible user who reconnected with an old token.
 * - Updates `liveLastTeacherSeenAt` ONLY if LiveKit confirms the teacher is present.
 * - Auto-ends if teacher has been absent >= 15 min OR past endAt + 120 min.
 */
export async function syncLiveLecturePresence(lectureId, now = getNow()) {
  const full = await Lecture.findById(lectureId).select('+livePresence').lean();
  if (!full || full.status !== 'live') return { status: full?.status || null, autoEnded: false };

  const actualTeacherId = getActualTeacherId(full);
  const blockedSet = new Set((full.blockedUserIds || []).map(String));
  let participants = [];
  let livekitOk = true;

  if (full.mode === 'livekit' && full.roomName) {
    try {
      participants = await livekit.listParticipants(full.roomName);
    } catch {
      livekitOk = false;
    }
  }

  if (livekitOk && full.mode === 'livekit') {
    const presentIds = new Map(); // userId -> { role, identity }
    for (const p of participants) {
      const uid = livekit.parseUserIdFromIdentity(p.identity);
      if (!uid) continue;

      if (uid === actualTeacherId) {
        presentIds.set(uid, { role: 'teacher', identity: p.identity });
        continue;
      }

      if (blockedSet.has(uid)) {
        await livekit.removeParticipant(full.roomName, p.identity);
        emitClassEvent(full._id, 'class:kicked', { lectureId: String(full._id), userId: uid });
        continue;
      }

      const u = await User.findById(uid).select('_id role status').lean();
      if (!u || u.status !== 'active') {
        await livekit.removeParticipant(full.roomName, p.identity);
        continue;
      }

      if (u.role === 'admin') {
        presentIds.set(uid, { role: 'admin', identity: p.identity });
        continue;
      }

      if (u.role === 'student') {
        const eligible = await isEligibleStudentForLecture(full, uid);
        if (!eligible) {
          await livekit.removeParticipant(full.roomName, p.identity);
          emitClassEvent(full._id, 'class:kicked', { lectureId: String(full._id), userId: uid });
          continue;
        }
        presentIds.set(uid, { role: 'student', identity: p.identity });
        continue;
      }

      // Parents or unauthorized users are always kicked immediately.
      await livekit.removeParticipant(full.roomName, p.identity);
    }

    const intervals = Array.isArray(full.livePresence) ? full.livePresence.map((iv) => ({ ...iv })) : [];
    // Extend or close existing open intervals
    const openForUser = new Set();
    for (const iv of intervals) {
      if (!iv.leftAt) {
        const uid = String(iv.userId);
        if (presentIds.has(uid)) {
          iv.lastSeenAt = now;
          openForUser.add(uid);
        } else {
          iv.leftAt = now;
        }
      }
    }
    // Open new interval for newly confirmed participants
    for (const [uid, meta] of presentIds.entries()) {
      if (!openForUser.has(uid)) {
        intervals.push({
          userId: uid,
          role: meta.role,
          joinedAt: now,
          lastSeenAt: now,
          leftAt: null,
        });
      }
    }

    const teacherPresent = presentIds.has(actualTeacherId);
    const updateSet = { livePresence: intervals };
    if (teacherPresent) {
      updateSet.liveLastTeacherSeenAt = now;
    }

    await Lecture.updateOne({ _id: full._id, status: 'live' }, { $set: updateSet });

    const lastSeen = teacherPresent
      ? now
      : new Date(full.liveLastTeacherSeenAt || full.liveStartedAt || now);
    const teacherAbsentMs = now.getTime() - lastSeen.getTime();
    const hardCapMs = new Date(full.endAt).getTime() + AUTO_END_HARD_CAP_MS;

    if (teacherAbsentMs >= AUTO_END_TEACHER_ABSENT_MS || now.getTime() >= hardCapMs) {
      const reason =
        now.getTime() >= hardCapMs ? 'auto_ended_hard_cap' : 'auto_ended_teacher_absent';
      await finalizeEndClass({ lectureId: full._id, reason, now });
      return {
        status: 'completed',
        autoEnded: true,
        reason,
        teacherPresent: false,
        participantCount: 0,
      };
    }

    return {
      status: 'live',
      autoEnded: false,
      teacherPresent,
      participantCount: presentIds.size,
    };
  }

  // Fallback check if LiveKit is unreachable or class is in YouTube backup mode: still enforce hard cap + teacher absence.
  const lastSeen = new Date(full.liveLastTeacherSeenAt || full.liveStartedAt || now);
  const teacherAbsentMs = now.getTime() - lastSeen.getTime();
  const hardCapMs = new Date(full.endAt).getTime() + AUTO_END_HARD_CAP_MS;
  if (now.getTime() >= hardCapMs || (full.mode === 'livekit' && teacherAbsentMs >= AUTO_END_TEACHER_ABSENT_MS)) {
    const reason =
      now.getTime() >= hardCapMs ? 'auto_ended_hard_cap' : 'auto_ended_teacher_absent';
    await finalizeEndClass({ lectureId: full._id, reason, now });
    return { status: 'completed', autoEnded: true, reason, teacherPresent: false };
  }

  return { status: 'live', autoEnded: false, livekitOk };
}

export async function runAutoEndSweep(now = getNow()) {
  const liveLectures = await Lecture.find({ status: 'live' }).select('_id').lean();
  const results = [];
  for (const l of liveLectures) {
    try {
      const r = await syncLiveLecturePresence(l._id, now);
      results.push({ lectureId: String(l._id), ...r });
    } catch {
      results.push({ lectureId: String(l._id), error: true });
    }
  }
  return results;
}

export async function startLiveClass({ lectureId, actor }) {
  const now = getNow();
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });

  if (lecture.status === 'cancelled') {
    throw new AppError('Cancelled classes cannot be started.', {
      statusCode: 400,
      code: 'LECTURE_CANCELLED',
    });
  }

  const startMs = new Date(lecture.startAt).getTime();
  const endMs = new Date(lecture.endAt).getTime();

  // Idempotent if already live
  if (lecture.status === 'live') {
    await ensureLectureConversation(lecture);
    await Lecture.updateOne({ _id: lecture._id }, { $set: { liveLastTeacherSeenAt: now } });
    return getLiveState(lecture._id, actor);
  }

  if (now.getTime() < startMs - START_EARLY_MS) {
    throw new AppError('You can start this class up to 10 minutes before its scheduled start time.', {
      statusCode: 400,
      code: 'TOO_EARLY_TO_START',
    });
  }

  // Ended by mistake or auto-end: allow restart BEFORE endAt, preserving chat & presence!
  const isRestart = lecture.status === 'completed';
  if (isRestart && now.getTime() >= endMs) {
    throw new AppError('A completed class can only be restarted before its scheduled end time.', {
      statusCode: 400,
      code: 'CANNOT_RESTART_AFTER_END',
    });
  }

  const roomName = lecture.roomName || buildRoomName(lecture._id, lecture.roomEpoch || 0);
  let startMode = 'livekit';
  let livekitWarning = null;
  try {
    await livekit.createRoom(roomName);
  } catch (err) {
    // Allow starting even if LiveKit is unreachable/limit-reached so teacher can immediately switch to YouTube backup.
    if (err?.code === 'LIVEKIT_UNAVAILABLE' || err?.code === 'LIVEKIT_LIMIT_REACHED') {
      livekitWarning = { code: err.code, message: err.message };
    } else {
      throw err;
    }
  }

  const setFields = {
    status: 'live',
    mode: lecture.mode === 'youtube' && lecture.youtubeId ? 'youtube' : startMode,
    roomName,
    liveLastTeacherSeenAt: now,
    liveEndedAt: null,
    liveEndedReason: '',
    isRecording: false,
    recordingOwnerId: null,
    recordingLockId: '',
    recordingLockAt: null,
  };
  if (!lecture.liveStartedAt) {
    setFields.liveStartedAt = now;
  }

  const updated = await Lecture.findOneAndUpdate(
    { _id: lecture._id, status: { $in: ['scheduled', 'completed'] } },
    { $set: setFields },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Could not start this class right now.', { statusCode: 409, code: 'STATE_CONFLICT' });
  }

  const conversation = await ensureLectureConversation(updated);

  if (!isRestart) {
    const [batch, subject, eligibleStudentIds] = await Promise.all([
      Batch.findById(updated.batchId).select('name').lean(),
      Subject.findById(updated.subjectId).select('name').lean(),
      getEligibleStudentIdsForLecture(updated),
    ]);
    for (const sid of eligibleStudentIds) {
      await notifyUserWithPrefs({
        userId: sid,
        type: 'live_class_started',
        title: `Live class started: ${subject?.name || 'Class'}`,
        body: `${batch?.name || ''} class is live now. Tap to join.`,
        link: `/live/${updated._id}`,
        dedupeKey: `live_start:${updated._id}:e${updated.roomEpoch || 0}:${sid}`,
      }).catch(() => {});
    }
  }

  await recordActivity({
    actorId: actor._id,
    action: isRestart ? 'lecture.live_restart' : 'lecture.live_start',
    entity: 'lectures',
    entityId: updated._id,
    before: { status: lecture.status },
    after: { status: 'live', roomName, isRestart },
  });

  emitClassEvent(updated._id, 'class:status', {
    lectureId: String(updated._id),
    status: 'live',
    mode: updated.mode,
    youtubeId: updated.youtubeId || '',
    isRecording: false,
    chatDisabled: Boolean(updated.chatDisabled),
    liveStartedAt: updated.liveStartedAt,
  });

  const state = await getLiveState(updated._id, actor);
  return { ...state, conversationId: String(conversation._id), ...(livekitWarning ? { warning: livekitWarning } : {}) };
}

export async function endLiveClass({ lectureId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });

  if (lecture.status !== 'live') {
    return { lectureId: String(lecture._id), status: lecture.status, alreadyEnded: true };
  }

  const result = await finalizeEndClass({
    lectureId: lecture._id,
    actorId: actor._id,
    reason: 'ended_by_teacher',
  });
  return {
    lectureId: String(lecture._id),
    status: 'completed',
    suggestions: result.suggestions,
    redirectTo: `/teacher/lectures/${lecture._id}/log`,
  };
}

export async function joinLiveClass({ lectureId, actor }) {
  const now = getNow();
  let lecture = await Lecture.findById(lectureId).lean();
  const perms = await assertLiveAccess(lecture, actor);

  // Check auto-end on read/join in case the server slept.
  if (lecture.status === 'live') {
    const sync = await syncLiveLecturePresence(lecture._id, now);
    if (sync.autoEnded) {
      throw new AppError('This live class has ended.', {
        statusCode: 400,
        code: 'CLASS_ENDED',
      });
    }
    lecture = await Lecture.findById(lectureId).lean();
  }

  if (lecture.status !== 'live') {
    throw new AppError(
      lecture.status === 'completed' ? 'This class has ended.' : 'This class has not started yet.',
      { statusCode: 400, code: lecture.status === 'completed' ? 'CLASS_ENDED' : 'CLASS_NOT_LIVE' }
    );
  }

  const conversation = await ensureLectureConversation(lecture);
  const roleLabel = perms.isTeacher ? 'teacher' : perms.isAdmin ? 'admin' : 'student';
  const identity = livekit.buildParticipantIdentity(roleLabel, actor._id);

  // Hard SFU permissions — students & admin observers join muted with zero publish rights.
  const hand = (lecture.raisedHands || []).find((h) => String(h.userId) === String(actor._id));
  let canPublish = false;
  let canPublishSources = [];
  if (perms.isTeacher) {
    canPublish = true;
    canPublishSources = livekit.getTeacherPublishSources();
  } else if (perms.isStudent && hand?.micGranted) {
    canPublish = true;
    canPublishSources = livekit.getStudentMicOnlySources();
  }

  let livekitPayload = null;
  let livekitError = null;
  if (lecture.mode === 'livekit') {
    try {
      livekitPayload = await livekit.issueRoomToken({
        roomName: lecture.roomName,
        identity,
        name: actor.name || roleLabel,
        role: roleLabel,
        canPublish,
        canPublishSources,
        ttl: '20m',
      });
    } catch (err) {
      livekitError = { code: err.code || 'LIVEKIT_UNAVAILABLE', message: err.message };
    }
  }

  if (perms.isTeacher) {
    await Lecture.updateOne({ _id: lecture._id }, { $set: { liveLastTeacherSeenAt: now } });
  }

  const state = await getLiveState(lecture._id, actor);
  return {
    ...state,
    conversationId: String(conversation._id),
    identity,
    livekit: livekitPayload,
    ...(livekitError ? { livekitError } : {}),
  };
}

export async function getLiveState(lectureId, actor) {
  let lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const perms = await assertLiveAccess(lecture, actor, { allowEnded: true });

  // Also check auto-end when the class is read (handles server sleep!).
  if (lecture.status === 'live') {
    await syncLiveLecturePresence(lecture._id);
    lecture = await Lecture.findById(lectureId).lean();
  }

  const [batch, subject, teacher, subTeacher, conversation] = await Promise.all([
    Batch.findById(lecture.batchId).select('name academicYear').lean(),
    Subject.findById(lecture.subjectId).select('name').lean(),
    User.findById(lecture.teacherId).select('name').lean(),
    lecture.substituteTeacherId
      ? User.findById(lecture.substituteTeacherId).select('name').lean()
      : null,
    Conversation.findOne({ kind: 'lecture', lectureId: lecture._id }).select('_id').lean(),
  ]);

  const handUserIds = (lecture.raisedHands || []).map((h) => h.userId);
  const handUsers = handUserIds.length
    ? await User.find({ _id: { $in: handUserIds } }).select('name').lean()
    : [];
  const handNameMap = new Map(handUsers.map((u) => [String(u._id), u.name]));

  const now = getNow();
  const teacherLastSeen = lecture.liveLastTeacherSeenAt
    ? new Date(lecture.liveLastTeacherSeenAt)
    : lecture.liveStartedAt
      ? new Date(lecture.liveStartedAt)
      : null;
  const waitingForTeacher =
    lecture.status === 'live' &&
    lecture.mode === 'livekit' &&
    teacherLastSeen &&
    now.getTime() - teacherLastSeen.getTime() > 45 * 1000;

  return {
    lectureId: String(lecture._id),
    batchId: String(lecture.batchId),
    batchName: batch?.name || '',
    subjectId: String(lecture.subjectId),
    subjectName: subject?.name || '',
    teacherName: subTeacher?.name || teacher?.name || '',
    date: lecture.date,
    startMin: lecture.startMin,
    endMin: lecture.endMin,
    startAt: lecture.startAt,
    endAt: lecture.endAt,
    status: lecture.status,
    mode: lecture.mode,
    youtubeId: lecture.youtubeId || '',
    isRecording: Boolean(lecture.isRecording),
    chatDisabled: Boolean(lecture.chatDisabled),
    liveStartedAt: lecture.liveStartedAt || null,
    liveEndedAt: lecture.liveEndedAt || null,
    liveEndedReason: lecture.liveEndedReason || '',
    liveSuggestionsIncomplete: Boolean(lecture.liveSuggestionsIncomplete),
    waitingForTeacher: Boolean(waitingForTeacher),
    conversationId: conversation ? String(conversation._id) : null,
    canRestart:
      perms.isTeacher && lecture.status === 'completed' && now < new Date(lecture.endAt),
    myRole: perms.isTeacher ? 'teacher' : perms.isAdmin ? 'admin' : 'student',
    // Students only see their own hand state; teacher/admin see full queue.
    raisedHands: perms.isStudent
      ? (lecture.raisedHands || [])
          .filter((h) => String(h.userId) === String(actor._id))
          .map((h) => ({ userId: String(h.userId), raisedAt: h.raisedAt, micGranted: Boolean(h.micGranted) }))
      : (lecture.raisedHands || []).map((h) => ({
          userId: String(h.userId),
          name: handNameMap.get(String(h.userId)) || 'Student',
          raisedAt: h.raisedAt,
          micGranted: Boolean(h.micGranted),
        })),
    recordingPartsCount: (lecture.recordingParts || []).length,
  };
}

export async function setHandState({ lectureId, actor, raised }) {
  const lecture = await Lecture.findById(lectureId).lean();
  const perms = await assertLiveAccess(lecture, actor);
  if (!perms.isStudent) {
    throw new AppError('Only students can raise or lower hands.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (lecture.status !== 'live') {
    throw new AppError('Class is not live.', { statusCode: 400, code: 'CLASS_NOT_LIVE' });
  }

  let updated;
  if (raised) {
    const already = (lecture.raisedHands || []).find((h) => String(h.userId) === String(actor._id));
    if (!already) {
      updated = await Lecture.findByIdAndUpdate(
        lecture._id,
        { $push: { raisedHands: { userId: actor._id, raisedAt: getNow(), micGranted: false } } },
        { returnDocument: 'after' }
      ).lean();
    } else {
      updated = lecture;
    }
  } else {
    const existingHand = (lecture.raisedHands || []).find((h) => String(h.userId) === String(actor._id));
    if (existingHand?.micGranted && lecture.roomName) {
      await livekit.updateParticipantMicPermission(
        lecture.roomName,
        livekit.buildParticipantIdentity('student', actor._id),
        false
      ).catch(() => {});
    }
    updated = await Lecture.findByIdAndUpdate(
      lecture._id,
      { $pull: { raisedHands: { userId: actor._id } } },
      { returnDocument: 'after' }
    ).lean();
  }

  emitClassEvent(lecture._id, 'class:hand', {
    lectureId: String(lecture._id),
    userId: String(actor._id),
    name: actor.name,
    raised: Boolean(raised),
  });

  return { raised: Boolean(raised), raisedHandsCount: (updated.raisedHands || []).length };
}

export async function setParticipantMic({ lectureId, targetUserId, allow, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });
  if (lecture.status !== 'live') {
    throw new AppError('Class is not live.', { statusCode: 400, code: 'CLASS_NOT_LIVE' });
  }

  const eligible = await isEligibleStudentForLecture(lecture, targetUserId);
  if (!eligible) {
    throw new AppError('Student is not eligible for this class.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  // Strictly microphone ONLY — never camera or screen share!
  await livekit.updateParticipantMicPermission(
    lecture.roomName,
    livekit.buildParticipantIdentity('student', targetUserId),
    Boolean(allow)
  );

  if (allow) {
    const hasHand = (lecture.raisedHands || []).some((h) => String(h.userId) === String(targetUserId));
    if (hasHand) {
      await Lecture.updateOne(
        { _id: lecture._id, 'raisedHands.userId': targetUserId },
        { $set: { 'raisedHands.$.micGranted': true } }
      );
    } else {
      await Lecture.updateOne(
        { _id: lecture._id },
        { $push: { raisedHands: { userId: targetUserId, raisedAt: getNow(), micGranted: true } } }
      );
    }
  } else {
    await Lecture.updateOne(
      { _id: lecture._id, 'raisedHands.userId': targetUserId },
      { $set: { 'raisedHands.$.micGranted': false } }
    );
  }

  emitClassEvent(lecture._id, 'class:hand', {
    lectureId: String(lecture._id),
    userId: String(targetUserId),
    micGranted: Boolean(allow),
  });

  return { userId: String(targetUserId), micGranted: Boolean(allow) };
}

export async function muteAllStudents({ lectureId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });
  if (lecture.status !== 'live') {
    throw new AppError('Class is not live.', { statusCode: 400, code: 'CLASS_NOT_LIVE' });
  }

  const granted = (lecture.raisedHands || []).filter((h) => h.micGranted);
  for (const h of granted) {
    await livekit.updateParticipantMicPermission(
      lecture.roomName,
      livekit.buildParticipantIdentity('student', h.userId),
      false
    ).catch(() => {});
  }

  // Also mute any student currently publishing mic in LiveKit
  const participants = await livekit.listParticipants(lecture.roomName).catch(() => []);
  for (const p of participants) {
    if (String(p.identity || '').startsWith('student_')) {
      await livekit.updateParticipantMicPermission(lecture.roomName, p.identity, false).catch(() => {});
    }
  }

  await Lecture.updateOne(
    { _id: lecture._id },
    { $set: { 'raisedHands.$[].micGranted': false } }
  );

  emitClassEvent(lecture._id, 'class:status', {
    lectureId: String(lecture._id),
    status: lecture.status,
    mode: lecture.mode,
    isRecording: Boolean(lecture.isRecording),
    mutedAll: true,
  });

  return { muted: true };
}

export async function removeAndBlockParticipant({ lectureId, targetUserId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });
  if (lecture.status !== 'live') {
    throw new AppError('Class is not live.', { statusCode: 400, code: 'CLASS_NOT_LIVE' });
  }
  if (String(targetUserId) === getActualTeacherId(lecture)) {
    throw new AppError('You cannot remove yourself from the class.', {
      statusCode: 400,
      code: 'CANNOT_REMOVE_SELF',
    });
  }

  await Lecture.updateOne(
    { _id: lecture._id },
    {
      $addToSet: { blockedUserIds: targetUserId },
      $pull: { raisedHands: { userId: targetUserId } },
    }
  );

  await livekit.removeParticipant(
    lecture.roomName,
    livekit.buildParticipantIdentity('student', targetUserId)
  );

  emitClassEvent(lecture._id, 'class:kicked', {
    lectureId: String(lecture._id),
    userId: String(targetUserId),
  });

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.participant_removed',
    entity: 'lectures',
    entityId: lecture._id,
    after: { removedUserId: String(targetUserId) },
  });

  return { removed: true, blockedUserId: String(targetUserId) };
}

export async function toggleClassChat({ lectureId, disabled, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });
  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    { $set: { chatDisabled: Boolean(disabled) } },
    { returnDocument: 'after' }
  ).lean();

  emitClassEvent(lecture._id, 'class:chat_toggle', {
    lectureId: String(lecture._id),
    chatDisabled: Boolean(updated.chatDisabled),
  });

  return { chatDisabled: Boolean(updated.chatDisabled) };
}

/**
 * Atomic single-recorder lock: only ONE tab or device can record a class at a time.
 */
export async function setRecordingState({ lectureId, active, deviceId, actor }) {
  const now = getNow();
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });

  const lockId = String(deviceId || '').trim().slice(0, 80);
  if (!lockId) {
    throw new AppError('Recording device identifier is required.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  if (active) {
    if (lecture.status !== 'live') {
      throw new AppError('Start the class before recording.', {
        statusCode: 400,
        code: 'CLASS_NOT_LIVE',
      });
    }
    const staleBefore = new Date(now.getTime() - RECORDING_LOCK_STALE_MS);
    const updated = await Lecture.findOneAndUpdate(
      {
        _id: lecture._id,
        status: 'live',
        $or: [
          { isRecording: false },
          { recordingLockId: lockId },
          { recordingLockAt: { $lt: staleBefore } },
          { recordingLockAt: null },
        ],
      },
      {
        $set: {
          isRecording: true,
          recordingOwnerId: actor._id,
          recordingLockId: lockId,
          recordingLockAt: now,
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      throw new AppError('Another tab or device is already recording this class.', {
        statusCode: 409,
        code: 'RECORDING_ALREADY_ACTIVE',
      });
    }

    emitClassEvent(lecture._id, 'class:status', {
      lectureId: String(lecture._id),
      status: updated.status,
      mode: updated.mode,
      isRecording: true,
    });
    return { isRecording: true, recordingLockId: lockId };
  }

  // Stop: only current lock holder (or stale unlock) releases the lock.
  const released = await Lecture.findOneAndUpdate(
    {
      _id: lecture._id,
      $or: [{ recordingLockId: lockId }, { recordingLockId: '' }, { isRecording: false }],
    },
    {
      $set: {
        isRecording: false,
        recordingOwnerId: null,
        recordingLockId: '',
        recordingLockAt: null,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (released) {
    emitClassEvent(lecture._id, 'class:status', {
      lectureId: String(lecture._id),
      status: released.status,
      mode: released.mode,
      isRecording: false,
    });
  }

  return { isRecording: false };
}

export async function switchToYouTubeBackup({ lectureId, youtubeUrl, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  const perms = await assertLiveAccess(lecture, actor);
  if (!perms.isTeacher && !perms.isAdmin) {
    throw new AppError('Only the teacher or admin can switch to YouTube backup.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (lecture.status !== 'live') {
    throw new AppError('Class must be live to switch to YouTube backup.', {
      statusCode: 400,
      code: 'CLASS_NOT_LIVE',
    });
  }

  const youtubeId = parseYouTubeId(youtubeUrl);
  if (!youtubeId) {
    throw new AppError('Enter a valid YouTube link (youtube.com/watch, youtu.be, or youtube.com/live).', {
      statusCode: 400,
      code: 'INVALID_YOUTUBE_URL',
    });
  }

  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    {
      $set: {
        mode: 'youtube',
        youtubeId,
        // Addition #3: moving to YouTube means LiveKit presence is incomplete -> never suggest anyone absent!
        liveSuggestionsIncomplete: true,
        liveLastTeacherSeenAt: getNow(),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  emitClassEvent(lecture._id, 'class:status', {
    lectureId: String(lecture._id),
    status: 'live',
    mode: 'youtube',
    youtubeId,
    isRecording: Boolean(updated.isRecording),
    liveSuggestionsIncomplete: true,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.youtube_backup',
    entity: 'lectures',
    entityId: lecture._id,
    after: { youtubeId, liveSuggestionsIncomplete: true },
  });

  return {
    mode: 'youtube',
    youtubeId,
    liveSuggestionsIncomplete: true,
  };
}
