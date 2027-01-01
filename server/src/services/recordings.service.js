import mongoose from 'mongoose';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { User } from '../models/User.js';
import { WatchProgress } from '../models/WatchProgress.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST, istMinutesToUTC } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { buildYouTubeEmbedUrl, parseYouTubeId } from '../utils/youtube.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { getActualTeacherId, getEligibleStudentIdsForLecture } from './liveClass.service.js';

const HOURS_24_MS = 24 * 60 * 60 * 1000;
const CAUGHT_UP_RATIO = 0.8;
const PROGRESS_RATE_WINDOW_MS = 60_000;
const PROGRESS_RATE_MAX = 12;
const progressRateBuckets = new Map(); // userId -> number[]

export function clearProgressRateLimits() {
  progressRateBuckets.clear();
}

function enforceProgressRateLimit(userId) {
  const key = String(userId);
  const now = Date.now();
  const list = (progressRateBuckets.get(key) || []).filter((ts) => now - ts < PROGRESS_RATE_WINDOW_MS);
  if (list.length >= PROGRESS_RATE_MAX) {
    throw new AppError('Too many progress updates. Please wait a moment.', {
      statusCode: 429,
      code: 'PROGRESS_RATE_LIMITED',
    });
  }
  list.push(now);
  progressRateBuckets.set(key, list);
}

/**
 * Merges overlapping [start, end] ranges clamped inside [0, maxDuration].
 * Rejects invalid/inverted/non-finite ranges.
 */
export function mergeWatchedRanges(existing = [], incoming = [], maxDuration = 0) {
  const combined = [];
  for (const pair of [...existing, ...incoming]) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const rawS = Number(pair[0]);
    const rawE = Number(pair[1]);
    if (!Number.isFinite(rawS) || !Number.isFinite(rawE)) continue;
    const s = Math.max(0, rawS);
    const e = maxDuration > 0 ? Math.min(maxDuration, rawE) : rawE;
    if (e > s) combined.push([Number(s.toFixed(2)), Number(e.toFixed(2))]);
  }
  if (!combined.length) return { ranges: [], watchedSec: 0 };
  combined.sort((a, b) => a[0] - b[0]);
  const merged = [combined[0]];
  for (let i = 1; i < combined.length; i += 1) {
    const [s, e] = combined[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) {
      if (e > last[1]) last[1] = e;
    } else {
      merged.push([s, e]);
    }
  }
  const watchedSec = Number(
    merged.reduce((acc, [s, e]) => acc + (e - s), 0).toFixed(2)
  );
  return { ranges: merged, watchedSec };
}

function serializeParts(parts = []) {
  return [...parts]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((p, idx) => ({
      id: p._id ? String(p._id) : undefined,
      title: p.title || `Part ${idx + 1}`,
      youtubeId: p.youtubeId,
      embedUrl: buildYouTubeEmbedUrl(p.youtubeId),
      order: idx,
      addedAt: p.addedAt || null,
    }));
}

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function getAllBatchIdsForLecture(lecture) {
  const ids = [lecture.batchId, ...(lecture.sharedBatchIds || [])].filter(Boolean).map(String);
  return [...new Set(ids)];
}

/**
 * Checks whether a user can view a class recording or uploaded video.
 * - Archived batches and subjects KEEP their recordings viewable for anyone who had access!
 * - Current active batch: ALL recordings for their subjects, including before they joined.
 * - Old batch (transferred/promoted/left): ONLY classes held during [from, to) for subjects they took.
 * - Parents: ALWAYS false (403).
 */
export async function canViewRecording(lecture, user) {
  if (!lecture || lecture.hidden) return false;
  if (user.role === 'parent') return false;
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    if (
      String(user._id) === getActualTeacherId(lecture) ||
      String(user._id) === String(lecture.teacherId) ||
      (lecture.uploadedBy && String(user._id) === String(lecture.uploadedBy))
    ) {
      return true;
    }
    const batchIds = getAllBatchIdsForLecture(lecture);
    const teaches = await Batch.exists({
      _id: { $in: batchIds },
      teaching: { $elemMatch: { teacherId: user._id, subjectId: lecture.subjectId } },
    });
    return Boolean(teaches);
  }
  if (user.role === 'student') {
    const batchIds = getAllBatchIdsForLecture(lecture);
    const enrollments = await Enrollment.find({
      studentId: user._id,
      batchId: { $in: batchIds },
    })
      .select('batchId status from to subjectIds')
      .lean();

    for (const enr of enrollments) {
      if (!enrollmentTakesSubject(enr, lecture.subjectId)) continue;
      if (enr.status === 'active') {
        // Current active batch: ALL recordings for their subjects, including before they joined!
        return true;
      }
      // Old batch: ONLY classes held during their enrollment interval [from, to)
      if (
        lecture.kind !== 'video' &&
        lecture.date >= enr.from &&
        (!enr.to || lecture.date < enr.to)
      ) {
        return true;
      }
      // Standalone uploaded videos in old batch only if dated inside [from, to)
      if (
        lecture.kind === 'video' &&
        lecture.date >= enr.from &&
        (!enr.to || lecture.date < enr.to)
      ) {
        return true;
      }
    }

    const hadAtt = await Attendance.exists({
      lectureId: lecture._id,
      studentId: user._id,
      confirmed: true,
    });
    return Boolean(hadAtt);
  }
  return false;
}

