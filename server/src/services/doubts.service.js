import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Doubt } from '../models/Doubt.js';
import { Enrollment } from '../models/Enrollment.js';
import { SharedDoubt } from '../models/SharedDoubt.js';
import { Subject } from '../models/Subject.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { getISTDayBoundsUTC } from '../utils/date.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { scoreDoubtMatch, tokenizeForDoubtMatch } from '../utils/textMatch.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  deleteStudyFile,
  deleteStudyFilesAfterSave,
  getExpiringStudyDownloadUrl,
  verifyUploadedStudyFile,
} from './studyFiles.service.js';
import {
  getQuestionIdsInAnyOpenTestWithChain,
  getQuestionIdsInOpenTestsForStudent,
} from './tests.service.js';

export const DOUBT_MAX_IMAGES = 3;
const HOURS_48_MS = 48 * 60 * 60 * 1000;
const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function assertDoubtAccess(doubt, actor) {
  if (!doubt) throw new AppError('Doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access doubts.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (actor.role === 'admin') return;
  if (actor.role === 'student' && String(doubt.studentId) === String(actor._id)) return;
  if (actor.role === 'teacher' && doubt.assignedTo && String(doubt.assignedTo) === String(actor._id)) {
    return;
  }
  throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
}

/**
 * Correction #1:
 * Auto-resolve ONLY `status: 'answered'` doubts after 7 quiet days.
 * NEVER auto-resolve `pending` or `assigned` doubts!
 */
export async function runAutoResolveDoubtsSweep(now = getNow()) {
  const cutoff = new Date(now.getTime() - DAYS_7_MS);
  const due = await Doubt.find({
    status: 'answered',
    lastAnsweredAt: { $ne: null, $lte: cutoff },
  })
    .limit(200)
    .lean();

  let resolvedCount = 0;
  for (const d of due) {
    const updated = await Doubt.findOneAndUpdate(
      { _id: d._id, status: 'answered', lastAnsweredAt: { $ne: null, $lte: cutoff } },
      { $set: { status: 'resolved', resolvedAt: now, autoResolved: true } },
      { returnDocument: 'after' }
    ).lean();
    if (!updated) continue;
    resolvedCount += 1;
    await notifyUserWithPrefs({
      userId: d.studentId,
      type: 'doubt_auto_resolved',
      title: `Doubt auto-resolved: ${d.title}`,
      body: 'No follow-up for 7 days. Reply anytime if you need to reopen it.',
      link: `/doubts/${d._id}`,
      dedupeKey: `doubt_autoresolve:${d._id}:${new Date(d.lastAnsweredAt).getTime()}`,
    });
  }
  return { checkedCount: due.length, resolvedCount };
}

/**
 * Correction #2:
 * When `batch.teaching` changes teacher for `(batchId, subjectId)`, move ALL non-resolved
 * doubts (`pending`, `assigned`, AND `answered`) to the new teacher so follow-ups never go to the old one!
 */
export async function reassignDoubtsOnTeacherChange({ batchId, subjectId, newTeacherId }) {
  const now = getNow();
  const nextStatus = newTeacherId ? 'assigned' : 'pending';
  const filter = {
    batchId,
    subjectId,
    status: { $in: ['pending', 'assigned', 'answered'] },
  };
  const openOnes = await Doubt.find(filter).select('_id status assignedTo title').lean();
  if (!openOnes.length) return { reassignedCount: 0 };

  for (const d of openOnes) {
    if (String(d.assignedTo || '') === String(newTeacherId || '')) continue;
    const setFields = {
      assignedTo: newTeacherId || null,
      ...(d.status === 'answered' ? {} : { status: nextStatus, assignedAt: now }),
    };
    await Doubt.updateOne({ _id: d._id }, { $set: setFields });
    if (newTeacherId) {
      await notifyUserWithPrefs({
        userId: newTeacherId,
        type: 'doubt_assigned',
        title: `Doubt reassigned: ${d.title}`,
        body: 'You are now assigned to this student doubt.',
        link: `/doubts/${d._id}`,
        dedupeKey: `doubt_reassign:${d._id}:${newTeacherId}:${now.getTime()}`,
      });
    }
  }
  return { reassignedCount: openOnes.length };
}

async function verifyDoubtImages(rawImages = [], userId, existingImages = []) {
  if (!Array.isArray(rawImages)) {
    throw new AppError('Images must be a list.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  if (rawImages.length > DOUBT_MAX_IMAGES) {
    throw new AppError(`Maximum ${DOUBT_MAX_IMAGES} images allowed per doubt.`, {
      statusCode: 400,
      code: 'TOO_MANY_IMAGES',
    });
  }
  const existingMap = new Map(existingImages.map((f) => [f.publicId, f]));
  const seen = new Set();
  const verified = [];
  for (const img of rawImages) {
    const pid = String(img?.publicId || '').trim();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    if (existingMap.has(pid)) {
      verified.push(existingMap.get(pid));
    } else {
      const checked = await verifyUploadedStudyFile({
        publicId: pid,
        userId,
        scope: 'doubt',
        originalName: img?.name || 'doubt-image.png',
      });
      verified.push(checked);
    }
  }
  return verified;
}

function enrichDoubtSummary(d, { userMap, subjectMap, batchMap, onLeaveSet, now }) {
  const subj = subjectMap.get(String(d.subjectId));
  const student = userMap.get(String(d.studentId));
  const teacher = d.assignedTo ? userMap.get(String(d.assignedTo)) : null;
  const ageAnchor = d.assignedAt || d.createdAt;
  const unanswered48h =
    (d.status === 'pending' || d.status === 'assigned') &&
    now.getTime() - new Date(ageAnchor).getTime() >= HOURS_48_MS;
  const teacherOnLeave = Boolean(d.assignedTo && onLeaveSet.has(String(d.assignedTo)));

  return {
    id: String(d._id),
    studentId: String(d.studentId),
    studentName: student?.name || 'Student',
    batchId: String(d.batchId),
    batchName: batchMap.get(String(d.batchId)) || '',
    subjectId: String(d.subjectId),
    subjectName: subj?.name || 'Subject',
    topicId: d.topicId ? String(d.topicId) : null,
    topicName: d.topicId ? subj?.topics.get(String(d.topicId)) || '' : '',
    title: d.title,
    text: d.text || '',
    imageCount: (d.images || []).length,
    assignedTo: d.assignedTo ? String(d.assignedTo) : null,
    assignedTeacherName: teacher?.name || 'Unassigned',
    status: d.status,
    sourceRef: d.sourceRef
      ? { kind: d.sourceRef.kind, refId: String(d.sourceRef.refId), label: d.sourceRef.label || '' }
      : null,
    replyCount: (d.replies || []).length,
    unanswered48h,
    teacherOnLeave,
    autoResolved: Boolean(d.autoResolved),
    assignedAt: d.assignedAt,
    lastAnsweredAt: d.lastAnsweredAt,
    resolvedAt: d.resolvedAt,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

export async function listDoubts({ actor, query = {} }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access doubts.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  // Lazy 7-day auto-resolve for answered doubts only!
  await runAutoResolveDoubtsSweep(now).catch(() => {});

  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};
  if (actor.role === 'student') filter.studentId = actor._id;
  else if (actor.role === 'teacher') filter.assignedTo = actor._id;

  if (query.status) filter.status = query.status;
  if (query.subjectId) filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (safe) filter.title = { $regex: safe, $options: 'i' };
  }

  // Teacher queue sorted OLDEST FIRST (assignedAt / createdAt asc) so oldest unanswered doubts are handled first!
  const sortOrder = actor.role === 'teacher' ? { assignedAt: 1, createdAt: 1 } : { createdAt: -1 };

  const allDocs = await Doubt.find(filter).sort(sortOrder).lean();
  const todayIST = getTodayIST();
  const teacherIds = [...new Set(allDocs.map((d) => (d.assignedTo ? String(d.assignedTo) : null)).filter(Boolean))];
  const userIds = [...new Set([...allDocs.map((d) => String(d.studentId)), ...teacherIds])];
  const subjIds = [...new Set(allDocs.map((d) => String(d.subjectId)))];
  const batchIds = [...new Set(allDocs.map((d) => String(d.batchId)))];

  const [users, subjects, batches, leaves] = await Promise.all([
    userIds.length ? User.find({ _id: { $in: userIds } }).select('name role').lean() : [],
    subjIds.length ? Subject.find({ _id: { $in: subjIds } }).select('name units').lean() : [],
    batchIds.length ? Batch.find({ _id: { $in: batchIds } }).select('name').lean() : [],
    teacherIds.length
      ? TeacherLeave.find({
          teacherId: { $in: teacherIds },
          status: 'approved',
          fromDate: { $lte: todayIST },
          toDate: { $gte: todayIST },
        })
          .select('teacherId')
          .lean()
      : [],
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b.name]));
  const onLeaveSet = new Set(leaves.map((l) => String(l.teacherId)));
  const subjectMap = new Map();
  for (const s of subjects) {
    const topics = new Map();
    for (const u of s.units || []) {
      for (const tp of u.topics || []) topics.set(String(tp._id), tp.name);
    }
    subjectMap.set(String(s._id), { name: s.name, topics });
  }

  let items = allDocs.map((d) =>
    enrichDoubtSummary(d, { userMap, subjectMap, batchMap, onLeaveSet, now })
  );
  if (query.unansweredOnly === 'true') {
    items = items.filter((d) => d.unanswered48h);
  }
  if (query.onLeaveOnly === 'true') {
    items = items.filter((d) => d.teacherOnLeave);
  }

  const total = items.length;
  return {
    items: items.slice(skip, skip + limit),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function createDoubt({ actor, data }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can ask doubts.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const now = getNow();
  // Correction #7: Block "Ask about this" for ANY question in an open test eligible for this student!
  if (data.sourceRef?.kind === 'test_question') {
    const openBlocked = await getQuestionIdsInOpenTestsForStudent(
      actor._id,
      [data.sourceRef.refId],
      now
    );
    if (openBlocked.has(String(data.sourceRef.refId))) {
      throw new AppError(
        'Cannot ask a doubt about a question that is currently in an open test. Please wait until the test closes.',
        { statusCode: 403, code: 'QUESTION_IN_OPEN_TEST' }
      );
    }
  }

  const enrollment = await Enrollment.findOne({
    studentId: actor._id,
    status: 'active',
  })
    .select('batchId subjectIds')
    .lean();
  if (!enrollment || !enrollmentTakesSubject(enrollment, data.subjectId)) {
    throw new AppError('You are not actively enrolled in this subject.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const batch = await Batch.findById(enrollment.batchId).select('name teaching').lean();
  const teaching = (batch?.teaching || []).find(
    (t) => String(t.subjectId) === String(data.subjectId)
  );
  const teacherDoc = teaching?.teacherId
    ? await User.findOne({ _id: teaching.teacherId, status: 'active' }).select('_id name').lean()
    : null;

  const images = await verifyDoubtImages(data.images || [], actor._id);

  const assignedTo = teacherDoc?._id || null;
  const status = assignedTo ? 'assigned' : 'pending';

  const created = await Doubt.create({
    studentId: actor._id,
    batchId: enrollment.batchId,
    subjectId: data.subjectId,
    topicId: data.topicId || null,
    title: String(data.title || '').trim(),
    text: String(data.text || '').trim(),
    images,
    assignedTo,
    status,
    sourceRef: data.sourceRef || null,
    assignedAt: now,
  });

  if (assignedTo) {
    await notifyUserWithPrefs({
      userId: assignedTo,
      type: 'doubt_assigned',
      title: `New doubt: ${created.title}`,
      body: `${actor.name} asked a question.`,
      link: `/doubts/${created._id}`,
      dedupeKey: `doubt_new:${created._id}:${assignedTo}`,
    });
  }

  return getDoubtById({ actor, doubtId: created._id });
}

export async function getDoubtById({ actor, doubtId }) {
  const now = getNow();
  await runAutoResolveDoubtsSweep(now).catch(() => {});

  const d = await Doubt.findById(doubtId).lean();
  assertDoubtAccess(d, actor);

  const userIds = [
    ...new Set([
      String(d.studentId),
      ...(d.assignedTo ? [String(d.assignedTo)] : []),
      ...(d.replies || []).map((r) => String(r.userId)),
    ]),
  ];
  const [users, subj, batch, leave, sharedDoc, teachesNow] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select('name role').lean(),
    Subject.findById(d.subjectId).select('name units').lean(),
    Batch.findById(d.batchId).select('name').lean(),
    d.assignedTo
      ? TeacherLeave.exists({
          teacherId: d.assignedTo,
          status: 'approved',
          fromDate: { $lte: getTodayIST() },
          toDate: { $gte: getTodayIST() },
        })
      : Promise.resolve(false),
    actor.role === 'teacher' || actor.role === 'admin'
      ? SharedDoubt.findOne({ sourceDoubtId: d._id })
          .select('_id title questionText answerText sharedAt')
          .lean()
      : Promise.resolve(null),
    actor.role === 'teacher'
      ? Batch.exists({
          _id: d.batchId,
          status: 'active',
          teaching: { $elemMatch: { teacherId: actor._id, subjectId: d.subjectId } },
        })
      : Promise.resolve(false),
  ]);
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const topicMap = new Map();
  for (const u of subj?.units || []) {
    for (const tp of u.topics || []) topicMap.set(String(tp._id), tp.name);
  }
  const ageAnchor = d.assignedAt || d.createdAt;
  const unanswered48h =
    (d.status === 'pending' || d.status === 'assigned') &&
    now.getTime() - new Date(ageAnchor).getTime() >= HOURS_48_MS;

  return {
    id: String(d._id),
    studentId: String(d.studentId),
    studentName: userMap.get(String(d.studentId))?.name || 'Student',
    batchId: String(d.batchId),
    batchName: batch?.name || '',
    subjectId: String(d.subjectId),
    subjectName: subj?.name || 'Subject',
    topicId: d.topicId ? String(d.topicId) : null,
    topicName: d.topicId ? topicMap.get(String(d.topicId)) || '' : '',
    title: d.title,
    text: d.text || '',
    images: (d.images || []).map((img, index) => ({
      index,
      publicId: img.publicId,
      name: img.name,
      type: img.type,
      size: img.size,
    })),
    assignedTo: d.assignedTo ? String(d.assignedTo) : null,
    assignedTeacherName: d.assignedTo ? userMap.get(String(d.assignedTo))?.name || 'Teacher' : 'Unassigned',
    status: d.status,
    sourceRef: d.sourceRef
      ? { kind: d.sourceRef.kind, refId: String(d.sourceRef.refId), label: d.sourceRef.label || '' }
      : null,
    canEdit: actor.role === 'student' && String(d.studentId) === String(actor._id) && (d.replies || []).length === 0,
    canResolve:
      (actor.role === 'admin' || (actor.role === 'student' && String(d.studentId) === String(actor._id))) &&
      d.status !== 'resolved',
    ...(actor.role === 'teacher' || actor.role === 'admin'
      ? {
          isShared: Boolean(sharedDoc),
          sharedCopy: sharedDoc
            ? {
                id: String(sharedDoc._id),
                title: sharedDoc.title,
                questionText: sharedDoc.questionText,
                answerText: sharedDoc.answerText,
                sharedAt: sharedDoc.sharedAt,
              }
            : null,
          canShare:
            (actor.role === 'admin' ||
              (actor.role === 'teacher' &&
                d.assignedTo &&
                String(d.assignedTo) === String(actor._id) &&
                Boolean(teachesNow))) &&
            (d.status === 'answered' || d.status === 'resolved'),
          canUnshare:
            actor.role === 'admin' ||
            (actor.role === 'teacher' && Boolean(teachesNow)),
        }
      : {}),
    unanswered48h,
    teacherOnLeave: Boolean(leave),
    autoResolved: Boolean(d.autoResolved),
    assignedAt: d.assignedAt,
    lastAnsweredAt: d.lastAnsweredAt,
    resolvedAt: d.resolvedAt,
    createdAt: d.createdAt,
    replies: (d.replies || []).map((r) => {
      const ru = userMap.get(String(r.userId));
      return {
        id: String(r._id),
        userId: String(r.userId),
        userName: ru?.name || 'User',
        userRole: ru?.role || '',
        text: r.text || '',
        hasFile: Boolean(r.file?.publicId),
        fileName: r.file?.name || '',
        helpful: Boolean(r.helpful),
        at: r.at,
      };
    }),
  };
}

export async function updateDoubt({ actor, doubtId, data }) {
  const d = await Doubt.findById(doubtId).lean();
  assertDoubtAccess(d, actor);

  // Admin reassign branch
  if (data.assignedTo !== undefined) {
    if (actor.role !== 'admin') {
      throw new AppError('Only administrators can reassign doubts.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const targetTeacher = await User.findOne({ _id: data.assignedTo, role: 'teacher', status: 'active' })
      .select('_id name teacherProfile.subjectIds')
      .lean();
    if (!targetTeacher) {
      throw new AppError('Active teacher not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    const qualified =
      (targetTeacher.teacherProfile?.subjectIds || []).some((id) => String(id) === String(d.subjectId)) ||
      Boolean(await Batch.exists({ status: 'active', teaching: { $elemMatch: { teacherId: targetTeacher._id, subjectId: d.subjectId } } }));
    if (!qualified) {
      throw new AppError('Selected teacher is not qualified for this subject.', {
        statusCode: 400,
        code: 'TEACHER_NOT_QUALIFIED',
      });
    }
    const now = getNow();
    await Doubt.updateOne(
      { _id: d._id },
      {
        $set: {
          assignedTo: targetTeacher._id,
          ...(d.status === 'pending' ? { status: 'assigned' } : {}),
          assignedAt: now,
        },
      }
    );
    await notifyUserWithPrefs({
      userId: targetTeacher._id,
      type: 'doubt_assigned',
      title: `Doubt assigned: ${d.title}`,
      body: 'An administrator assigned this doubt to you.',
      link: `/doubts/${d._id}`,
      dedupeKey: `doubt_admin_assign:${d._id}:${targetTeacher._id}:${now.getTime()}`,
    });
    await recordActivity({
      actorId: actor._id,
      action: 'doubt.reassign',
      entity: 'doubts',
      entityId: d._id,
      before: { assignedTo: d.assignedTo ? String(d.assignedTo) : null },
      after: { assignedTo: String(targetTeacher._id) },
    });
    return getDoubtById({ actor, doubtId: d._id });
  }

  // Student edit branch: STRICTLY before first reply!
  if (actor.role !== 'student' || String(d.studentId) !== String(actor._id)) {
    throw new AppError('Only the student who asked this doubt can edit it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if ((d.replies || []).length > 0) {
    throw new AppError('A doubt cannot be edited after the first reply.', {
      statusCode: 409,
      code: 'DOUBT_HAS_REPLIES',
    });
  }

  const updates = {};
  if (data.title !== undefined) updates.title = String(data.title).trim();
  if (data.text !== undefined) updates.text = String(data.text).trim();
  if (data.topicId !== undefined) updates.topicId = data.topicId || null;

  let removedImages = [];
  if (data.images !== undefined) {
    const verified = await verifyDoubtImages(data.images, actor._id, d.images || []);
    const keepIds = new Set(verified.map((f) => f.publicId));
    removedImages = (d.images || []).filter((f) => !keepIds.has(f.publicId));
    updates.images = verified;
  }

  await Doubt.updateOne({ _id: d._id }, { $set: updates });
  if (removedImages.length) {
    await deleteStudyFilesAfterSave(removedImages);
  }
  return getDoubtById({ actor, doubtId: d._id });
}

export async function addDoubtReply({ actor, doubtId, data }) {
  const d = await Doubt.findById(doubtId).lean();
  assertDoubtAccess(d, actor);

  let verifiedFile = null;
  if (data.file?.publicId) {
    verifiedFile = await verifyUploadedStudyFile({
      publicId: data.file.publicId,
      userId: actor._id,
      scope: 'chat',
      originalName: data.file.name || 'attachment',
    });
  }

  const text = String(data.text || '').trim();
  if (!text && !verifiedFile) {
    throw new AppError('Write a reply or attach a file.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  const now = getNow();
  const replyDoc = {
    _id: new mongoose.Types.ObjectId(),
    userId: actor._id,
    text,
    file: verifiedFile,
    helpful: false,
    at: now,
  };

  let setFields = {};
  if (actor.role === 'teacher' || actor.role === 'admin') {
    setFields = { status: 'answered', lastAnsweredAt: now };
  } else {
    // Student follow-up (including on RESOLVED doubt -> reopens it! Correction #1!)
    const nextStatus = d.assignedTo ? 'assigned' : 'pending';
    setFields = {
      status: nextStatus,
      assignedAt: now,
      resolvedAt: null,
      autoResolved: false,
    };
  }

  try {
    await Doubt.updateOne(
      { _id: d._id },
      { $push: { replies: replyDoc }, $set: setFields }
    );
    // Reopening a doubt via student follow-up automatically unshares any cleaned public copy!
    if (actor.role === 'student') {
      await SharedDoubt.deleteOne({ sourceDoubtId: d._id });
    }
  } catch (err) {
    if (verifiedFile) await deleteStudyFile(verifiedFile);
    throw err;
  }

  // Notifications
  if (actor.role === 'teacher' || actor.role === 'admin') {
    await notifyUserWithPrefs({
      userId: d.studentId,
      type: 'doubt_answered',
      title: `Reply on your doubt: ${d.title}`,
      body: `${actor.name} replied.`,
      link: `/doubts/${d._id}`,
      dedupeKey: `doubt_reply:${d._id}:${replyDoc._id}`,
    });
  } else if (d.assignedTo) {
    await notifyUserWithPrefs({
      userId: d.assignedTo,
      type: 'doubt_followup',
      title: d.status === 'resolved' ? `Doubt reopened: ${d.title}` : `Student follow-up: ${d.title}`,
      body: `${actor.name} added a follow-up.`,
      link: `/doubts/${d._id}`,
      dedupeKey: `doubt_followup:${d._id}:${replyDoc._id}`,
    });
  }

  return getDoubtById({ actor, doubtId: d._id });
}

/**
 * Correction #6: ONLY the doubt's owner (studentId) can mark a reply helpful!
 */
export async function toggleReplyHelpful({ actor, doubtId, replyId, helpful }) {
  const d = await Doubt.findById(doubtId).lean();
  if (!d) throw new AppError('Doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role !== 'student' || String(d.studentId) !== String(actor._id)) {
    throw new AppError('Only the student who asked this doubt can mark a reply helpful.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const reply = (d.replies || []).find((r) => String(r._id) === String(replyId));
  if (!reply) throw new AppError('Reply not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (String(reply.userId) === String(actor._id)) {
    throw new AppError('You cannot mark your own reply helpful.', {
      statusCode: 400,
      code: 'CANNOT_MARK_OWN',
    });
  }

  await Doubt.updateOne(
    { _id: d._id, 'replies._id': reply._id },
    { $set: { 'replies.$.helpful': Boolean(helpful) } }
  );
  return getDoubtById({ actor, doubtId: d._id });
}

/**
 * Correction #6: ONLY the doubt's owner (studentId) OR admin can resolve! Teachers get 403!
 */
export async function resolveDoubt({ actor, doubtId }) {
  const d = await Doubt.findById(doubtId).lean();
  if (!d) throw new AppError('Doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  const isOwner = actor.role === 'student' && String(d.studentId) === String(actor._id);
  if (!isOwner && actor.role !== 'admin') {
    throw new AppError('Only the student who asked this doubt or an administrator can resolve it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const now = getNow();
  await Doubt.updateOne(
    { _id: d._id },
    { $set: { status: 'resolved', resolvedAt: now, autoResolved: false } }
  );
  return getDoubtById({ actor, doubtId: d._id });
}

export async function getDoubtImageUrl({ actor, doubtId, index }) {
  const d = await Doubt.findById(doubtId).select('studentId assignedTo images').lean();
  assertDoubtAccess(d, actor);
  const img = (d.images || [])[index];
  if (!img) throw new AppError('Image not found.', { statusCode: 404, code: 'NOT_FOUND' });
  return getExpiringStudyDownloadUrl(img, { attachment: false });
}

export async function getDoubtReplyFileUrl({ actor, doubtId, replyId }) {
  const d = await Doubt.findById(doubtId).select('studentId assignedTo replies').lean();
  assertDoubtAccess(d, actor);
  const reply = (d.replies || []).find((r) => String(r._id) === String(replyId));
  if (!reply?.file) throw new AppError('File not found.', { statusCode: 404, code: 'NOT_FOUND' });
  return getExpiringStudyDownloadUrl(reply.file, { attachment: true });
}

// ---------------------------------------------------------------------------
// Section 9.1 (FE7): Similar Solved Doubts & Response Time Tracking
// ---------------------------------------------------------------------------

async function teacherCurrentlyTeaches(teacherId, batchId, subjectId) {
  return Boolean(
    await Batch.exists({
      _id: batchId,
      status: 'active',
      teaching: { $elemMatch: { teacherId, subjectId } },
    })
  );
}

async function getTeacherCurrentSubjectIds(teacherId) {
  const batches = await Batch.find({
    status: 'active',
    'teaching.teacherId': teacherId,
  })
    .select('teaching')
    .lean();
  const sids = new Set();
  for (const b of batches) {
    for (const t of b.teaching || []) {
      if (String(t.teacherId) === String(teacherId)) {
        sids.add(String(t.subjectId));
      }
    }
  }
  return sids;
}

/**
 * Filters a list of SharedDoubt docs on EVERY read:
 * 1. Source doubt MUST still have status `answered` or `resolved` (Addition #2).
 * 2. If tied to `sourceQuestionId`, its full `replacesQuestionId` copy chain (both directions)
 *    must NOT appear in any currently open published test (Addition #1).
 */
async function filterVisibleSharedDoubts(docs = [], now = getNow()) {
  if (!docs.length) return [];

  const sourceIds = [...new Set(docs.map((d) => String(d.sourceDoubtId)))];
  const questionIds = [
    ...new Set(docs.map((d) => (d.sourceQuestionId ? String(d.sourceQuestionId) : null)).filter(Boolean)),
  ];

  const [sourceDoubts, blockedQIds] = await Promise.all([
    Doubt.find({
      _id: { $in: sourceIds.map((id) => new mongoose.Types.ObjectId(id)) },
      status: { $in: ['answered', 'resolved'] },
    })
      .select('_id')
      .lean(),
    questionIds.length ? getQuestionIdsInAnyOpenTestWithChain(questionIds, now) : Promise.resolve(new Set()),
  ]);

  const validSourceSet = new Set(sourceDoubts.map((s) => String(s._id)));
  return docs.filter((d) => {
    if (!validSourceSet.has(String(d.sourceDoubtId))) return false;
    if (d.sourceQuestionId && blockedQIds.has(String(d.sourceQuestionId))) return false;
    return true;
  });
}

function serializeCleanedSharedDoubt(d, subjectMap, includeManageMeta = false) {
  const subj = subjectMap.get(String(d.subjectId));
  return {
    id: String(d._id),
    subjectId: String(d.subjectId),
    subjectName: subj?.name || 'Subject',
    topicId: d.topicId ? String(d.topicId) : null,
    topicName: d.topicId ? subj?.topics.get(String(d.topicId)) || '' : '',
    title: d.title,
    questionText: d.questionText,
    answerText: d.answerText,
    sharedAt: d.sharedAt,
    ...(includeManageMeta ? { updatedAt: d.updatedAt } : {}),
  };
}

/**
 * Shares (or edits) a cleaned copy of an answered/resolved doubt (FE7).
 * - Allowed: admin, OR assigned teacher who STILL teaches that subject in that batch (Addition #3).
 * - Checks open-test copy chain (replacesQuestionId both directions) (Addition #1).
 * - Re-checks source doubt status after upsert to defeat concurrent share + student follow-up race (Addition #2).
 */
export async function shareDoubt({ actor, doubtId, data }) {
  const now = getNow();
  const d = await Doubt.findById(doubtId).lean();
  if (!d) throw new AppError('Doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const isAdmin = actor.role === 'admin';
  const isAssignedStillTeaching =
    actor.role === 'teacher' &&
    d.assignedTo &&
    String(d.assignedTo) === String(actor._id) &&
    (await teacherCurrentlyTeaches(actor._id, d.batchId, d.subjectId));

  if (!isAdmin && !isAssignedStillTeaching) {
    throw new AppError(
      'Only an administrator or the assigned teacher currently teaching this subject in this batch can share this doubt.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }

  if (d.status !== 'answered' && d.status !== 'resolved') {
    throw new AppError('Only answered or resolved doubts can be shared.', {
      statusCode: 409,
      code: 'DOUBT_NOT_ANSWERED',
    });
  }

  const sourceQuestionId = d.sourceRef?.kind === 'test_question' ? d.sourceRef.refId : null;
  if (sourceQuestionId) {
    const blocked = await getQuestionIdsInAnyOpenTestWithChain([sourceQuestionId], now);
    if (blocked.has(String(sourceQuestionId))) {
      throw new AppError(
        'Cannot share a doubt tied to a question (or copy of a question) that is currently in an open test.',
        { statusCode: 403, code: 'QUESTION_IN_OPEN_TEST' }
      );
    }
  }

  const title = String(data.title || '').trim();
  const questionText = String(data.questionText || '').trim();
  const answerText = String(data.answerText || '').trim();
  const tokens = tokenizeForDoubtMatch(title, questionText);

  const saved = await SharedDoubt.findOneAndUpdate(
    { sourceDoubtId: d._id },
    {
      $set: {
        subjectId: d.subjectId,
        topicId: d.topicId || null,
        title,
        questionText,
        answerText,
        tokens,
        sourceQuestionId,
        sharedBy: actor._id,
        sharedAt: now,
      },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  // Race guard (Addition #2): if a student follow-up reopened the doubt concurrently,
  // immediately remove the shared copy and refuse!
  const recheck = await Doubt.findById(d._id).select('status').lean();
  if (!recheck || (recheck.status !== 'answered' && recheck.status !== 'resolved')) {
    await SharedDoubt.deleteOne({ sourceDoubtId: d._id });
    throw new AppError('The doubt was reopened while sharing and was not shared.', {
      statusCode: 409,
      code: 'DOUBT_REOPENED',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'doubt.share',
    entity: 'shareddoubts',
    entityId: saved._id,
    after: { subjectId: String(d.subjectId), topicId: d.topicId ? String(d.topicId) : null },
  });

  const subj = await Subject.findById(d.subjectId).select('name units').lean();
  const topics = new Map();
  for (const u of subj?.units || []) {
    for (const tp of u.topics || []) topics.set(String(tp._id), tp.name);
  }
  const subjectMap = new Map([[String(d.subjectId), { name: subj?.name || 'Subject', topics }]]);
  return serializeCleanedSharedDoubt(saved, subjectMap, true);
}

/**
 * Unshares by source doubt ID (`DELETE /doubts/:id/share`).
 * Allowed: admin, assigned teacher still teaching, OR any teacher currently teaching that subject in that batch.
 * NEVER reveals or returns the private doubt.
 */
export async function unshareDoubt({ actor, doubtId }) {
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const d = await Doubt.findById(doubtId).select('_id batchId subjectId').lean();
  if (!d) {
    // Do not leak whether private doubt exists for unauthorized teachers.
    throw new AppError('Shared doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (actor.role === 'teacher') {
    const allowed = await teacherCurrentlyTeaches(actor._id, d.batchId, d.subjectId);
    if (!allowed) {
      throw new AppError('You do not currently teach this subject in that batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }
  const res = await SharedDoubt.deleteOne({ sourceDoubtId: d._id });
  if (res.deletedCount > 0) {
    await recordActivity({
      actorId: actor._id,
      action: 'doubt.unshare',
      entity: 'shareddoubts',
      entityId: d._id,
    });
  }
  return { unshared: true, removedCount: res.deletedCount || 0 };
}

/**
 * Unshares directly by `SharedDoubt._id` (`DELETE /doubts/shared/:sharedId`) from the shared list.
 * Allows any teacher currently teaching that subject in that batch without exposing the private doubt!
 */
export async function unshareSharedDoubtById({ actor, sharedId }) {
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const shared = await SharedDoubt.findById(sharedId).select('_id sourceDoubtId subjectId').lean();
  if (!shared) {
    throw new AppError('Shared doubt not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (actor.role === 'teacher') {
    const source = await Doubt.findById(shared.sourceDoubtId).select('batchId subjectId').lean();
    if (!source) {
      await SharedDoubt.deleteOne({ _id: shared._id });
      return { unshared: true, removedCount: 1 };
    }
    const allowed = await teacherCurrentlyTeaches(actor._id, source.batchId, source.subjectId);
    if (!allowed) {
      throw new AppError('You do not currently teach this subject in that batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }
  await SharedDoubt.deleteOne({ _id: shared._id });
  await recordActivity({
    actorId: actor._id,
    action: 'doubt.unshare',
    entity: 'shareddoubts',
    entityId: shared._id,
  });
  return { unshared: true, removedCount: 1 };
}

/**
 * Lists shared solved doubts for teachers & admins (NEVER exposes sourceDoubtId or student info).
 */
export async function listSharedDoubts({ actor, query = {} }) {
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};

  if (actor.role === 'teacher') {
    const teacherSubjects = await getTeacherCurrentSubjectIds(actor._id);
    if (!teacherSubjects.size) {
      return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    const allowedIds = [...teacherSubjects].map((id) => new mongoose.Types.ObjectId(id));
    if (query.subjectId) {
      if (!teacherSubjects.has(String(query.subjectId))) {
        return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
      }
      filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
    } else {
      filter.subjectId = { $in: allowedIds };
    }
  } else if (query.subjectId) {
    filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  }

  const allDocs = await SharedDoubt.find(filter).sort({ sharedAt: -1 }).lean();
  const visible = await filterVisibleSharedDoubts(allDocs, now);

  const search = String(query.search || '').trim().toLowerCase();
  const filtered = search
    ? visible.filter(
        (d) =>
          d.title.toLowerCase().includes(search) ||
          d.questionText.toLowerCase().includes(search)
      )
    : visible;

  const pageSlice = filtered.slice(skip, skip + limit);
  const subjIds = [...new Set(pageSlice.map((d) => String(d.subjectId)))];
  const subjects = subjIds.length
    ? await Subject.find({ _id: { $in: subjIds } }).select('name units').lean()
    : [];
  const subjectMap = new Map();
  for (const s of subjects) {
    const topics = new Map();
    for (const u of s.units || []) {
      for (const tp of u.topics || []) topics.set(String(tp._id), tp.name);
    }
    subjectMap.set(String(s._id), { name: s.name, topics });
  }

  return {
    items: pageSlice.map((d) => serializeCleanedSharedDoubt(d, subjectMap, true)),
    meta: buildPaginationMeta({ page, limit, total: filtered.length }),
  };
}

/**
 * Finds top 5 similar shared solved doubts (`POST /doubts/similar`, Addition #4).
 * - Student: active enrollment subjects ONLY (`403` otherwise).
 * - Filters out stale source doubts (no longer answered/resolved) (Addition #2).
 * - Filters out open-test question copy chains (Addition #1).
 * - Match rule: SAME TOPIC or >= 2 shared meaningful words (Addition #5).
 */
export async function findSimilarSharedDoubts({ actor, data }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access doubts.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  const subjectIdStr = String(data.subjectId);

  if (actor.role === 'student') {
    const enrollment = await Enrollment.findOne({ studentId: actor._id, status: 'active' })
      .select('batchId subjectIds')
      .lean();
    if (!enrollment || !enrollmentTakesSubject(enrollment, subjectIdStr)) {
      throw new AppError('You are not actively enrolled in this subject.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role === 'teacher') {
    const teacherSubjects = await getTeacherCurrentSubjectIds(actor._id);
    if (!teacherSubjects.has(subjectIdStr)) {
      return [];
    }
  }

  const queryTokens = tokenizeForDoubtMatch(data.title || '', data.text || '');
  if (!data.topicId && queryTokens.length < 2) {
    return [];
  }

  const filter = { subjectId: new mongoose.Types.ObjectId(subjectIdStr) };
  if (data.excludeDoubtId) {
    filter.sourceDoubtId = { $ne: new mongoose.Types.ObjectId(data.excludeDoubtId) };
  }

  const candidates = await SharedDoubt.find(filter)
    .sort({ sharedAt: -1 })
    .limit(250)
    .lean();
  const visible = await filterVisibleSharedDoubts(candidates, now);
  if (!visible.length) return [];

  const scored = [];
  for (const cand of visible) {
    const res = scoreDoubtMatch({
      queryTopicId: data.topicId,
      queryTokens,
      candidateTopicId: cand.topicId,
      candidateTokens: cand.tokens || tokenizeForDoubtMatch(cand.title, cand.questionText),
    });
    if (!res) continue;
    scored.push({ cand, ...res });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.cand.sharedAt).getTime() - new Date(a.cand.sharedAt).getTime();
  });

  const top = scored.slice(0, 5);
  const subj = await Subject.findById(subjectIdStr).select('name units').lean();
  const topics = new Map();
  for (const u of subj?.units || []) {
    for (const tp of u.topics || []) topics.set(String(tp._id), tp.name);
  }
  const subjectMap = new Map([[subjectIdStr, { name: subj?.name || 'Subject', topics }]]);

  return top.map(({ cand, score, sharedCount, matchReason }) => ({
    ...serializeCleanedSharedDoubt(cand, subjectMap, false),
    score,
    sharedWords: sharedCount,
    matchReason,
  }));
}

function computeMedian(values = []) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Number(sorted[mid].toFixed(1));
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function formatDurationMinutes(mins) {
  if (mins === null || mins === undefined) return 'No data';
  if (mins < 60) return `${Math.round(mins)} min`;
  const hrs = Math.floor(mins / 60);
  const rem = Math.round(mins % 60);
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

/**
 * Calculated (never stored) doubt response time analytics (FE7).
 * - Measures time from `doubt.createdAt` to the FIRST reply written by a user with `role === 'teacher'`.
 * - Admin replies and student follow-ups do NOT count.
 * - Credits the teacher who actually replied, even if the doubt was later reassigned.
 * - `fromDate` / `toDate` filter by the doubt's `createdAt` in IST.
 * - Unanswered (`pending` / `assigned` with no teacher reply) are counted separately.
 * - No data returns `medianMinutes: null`, `medianDisplay: 'No data'`.
 */
export async function getDoubtResponseTimes({ actor, query = {} }) {
  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (actor.role === 'teacher' && query.teacherId && String(query.teacherId) !== String(actor._id)) {
    throw new AppError('Teachers can view only their own response times.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const now = getNow();
  const filter = {};
  if (query.fromDate || query.toDate) {
    filter.createdAt = {};
    if (query.fromDate) filter.createdAt.$gte = getISTDayBoundsUTC(query.fromDate).start;
    if (query.toDate) filter.createdAt.$lte = getISTDayBoundsUTC(query.toDate).end;
  }
  if (query.subjectId) {
    filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  }

  const doubts = await Doubt.find(filter)
    .select('_id subjectId assignedTo status assignedAt createdAt replies.userId replies.at')
    .lean();

  const userIdSet = new Set();
  const subjIdSet = new Set();
  for (const d of doubts) {
    if (d.assignedTo) userIdSet.add(String(d.assignedTo));
    subjIdSet.add(String(d.subjectId));
    for (const r of d.replies || []) userIdSet.add(String(r.userId));
  }

  const [users, subjects] = await Promise.all([
    userIdSet.size
      ? User.find({ _id: { $in: [...userIdSet] } }).select('name role').lean()
      : [],
    subjIdSet.size
      ? Subject.find({ _id: { $in: [...subjIdSet] } }).select('name').lean()
      : [],
  ]);
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const subjMap = new Map(subjects.map((s) => [String(s._id), s.name]));

  const targetTeacherId =
    actor.role === 'teacher' ? String(actor._id) : query.teacherId ? String(query.teacherId) : null;

  const overallDurations = [];
  let overallUnanswered = 0;
  let overallUnanswered48h = 0;
  let adminOnlyAnsweredCount = 0;

  const byTeacher = new Map(); // teacherId -> { id, name, durations, unansweredCount, unanswered48hCount }
  const bySubject = new Map(); // subjectId -> { id, name, durations, unansweredCount, unanswered48hCount }

  const ensureTeacher = (tid) => {
    if (!byTeacher.has(tid)) {
      byTeacher.set(tid, {
        id: tid,
        name: userMap.get(tid)?.name || 'Teacher',
        durations: [],
        unansweredCount: 0,
        unanswered48hCount: 0,
      });
    }
    return byTeacher.get(tid);
  };
  const ensureSubject = (sid) => {
    if (!bySubject.has(sid)) {
      bySubject.set(sid, {
        id: sid,
        name: subjMap.get(sid) || 'Subject',
        durations: [],
        unansweredCount: 0,
        unanswered48hCount: 0,
      });
    }
    return bySubject.get(sid);
  };

  for (const d of doubts) {
    const repliesSorted = [...(d.replies || [])].sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()
    );
    // Strictly FIRST reply by a user whose role === 'teacher' (ignores admin replies & student follow-ups!)
    const firstTeacherReply = repliesSorted.find(
      (r) => userMap.get(String(r.userId))?.role === 'teacher'
    );
    const hasAdminReply = repliesSorted.some(
      (r) => userMap.get(String(r.userId))?.role === 'admin'
    );
    const sid = String(d.subjectId);

    if (firstTeacherReply) {
      const repliedTeacherId = String(firstTeacherReply.userId);
      if (targetTeacherId && repliedTeacherId !== targetTeacherId) continue;

      const diffMin = Math.max(
        0,
        (new Date(firstTeacherReply.at).getTime() - new Date(d.createdAt).getTime()) / 60000
      );
      overallDurations.push(diffMin);
      ensureTeacher(repliedTeacherId).durations.push(diffMin);
      ensureSubject(sid).durations.push(diffMin);
    } else if (d.status === 'pending' || d.status === 'assigned') {
      const assignedId = d.assignedTo ? String(d.assignedTo) : null;
      if (targetTeacherId && assignedId !== targetTeacherId) continue;

      const ageAnchor = d.assignedAt || d.createdAt;
      const is48h = now.getTime() - new Date(ageAnchor).getTime() >= HOURS_48_MS;
      overallUnanswered += 1;
      if (is48h) overallUnanswered48h += 1;
      if (assignedId) {
        const tb = ensureTeacher(assignedId);
        tb.unansweredCount += 1;
        if (is48h) tb.unanswered48hCount += 1;
      }
      const sb = ensureSubject(sid);
      sb.unansweredCount += 1;
      if (is48h) sb.unanswered48hCount += 1;
    } else if (hasAdminReply && !targetTeacherId) {
      // Answered/resolved solely by admin without any teacher reply
      adminOnlyAnsweredCount += 1;
    }
  }

  const formatBucket = (b) => {
    const medianMinutes = computeMedian(b.durations);
    return {
      id: b.id,
      name: b.name,
      repliedCount: b.durations.length,
      unansweredCount: b.unansweredCount,
      unanswered48hCount: b.unanswered48hCount,
      medianMinutes,
      medianDisplay: formatDurationMinutes(medianMinutes),
    };
  };

  const overallMedian = computeMedian(overallDurations);
  return {
    scope: actor.role === 'teacher' ? 'own' : 'all',
    overall: {
      repliedCount: overallDurations.length,
      unansweredCount: overallUnanswered,
      unanswered48hCount: overallUnanswered48h,
      adminOnlyAnsweredCount,
      medianMinutes: overallMedian,
      medianDisplay: formatDurationMinutes(overallMedian),
    },
    ...(actor.role === 'admin'
      ? {
          byTeacher: [...byTeacher.values()].map(formatBucket).sort((a, b) => a.name.localeCompare(b.name)),
          bySubject: [...bySubject.values()].map(formatBucket).sort((a, b) => a.name.localeCompare(b.name)),
        }
      : {}),
  };
}
