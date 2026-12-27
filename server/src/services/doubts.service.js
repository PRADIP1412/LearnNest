import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Doubt } from '../models/Doubt.js';
import { Enrollment } from '../models/Enrollment.js';
import { Subject } from '../models/Subject.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  deleteStudyFile,
  deleteStudyFilesAfterSave,
  getExpiringStudyDownloadUrl,
  verifyUploadedStudyFile,
} from './studyFiles.service.js';
import { getQuestionIdsInOpenTestsForStudent } from './tests.service.js';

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
  const [users, subj, batch, leave] = await Promise.all([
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