export async function getRecordingLinks({ lectureId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.hidden) {
    throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('You are not authorized to access this recording.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const [batch, subject, teacher] = await Promise.all([
    Batch.findById(lecture.batchId).select('name status').lean(),
    Subject.findById(lecture.subjectId).select('name status units').lean(),
    User.findById(lecture.substituteTeacherId || lecture.teacherId).select('name').lean(),
  ]);

  const topicNameMap = new Map();
  for (const u of subject?.units || []) {
    for (const t of u.topics || []) topicNameMap.set(String(t._id), t.name);
  }
  const topicIds =
    lecture.kind === 'video'
      ? (lecture.topicIds || []).map(String)
      : (lecture.topics || []).map((t) => String(t.topicId));

  const parts = serializeParts(lecture.recordingParts || []);
  return {
    lectureId: String(lecture._id),
    kind: lecture.kind || 'class',
    title: lecture.title || `${subject?.name || 'Class'} — ${lecture.date}`,
    date: lecture.date,
    batchId: String(lecture.batchId),
    batchName: batch?.name || '',
    batchArchived: batch?.status === 'archived',
    subjectId: String(lecture.subjectId),
    subjectName: subject?.name || '',
    subjectArchived: subject?.status === 'archived',
    teacherName: teacher?.name || '',
    topics: topicIds.map((tid) => ({ topicId: tid, name: topicNameMap.get(tid) || 'Topic' })),
    available: parts.length > 0,
    message: parts.length > 0 ? '' : 'Recording not available yet',
    parts,
    canManage:
      actor.role === 'admin' ||
      (actor.role === 'teacher' &&
        (lecture.kind === 'video'
          ? String(lecture.uploadedBy || lecture.teacherId) === String(actor._id)
          : String(actor._id) === getActualTeacherId(lecture))),
  };
}

/**
 * Replaces ordered YouTube recording parts (completely separate from live youtubeId backup).
 * - Preserves part _id only when youtubeId matches.
 * - Resets watchProgress.parts entries for any replaced or removed youtubeId!
 * - Notifies eligible students ONCE when the first recording link is saved.
 */
export async function saveRecordingLinks({ lectureId, parts, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.hidden) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const isAdmin = actor.role === 'admin';
  const isTeacher =
    actor.role === 'teacher' &&
    (lecture.kind === 'video'
      ? String(lecture.uploadedBy || lecture.teacherId) === String(actor._id)
      : String(actor._id) === getActualTeacherId(lecture));
  if (!isAdmin && !isTeacher) {
    throw new AppError('Only the assigned teacher (or uploader) or an admin can manage recording links.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const prevByYt = new Map((lecture.recordingParts || []).map((p) => [p.youtubeId, p]));
  const normalized = [];
  for (let i = 0; i < (parts || []).length; i += 1) {
    const item = parts[i];
    const youtubeId = parseYouTubeId(item.url || item.youtubeId);
    if (!youtubeId) {
      throw new AppError(
        `Recording link #${i + 1} is not a valid YouTube link. Use Unlisted YouTube links with embedding allowed.`,
        { statusCode: 400, code: 'INVALID_YOUTUBE_URL' }
      );
    }
    const existing = prevByYt.get(youtubeId);
    normalized.push({
      ...(existing?._id ? { _id: existing._id } : {}),
      title: String(item.title || `Part ${i + 1}`).trim().slice(0, 120) || `Part ${i + 1}`,
      youtubeId,
      order: i,
      addedBy: existing?.addedBy || actor._id,
      addedAt: existing?.addedAt || getNow(),
    });
  }

  const keptYtIds = new Set(normalized.map((p) => p.youtubeId));
  const removedYtIds = (lecture.recordingParts || [])
    .map((p) => p.youtubeId)
    .filter((id) => !keptYtIds.has(id));

  const shouldNotifyStudents = normalized.length > 0 && !lecture.recordingNotifiedAt;
  const now = getNow();
  const update = {
    recordingParts: normalized,
    ...(shouldNotifyStudents ? { recordingNotifiedAt: now } : {}),
  };

  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    { $set: update },
    { returnDocument: 'after' }
  ).lean();

  // Reset watchProgress ONLY for replaced/removed video parts!
  if (removedYtIds.length > 0) {
    await WatchProgress.updateMany(
      { lectureId: lecture._id },
      { $pull: { parts: { youtubeId: { $in: removedYtIds } } } }
    );
  }

  if (shouldNotifyStudents) {
    const [batch, subject, studentIds] = await Promise.all([
      Batch.findById(updated.batchId).select('name').lean(),
      Subject.findById(updated.subjectId).select('name').lean(),
      getEligibleStudentIdsForLecture(updated),
    ]);
    for (const sid of studentIds) {
      await notifyUserWithPrefs({
        userId: sid,
        type: 'recording_available',
        title: `Recording available: ${subject?.name || 'Class'}`,
        body: `The recording for ${batch?.name || ''} (${updated.date}) is ready to watch.`,
        link: `/recordings/${updated._id}`,
        dedupeKey: `rec_avail:${updated._id}:${sid}`,
      });
    }
  }

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.recording_links_save',
    entity: 'lectures',
    entityId: lecture._id,
    before: { count: (lecture.recordingParts || []).length },
    after: { count: normalized.length, youtubeIds: normalized.map((p) => p.youtubeId), resetYoutubeIds: removedYtIds },
  });

  return {
    lectureId: String(updated._id),
    available: normalized.length > 0,
    message: normalized.length > 0 ? '' : 'Recording not available yet',
    parts: serializeParts(updated.recordingParts),
    notifiedStudents: shouldNotifyStudents,
    resetYoutubeIds: removedYtIds,
  };
}

