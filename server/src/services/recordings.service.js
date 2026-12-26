import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { buildYouTubeEmbedUrl, parseYouTubeId } from '../utils/youtube.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import { getActualTeacherId, getEligibleStudentIdsForLecture } from './liveClass.service.js';

const HOURS_24_MS = 24 * 60 * 60 * 1000;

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

/**
 * Checks whether a user can watch a lecture's recording links.
 * - Admin: always
 * - Actual teacher (or substitute) of the lecture: always
 * - Student: enrolled in batch & taking subject (active OR historical enrollment for that class date OR saved attendance row)
 * - Everyone else (other teachers, unrelated students, parents): 403
 */
export async function canViewRecording(lecture, user) {
  if (!lecture) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    return String(user._id) === getActualTeacherId(lecture) || String(user._id) === String(lecture.teacherId);
  }
  if (user.role === 'student') {
    const enr = await Enrollment.findOne({
      studentId: user._id,
      batchId: lecture.batchId,
      $or: [
        { status: 'active' },
        { from: { $lte: lecture.date }, $or: [{ to: null }, { to: '' }, { to: { $gt: lecture.date } }] },
      ],
    })
      .select('subjectIds')
      .lean();
    if (enr) {
      const sids = enr.subjectIds || [];
      if (sids.length === 0 || sids.some((id) => String(id) === String(lecture.subjectId))) {
        return true;
      }
    }
    const hadAtt = await Attendance.exists({ lectureId: lecture._id, studentId: user._id, confirmed: true });
    return Boolean(hadAtt);
  }
  return false;
}

export async function getRecordingLinks({ lectureId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const allowed = await canViewRecording(lecture, actor);
  if (!allowed) {
    throw new AppError('You are not authorized to access this recording.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const parts = serializeParts(lecture.recordingParts || []);
  return {
    lectureId: String(lecture._id),
    available: parts.length > 0,
    message: parts.length > 0 ? '' : 'Recording not available yet',
    parts,
  };
}

/**
 * Replaces ordered YouTube recording parts (completely separate from live youtubeId backup).
 * Notifies eligible students ONCE when the first recording link is saved.
 */
export async function saveRecordingLinks({ lectureId, parts, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const isAdmin = actor.role === 'admin';
  const isTeacher = actor.role === 'teacher' && String(actor._id) === getActualTeacherId(lecture);
  if (!isAdmin && !isTeacher) {
    throw new AppError('Only the assigned teacher (or substitute) or an admin can manage recording links.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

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
    normalized.push({
      title: String(item.title || `Part ${i + 1}`).trim().slice(0, 120) || `Part ${i + 1}`,
      youtubeId,
      order: i,
      addedBy: actor._id,
      addedAt: getNow(),
    });
  }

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
        link: `/student/attendance`,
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
    after: { count: normalized.length, youtubeIds: normalized.map((p) => p.youtubeId) },
  });

  return {
    lectureId: String(updated._id),
    available: normalized.length > 0,
    message: normalized.length > 0 ? '' : 'Recording not available yet',
    parts: serializeParts(updated.recordingParts),
    notifiedStudents: shouldNotifyStudents,
  };
}

/**
 * Reminds the teacher ONCE if a completed live class still has no recording links 24h after ending.
 */
export async function runRecordingReminderSweep(now = getNow()) {
  const cutoff = new Date(now.getTime() - HOURS_24_MS);
  const due = await Lecture.find({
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