/**
 * Lists recorded lectures & uploaded videos scoped by role.
 * - Keeps archived batches/subjects viewable for those who had access!
 * - Student: active batch (all recordings incl. before joining) + old batches (only [from, to)).
 * - Parents: 403.
 */
export async function listRecordedLectures({ actor, query = {} }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot watch recorded lectures.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const baseFilter = {
    hidden: { $ne: true },
    'recordingParts.0': { $exists: true },
  };
  if (query.subjectId) baseFilter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.fromDate || query.toDate) {
    baseFilter.date = {};
    if (query.fromDate) baseFilter.date.$gte = query.fromDate;
    if (query.toDate) baseFilter.date.$lte = query.toDate;
  }
  if (query.topicId) {
    const tid = new mongoose.Types.ObjectId(query.topicId);
    baseFilter.$or = [{ 'topics.topicId': tid }, { topicIds: tid }];
  }
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (safe) {
      baseFilter.title = { $regex: safe, $options: 'i' };
    }
  }
  if (query.batchId) {
    const bid = new mongoose.Types.ObjectId(query.batchId);
    baseFilter.$and = [
      ...(baseFilter.$and || []),
      { $or: [{ batchId: bid }, { sharedBatchIds: bid }] },
    ];
  }

  let candidateLectures = await Lecture.find(baseFilter)
    .sort({ date: -1, createdAt: -1 })
    .lean();

  if (actor.role === 'student') {
    const enrollments = await Enrollment.find({ studentId: actor._id })
      .select('batchId status from to subjectIds')
      .lean();
    const attLecIds = new Set(
      (
        await Attendance.find({ studentId: actor._id, confirmed: true }).distinct('lectureId')
      ).map(String)
    );

    candidateLectures = candidateLectures.filter((lec) => {
      if (attLecIds.has(String(lec._id))) return true;
      const lecBatchIds = getAllBatchIdsForLecture(lec);
      return enrollments.some((enr) => {
        if (!lecBatchIds.includes(String(enr.batchId))) return false;
        if (!enrollmentTakesSubject(enr, lec.subjectId)) return false;
        if (enr.status === 'active') return true;
        return lec.date >= enr.from && (!enr.to || lec.date < enr.to);
      });
    });
  } else if (actor.role === 'teacher') {
    const taughtBatches = await Batch.find({ 'teaching.teacherId': actor._id })
      .select('_id teaching')
      .lean();
    const pairSet = new Set();
    for (const b of taughtBatches) {
      for (const t of b.teaching || []) {
        if (String(t.teacherId) === String(actor._id)) {
          pairSet.add(`${b._id}:${t.subjectId}`);
        }
      }
    }
    candidateLectures = candidateLectures.filter((lec) => {
      if (
        String(lec.teacherId) === String(actor._id) ||
        String(lec.substituteTeacherId) === String(actor._id) ||
        String(lec.uploadedBy) === String(actor._id)
      ) {
        return true;
      }
      return getAllBatchIdsForLecture(lec).some((bid) => pairSet.has(`${bid}:${lec.subjectId}`));
    });
  }

  const total = candidateLectures.length;
  const pageItems = candidateLectures.slice(skip, skip + limit);

  const batchIds = [...new Set(pageItems.flatMap((l) => getAllBatchIdsForLecture(l)))];
  const subjectIds = [...new Set(pageItems.map((l) => String(l.subjectId)))];
  const teacherIds = [
    ...new Set(
      pageItems.flatMap((l) => [l.teacherId, l.substituteTeacherId, l.uploadedBy]).filter(Boolean).map(String)
    ),
  ];
  const lecIds = pageItems.map((l) => l._id);

  const [batches, subjects, teachers, progresses] = await Promise.all([
    batchIds.length ? Batch.find({ _id: { $in: batchIds } }).select('name status').lean() : [],
    subjectIds.length ? Subject.find({ _id: { $in: subjectIds } }).select('name status units').lean() : [],
    teacherIds.length ? User.find({ _id: { $in: teacherIds } }).select('name').lean() : [],
    actor.role === 'student' && lecIds.length
      ? WatchProgress.find({ studentId: actor._id, lectureId: { $in: lecIds } }).lean()
      : [],
  ]);

  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));
  const progMap = new Map(progresses.map((p) => [String(p.lectureId), p]));

  const items = pageItems.map((lec) => {
    const subj = subjectMap.get(String(lec.subjectId));
    const topicNameMap = new Map();
    for (const u of subj?.units || []) {
      for (const t of u.topics || []) topicNameMap.set(String(t._id), t.name);
    }
    const tids =
      lec.kind === 'video'
        ? (lec.topicIds || []).map(String)
        : (lec.topics || []).map((t) => String(t.topicId));
    const prog = progMap.get(String(lec._id));
    const currentParts = lec.recordingParts || [];
    const completedPartCount = currentParts.filter((p) => {
      const mp = (prog?.parts || []).find((x) => x.youtubeId === p.youtubeId);
      return Boolean(mp?.completed);
    }).length;

    return {
      id: String(lec._id),
      kind: lec.kind || 'class',
      title: lec.title || `${subj?.name || 'Class'} — ${lec.date}`,
      date: lec.date,
      batchId: String(lec.batchId),
      batchName: batchMap.get(String(lec.batchId))?.name || '',
      sharedBatchIds: (lec.sharedBatchIds || []).map(String),
      sharedBatchNames: (lec.sharedBatchIds || []).map((id) => batchMap.get(String(id))?.name || '').filter(Boolean),
      subjectId: String(lec.subjectId),
      subjectName: subj?.name || '',
      teacherName: teacherMap.get(String(lec.substituteTeacherId || lec.teacherId))?.name || '',
      partsCount: currentParts.length,
      completedPartsCount: completedPartCount,
      topics: tids.map((tid) => ({ topicId: tid, name: topicNameMap.get(tid) || 'Topic' })),
      canManage:
        actor.role === 'admin' ||
        (actor.role === 'teacher' &&
          (lec.kind === 'video'
            ? String(lec.uploadedBy || lec.teacherId) === String(actor._id)
            : String(actor._id) === getActualTeacherId(lec))),
      watchedCompleted: currentParts.length > 0 && completedPartCount === currentParts.length,
    };
  });

  return { items, meta: buildPaginationMeta({ page, limit, total }) };
}

async function notifyStudentsForUploadedVideo(video, targetBatchIds) {
  if (!targetBatchIds.length) return;
  const enrollments = await Enrollment.find({
    batchId: { $in: targetBatchIds },
    status: 'active',
  })
    .select('studentId subjectIds')
    .lean();
  const eligibleIds = [
    ...new Set(
      enrollments
        .filter((e) => enrollmentTakesSubject(e, video.subjectId))
        .map((e) => String(e.studentId))
    ),
  ];
  if (!eligibleIds.length) return;
  const [subj, activeStudents] = await Promise.all([
    Subject.findById(video.subjectId).select('name').lean(),
    User.find({ _id: { $in: eligibleIds }, role: 'student', status: 'active' }).select('_id').lean(),
  ]);
  for (const s of activeStudents) {
    await notifyUserWithPrefs({
      userId: s._id,
      type: 'recording_available',
      title: `New video: ${video.title || subj?.name || 'Recorded Lesson'}`,
      body: `A new recorded video for ${subj?.name || 'your subject'} is ready to watch.`,
      link: `/recordings/${video._id}`,
      dedupeKey: `video_avail:${video._id}:${s._id}`,
    });
  }
}

/**
 * Adds a standalone uploaded video (kind: 'video') shared across one or more batches.
 * Never affects timetable, attendance, syllabus progress, or forecast.
 */
export async function createUploadedVideo({ actor, data }) {
  const batchIds = [...new Set((data.batchIds || []).map(String))];
  if (!batchIds.length) {
    throw new AppError('Select at least one batch.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  const batches = await Batch.find({ _id: { $in: batchIds }, status: 'active' })
    .select('_id name teaching')
    .lean();
  if (batches.length !== batchIds.length) {
    throw new AppError('One or more batches were not found or are archived.', {
      statusCode: 400,
      code: 'BATCH_INVALID',
    });
  }
  if (actor.role === 'teacher') {
    for (const b of batches) {
      const ok = (b.teaching || []).some(
        (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(data.subjectId)
      );
      if (!ok) {
        throw new AppError(`You can only add videos to batches/subjects you teach (${b.name}).`, {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
    }
  }

  const normalizedParts = [];
  for (let i = 0; i < (data.parts || []).length; i += 1) {
    const yt = parseYouTubeId(data.parts[i].url);
    if (!yt) {
      throw new AppError(`Video link #${i + 1} is not a valid YouTube URL.`, {
        statusCode: 400,
        code: 'INVALID_YOUTUBE_URL',
      });
    }
    normalizedParts.push({
      title: String(data.parts[i].title || `Part ${i + 1}`).trim().slice(0, 120) || `Part ${i + 1}`,
      youtubeId: yt,
      order: i,
      addedBy: actor._id,
      addedAt: getNow(),
    });
  }
  if (!normalizedParts.length) {
    throw new AppError('Add at least one YouTube video link.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  const date = data.date || getTodayIST();
  const primaryBatchId = batchIds[0];
  const sharedBatchIds = batchIds.slice(1);
  const created = await Lecture.create({
    kind: 'video',
    mode: 'youtube',
    batchId: primaryBatchId,
    sharedBatchIds,
    subjectId: data.subjectId,
    teacherId: actor._id,
    uploadedBy: actor._id,
    title: String(data.title || '').trim(),
    topicIds: data.topicIds || [],
    date,
    startMin: 0,
    endMin: 1,
    startAt: istMinutesToUTC(date, 0),
    endAt: istMinutesToUTC(date, 1),
    status: 'completed',
    coverageLogged: false,
    attendanceMarked: false,
    isExtra: false,
    recordingParts: normalizedParts,
    recordingNotifiedAt: getNow(),
  });

  await notifyStudentsForUploadedVideo(created, batchIds);
  await recordActivity({
    actorId: actor._id,
    action: 'video.create',
    entity: 'lectures',
    entityId: created._id,
    after: { title: created.title, batchIds, partsCount: normalizedParts.length },
  });

  return getRecordingLinks({ lectureId: created._id, actor });
}

export async function updateUploadedVideo({ videoId, actor, data }) {
  const video = await Lecture.findById(videoId).lean();
  if (!video || video.hidden || video.kind !== 'video') {
    throw new AppError('Uploaded video not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const isAdmin = actor.role === 'admin';
  const isUploader = String(video.uploadedBy || video.teacherId) === String(actor._id);
  if (!isAdmin && !isUploader) {
    throw new AppError('Only the teacher who uploaded this video or an admin can edit it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const setFields = {};
  if (data.title !== undefined) setFields.title = String(data.title).trim();
  if (data.topicIds !== undefined) setFields.topicIds = data.topicIds;

  let newlyAddedBatchIds = [];
  if (data.batchIds) {
    const nextIds = [...new Set(data.batchIds.map(String))];
    if (!nextIds.length) {
      throw new AppError('Select at least one batch.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    const prevIds = new Set(getAllBatchIdsForLecture(video));
    newlyAddedBatchIds = nextIds.filter((id) => !prevIds.has(id));
    if (actor.role === 'teacher' && newlyAddedBatchIds.length > 0) {
      const checkBatches = await Batch.find({ _id: { $in: newlyAddedBatchIds }, status: 'active' }).select('name teaching').lean();
      if (checkBatches.length !== newlyAddedBatchIds.length) {
        throw new AppError('One or more batches are invalid or archived.', { statusCode: 400, code: 'BATCH_INVALID' });
      }
      for (const b of checkBatches) {
        const ok = (b.teaching || []).some(
          (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(video.subjectId)
        );
        if (!ok) {
          throw new AppError(`You can only share videos with batches/subjects you teach (${b.name}).`, {
            statusCode: 403,
            code: 'FORBIDDEN',
          });
        }
      }
    }
    setFields.batchId = nextIds[0];
    setFields.sharedBatchIds = nextIds.slice(1);
  }

  const updated = await Lecture.findByIdAndUpdate(
    video._id,
    { $set: setFields },
    { returnDocument: 'after' }
  ).lean();

  if (data.parts) {
    await saveRecordingLinks({ lectureId: video._id, parts: data.parts, actor });
  }
  if (newlyAddedBatchIds.length > 0) {
    await notifyStudentsForUploadedVideo(updated, newlyAddedBatchIds);
  }

  await recordActivity({
    actorId: actor._id,
    action: 'video.update',
    entity: 'lectures',
    entityId: video._id,
    after: { ...setFields, newlySharedBatches: newlyAddedBatchIds },
  });

  return getRecordingLinks({ lectureId: video._id, actor });
}

/**
 * Soft-deletes (hides) an uploaded video so watch history is preserved.
 */
export async function deleteUploadedVideo({ videoId, actor }) {
  const video = await Lecture.findById(videoId).lean();
  if (!video || video.hidden || video.kind !== 'video') {
    throw new AppError('Uploaded video not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const isAdmin = actor.role === 'admin';
  const isUploader = String(video.uploadedBy || video.teacherId) === String(actor._id);
  if (!isAdmin && !isUploader) {
    throw new AppError('Only the teacher who uploaded this video or an admin can delete it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  await Lecture.updateOne(
    { _id: video._id },
    { $set: { hidden: true, hiddenAt: getNow(), hiddenBy: actor._id } }
  );

  await recordActivity({
    actorId: actor._id,
    action: 'video.hide',
    entity: 'lectures',
    entityId: video._id,
    after: { hidden: true },
  });

  return { id: String(video._id), hidden: true };
}

export async function reportBrokenRecording({ lectureId, youtubeId, note, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.hidden) {
    throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const teacherId = getActualTeacherId(lecture);
  const dayKey = getTodayIST();
  const safeYt = parseYouTubeId(youtubeId) || 'any';
  const subj = await Subject.findById(lecture.subjectId).select('name').lean();

  await notifyUserWithPrefs({
    userId: teacherId,
    type: 'recording_broken_report',
    title: `Video issue reported: ${subj?.name || 'Class'}`,
    body: `${actor.name} reported that a recording (${lecture.date}) is unavailable or cannot be embedded.${note ? ` Note: ${note}` : ''}`,
    link: `/teacher/recordings`,
    dedupeKey: `rec_broken:${lecture._id}:${safeYt}:${actor._id}:${dayKey}`,
  });

  return { reported: true };
}

export async function getWatchProgress({ lectureId, actor }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access watch progress.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const lecture = await Lecture.findById(lectureId).select('batchId sharedBatchIds subjectId date kind status teacherId substituteTeacherId uploadedBy recordingParts hidden').lean();
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const doc = await WatchProgress.findOne({ studentId: actor._id, lectureId: lecture._id }).lean();
  const parts = (lecture.recordingParts || []).map((p) => {
    const saved = (doc?.parts || []).find((x) => x.youtubeId === p.youtubeId);
    const dur = saved?.durationSec || 0;
    const watchedSec = saved?.watchedSec || 0;
    return {
      partId: p._id ? String(p._id) : '',
      youtubeId: p.youtubeId,
      positionSec: saved?.positionSec || 0,
      durationSec: dur,
      watchedSec,
      watchedPercent: dur > 0 ? Math.min(100, Math.round((watchedSec / dur) * 100)) : 0,
      completed: Boolean(saved?.completed),
    };
  });
  return {
    lectureId: String(lecture._id),
    completed: parts.length > 0 && parts.every((p) => p.completed),
    parts,
  };
}

/**
 * Validates & merges per-part watched progress across devices.
 * - Ranges clamped to [0, effectiveDuration].
 * - Duration can NEVER shrink across saves (prevents inflating completion percentage!).
 * - Rate limited per user (12/min).
 * - Anti-skip: completion uses merged unique seconds >= 80% of durationSec.
 */
export async function saveWatchProgress({ lectureId, actor, data }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students record watch progress.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  enforceProgressRateLimit(actor._id);

  const lecture = await Lecture.findById(lectureId).lean();
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const yt = parseYouTubeId(data.youtubeId);
  const matchingPart = (lecture.recordingParts || []).find((p) => p.youtubeId === yt);
  if (!yt || !matchingPart) {
    throw new AppError('This video part is not part of the class recording.', {
      statusCode: 400,
      code: 'VIDEO_PART_NOT_FOUND',
    });
  }

  const incomingDuration = Number(data.durationSec || 0);
  if (!Number.isFinite(incomingDuration) || incomingDuration < 0 || incomingDuration > 43200) {
    throw new AppError('Invalid video duration.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }

  const existing = await WatchProgress.findOne({ studentId: actor._id, lectureId: lecture._id }).lean();
  const prevParts = Array.isArray(existing?.parts) ? existing.parts.map((p) => ({ ...p })) : [];
  const idx = prevParts.findIndex((p) => p.youtubeId === yt);
  const prevEntry = idx >= 0 ? prevParts[idx] : null;

  // CRITICAL: duration CANNOT shrink between saves to inflate watched %!
  const effectiveDuration = Math.max(prevEntry?.durationSec || 0, incomingDuration);
  const { ranges, watchedSec } = mergeWatchedRanges(
    prevEntry?.watchedRanges || [],
    data.watchedRanges || [],
    effectiveDuration
  );
  const positionSec = Math.max(
    0,
    Math.min(effectiveDuration || 43200, Math.floor(Number(data.positionSec || 0)))
  );
  const partCompleted = effectiveDuration > 0 && watchedSec >= effectiveDuration * CAUGHT_UP_RATIO;

  const updatedPart = {
    partId: matchingPart._id ? String(matchingPart._id) : '',
    youtubeId: yt,
    positionSec,
    durationSec: effectiveDuration,
    watchedRanges: ranges,
    watchedSec,
    completed: partCompleted,
    updatedAt: getNow(),
  };

  if (idx >= 0) prevParts[idx] = updatedPart;
  else prevParts.push(updatedPart);

  const allCompleted =
    (lecture.recordingParts || []).length > 0 &&
    (lecture.recordingParts || []).every((p) =>
      Boolean(prevParts.find((x) => x.youtubeId === p.youtubeId)?.completed)
    );

  await WatchProgress.findOneAndUpdate(
    { studentId: actor._id, lectureId: lecture._id },
    {
      $set: {
        positionSec,
        completed: allCompleted,
        parts: prevParts,
      },
    },
    { upsert: true }
  );

  return {
    lectureId: String(lecture._id),
    youtubeId: yt,
    positionSec,
    durationSec: effectiveDuration,
    watchedSec,
    watchedPercent: effectiveDuration > 0 ? Math.min(100, Math.round((watchedSec / effectiveDuration) * 100)) : 0,
    partCompleted,
    completed: allCompleted,
  };
}

/**
 * Returns Set of lectureId strings where the student watched >= 80% of ALL current recording parts.
 * Used dynamically in Missed Topics ("Caught up through recording"); attendance stays `absent`!
 */
export async function computeCaughtUpLectureIds(studentId, lectures = []) {
  const withRecs = lectures.filter((l) => (l.recordingParts || []).length > 0);
  if (!withRecs.length) return new Set();
  const progs = await WatchProgress.find({
    studentId,
    lectureId: { $in: withRecs.map((l) => l._id) },
  }).lean();
  const progMap = new Map(progs.map((p) => [String(p.lectureId), p]));
  const caughtUp = new Set();

  for (const lec of withRecs) {
    const prog = progMap.get(String(lec._id));
    if (!prog) continue;
    const allDone = lec.recordingParts.every((p) => {
      const mp = (prog.parts || []).find((x) => x.youtubeId === p.youtubeId);
      return Boolean(mp && mp.durationSec > 0 && mp.watchedSec >= mp.durationSec * CAUGHT_UP_RATIO);
    });
    if (allDone) caughtUp.add(String(lec._id));
  }
  return caughtUp;
}

/**
 * Reminds the teacher ONCE if a completed live class still has no recording links 24h after ending.
 */
export async function runRecordingReminderSweep(now = getNow()) {
  const cutoff = new Date(now.getTime() - HOURS_24_MS);
  const due = await Lecture.find({
    kind: { $ne: 'video' },
    status: 'completed',
    liveStartedAt: { $ne: null },
    liveEndedAt: { $ne: null, $lte: cutoff },
    recordingReminderSentAt: null,
    $or: [{ recordingParts: { $size: 0 } }, { recordingParts: { $exists: false } }],
  })
    .select('_id batchId subjectId teacherId substituteTeacherId date')
    .lean();

  let sent = 0;
  for (const lec of due) {
    const teacherId = getActualTeacherId(lec);
    const subj = await Subject.findById(lec.subjectId).select('name').lean();
    const updated = await Lecture.findOneAndUpdate(
      { _id: lec._id, recordingReminderSentAt: null },
      { $set: { recordingReminderSentAt: now } },
      { returnDocument: 'after' }
    ).lean();
    if (!updated) continue;

    await notifyUserWithPrefs({
      userId: teacherId,
      type: 'recording_upload_reminder',
      title: 'Add recording link',
      body: `Please add the Unlisted YouTube recording link for ${subj?.name || 'your class'} on ${lec.date}.`,
      link: `/teacher/classes`,
      dedupeKey: `rec_remind:${lec._id}:${teacherId}`,
    });
    sent += 1;
  }
  return { checked: due.length, sent };
}

// ---------------------------------------------------------------------------
// Section 9.1 (FE6): Video Timestamps / Markers keyed by youtubeId
// ---------------------------------------------------------------------------

export const MAX_MARKERS_PER_VIDEO = 30;

function canManageLectureMarkers(lecture, actor) {
  if (!lecture || lecture.hidden) return false;
  if (actor.role === 'admin') return true;
  if (actor.role !== 'teacher') return false;
  if (lecture.kind === 'video') {
    return String(lecture.uploadedBy || lecture.teacherId) === String(actor._id);
  }
  return String(actor._id) === getActualTeacherId(lecture);
}

/**
 * Returns timestamp markers ONLY for active `recordingParts[].youtubeId` (markers
 * for replaced/removed videos are automatically hidden), sorted by `timeSec` asc.
 * Same viewers as the recording (parents get 403).
 */
export async function getVideoMarkers({ lectureId, actor, youtubeId }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access video timestamps.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const lecture = await Lecture.findById(lectureId)
    .select('batchId sharedBatchIds subjectId date kind status teacherId substituteTeacherId uploadedBy recordingParts videoMarkers hidden')
    .lean();
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('You are not authorized to access this recording.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const activeYtSet = new Set((lecture.recordingParts || []).map((p) => p.youtubeId));
  const filterYt = youtubeId ? parseYouTubeId(youtubeId) || youtubeId : null;

  const markers = (lecture.videoMarkers || [])
    .filter((m) => activeYtSet.has(m.youtubeId) && (!filterYt || m.youtubeId === filterYt))
    .sort((a, b) => {
      if (a.youtubeId !== b.youtubeId) return a.youtubeId.localeCompare(b.youtubeId);
      return a.timeSec - b.timeSec;
    })
    .map((m) => ({
      id: String(m._id),
      youtubeId: m.youtubeId,
      timeSec: m.timeSec,
      label: m.label,
      createdAt: m.createdAt || null,
    }));

  return {
    lectureId: String(lecture._id),
    canManage: canManageLectureMarkers(lecture, actor),
    markers,
  };
}

/**
 * Atomically adds a timestamp marker keyed by `youtubeId`:
 * - Enforces active part ownership (`recordingParts.youtubeId`), NO duplicate `(youtubeId, timeSec)`,
 *   AND strictly `< 30` markers per `youtubeId` inside a SINGLE conditional `findOneAndUpdate`!
 */
export async function addVideoMarker({ lectureId, actor, data }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.hidden) {
    throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!canManageLectureMarkers(lecture, actor)) {
    throw new AppError(
      lecture.kind === 'video'
        ? 'Only the teacher who uploaded this video or an admin can add timestamps.'
        : 'Only the assigned teacher or an admin can add timestamps.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }

  const youtubeId = parseYouTubeId(data.youtubeId) || String(data.youtubeId || '').trim();
  const timeSec = Math.floor(Number(data.timeSec));
  const label = String(data.label || '').trim();

  if (!(lecture.recordingParts || []).some((p) => p.youtubeId === youtubeId)) {
    throw new AppError('This video part is not part of the recording.', {
      statusCode: 400,
      code: 'VIDEO_PART_NOT_FOUND',
    });
  }

  const markerDoc = {
    _id: new mongoose.Types.ObjectId(),
    youtubeId,
    timeSec,
    label,
    createdBy: actor._id,
    createdAt: getNow(),
  };

  // Single atomic conditional update: checks active part, no duplicate timeSec, and count < 30!
  const updated = await Lecture.findOneAndUpdate(
    {
      _id: lecture._id,
      hidden: { $ne: true },
      'recordingParts.youtubeId': youtubeId,
      videoMarkers: { $not: { $elemMatch: { youtubeId, timeSec } } },
      $expr: {
        $lt: [
          {
            $size: {
              $filter: {
                input: { $ifNull: ['$videoMarkers', []] },
                as: 'm',
                cond: { $eq: ['$$m.youtubeId', youtubeId] },
              },
            },
          },
          MAX_MARKERS_PER_VIDEO,
        ],
      },
    },
    { $push: { videoMarkers: markerDoc } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    // Re-read once to report the exact conflict reason accurately.
    const latest = await Lecture.findById(lecture._id).select('recordingParts videoMarkers').lean();
    if (!latest || !(latest.recordingParts || []).some((p) => p.youtubeId === youtubeId)) {
      throw new AppError('This video part is no longer part of the recording.', {
        statusCode: 400,
        code: 'VIDEO_PART_NOT_FOUND',
      });
    }
    const markersForYt = (latest.videoMarkers || []).filter((m) => m.youtubeId === youtubeId);
    if (markersForYt.some((m) => m.timeSec === timeSec)) {
      throw new AppError('A timestamp already exists at this exact time.', {
        statusCode: 409,
        code: 'DUPLICATE_MARKER',
      });
    }
    throw new AppError(`Maximum ${MAX_MARKERS_PER_VIDEO} timestamps allowed per video part.`, {
      statusCode: 409,
      code: 'MARKER_LIMIT_REACHED',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.marker_add',
    entity: 'lectures',
    entityId: lecture._id,
    after: { youtubeId, timeSec, label },
  });

  return {
    id: String(markerDoc._id),
    youtubeId: markerDoc.youtubeId,
    timeSec: markerDoc.timeSec,
    label: markerDoc.label,
    createdAt: markerDoc.createdAt,
  };
}

export async function deleteVideoMarker({ lectureId, markerId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture || lecture.hidden) {
    throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!canManageLectureMarkers(lecture, actor)) {
    throw new AppError('Only the assigned teacher (or uploader) or an admin can remove timestamps.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const res = await Lecture.updateOne(
    { _id: lecture._id },
    { $pull: { videoMarkers: { _id: new mongoose.Types.ObjectId(markerId) } } }
  );
  if (!res.modifiedCount) {
    throw new AppError('Timestamp not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.marker_remove',
    entity: 'lectures',
    entityId: lecture._id,
    after: { markerId: String(markerId) },
  });

  return { deleted: true, id: String(markerId) };
}
