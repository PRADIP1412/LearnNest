import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Conversation } from '../models/Conversation.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, istMinutesToUTC } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { getIO } from '../sockets/index.js';
import { recordActivity } from './activityLog.service.js';
import { assertLiveAccess, getActualTeacherId } from './liveClass.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  deleteStudyFile,
  getExpiringStudyDownloadUrl,
  verifyUploadedStudyFile,
} from './studyFiles.service.js';

const RATE_WINDOW_MS = 10_000;
const RATE_MAX_MESSAGES = 5;
const rateBuckets = new Map();

export function clearChatRateLimits() {
  rateBuckets.clear();
}

function enforceChatRateLimit(userId) {
  const key = String(userId);
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_MESSAGES) {
    throw new AppError('Slow down — you are sending messages too quickly.', {
      statusCode: 429,
      code: 'CHAT_RATE_LIMITED',
    });
  }
  list.push(now);
  rateBuckets.set(key, list);
}

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

async function hasActiveTeachingRelationship({ studentId, teacherId }) {
  const enr = await Enrollment.findOne({ studentId, status: 'active' })
    .select('batchId subjectIds')
    .lean();
  if (!enr) return false;
  const batch = await Batch.findOne({ _id: enr.batchId, status: 'active' })
    .select('teaching')
    .lean();
  if (!batch) return false;
  return (batch.teaching || []).some(
    (t) =>
      String(t.teacherId) === String(teacherId) &&
      enrollmentTakesSubject(enr, t.subjectId)
  );
}

export async function ensureBatchConversation(batchId) {
  try {
    return await Conversation.findOneAndUpdate(
      { kind: 'batch', batchId },
      { $setOnInsert: { kind: 'batch', batchId, memberIds: [], teachersOnly: false, mutedStudentIds: [], reads: [] } },
      { upsert: true, returnDocument: 'after' }
    ).lean();
  } catch (err) {
    if (err?.code === 11000) {
      return Conversation.findOne({ kind: 'batch', batchId }).lean();
    }
    throw err;
  }
}

/**
 * Resolves access, post permissions, and optional joining-date floor (Correction #3!).
 * Relationship-end matrix:
 * - Batch group: removed from access if student left/transferred OR teacher removed/reassigned.
 * - Direct ST: read-only history when relationship ends.
 * - Direct PT: read-only if student left/teacher reassigned; REMOVED if parent unlinked from child.
 */
export async function resolveConversationAccess(conversationId, actor, { allowEnded = true } = {}) {
  const conv = await Conversation.findById(conversationId).lean();
  if (!conv) {
    throw new AppError('Conversation not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (conv.kind === 'lecture') {
    const lecture = await Lecture.findById(conv.lectureId).lean();
    const perms = await assertLiveAccess(lecture, actor, { allowEnded });
    return {
      conv,
      lecture,
      perms,
      canPost: lecture?.status === 'live' && (!lecture.chatDisabled || !perms.isStudent),
      readOnlyReason: lecture?.status !== 'live' ? 'Class chat is closed.' : '',
      visibleSince: null,
      isBatchTeacher: Boolean(perms.isTeacher),
    };
  }

  if (conv.kind === 'batch') {
    const batch = await Batch.findById(conv.batchId).select('name status teaching').lean();
    if (!batch) throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });

    if (actor.role === 'admin') {
      return {
        conv,
        batch,
        canPost: true,
        readOnlyReason: '',
        visibleSince: null,
        isBatchTeacher: true,
        isMuted: false,
      };
    }

    if (actor.role === 'teacher') {
      const teaches =
        batch.status === 'active' &&
        (batch.teaching || []).some((t) => String(t.teacherId) === String(actor._id));
      if (!teaches) {
        throw new AppError('You are no longer assigned to this batch group chat.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      return {
        conv,
        batch,
        canPost: true,
        readOnlyReason: '',
        visibleSince: null,
        isBatchTeacher: true,
        isMuted: false,
      };
    }

    if (actor.role === 'student') {
      const enr = await Enrollment.findOne({
        studentId: actor._id,
        batchId: batch._id,
        status: 'active',
      })
        .select('from')
        .lean();
      if (!enr || batch.status !== 'active') {
        throw new AppError('You are no longer a member of this batch group chat.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      const isMuted = (conv.mutedStudentIds || []).some((id) => String(id) === String(actor._id));
      const teachersOnly = Boolean(conv.teachersOnly);
      // Correction #3: students ONLY see batch group messages from their joining date!
      const visibleSince = istMinutesToUTC(enr.from, 0);
      return {
        conv,
        batch,
        canPost: !teachersOnly && !isMuted,
        readOnlyReason: teachersOnly
          ? 'Only teachers can post in this group right now.'
          : isMuted
            ? 'You are muted in this group chat.'
            : '',
        visibleSince,
        isBatchTeacher: false,
        isMuted,
      };
    }

    throw new AppError('Parents cannot access batch group chats.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  // Direct chat (`st:<sid>:<tid>` or `pt:<pid>:<tid>:<sid>`)
  const isMember = (conv.memberIds || []).some((id) => String(id) === String(actor._id));
  if (!isMember) {
    throw new AppError('Access denied.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const members = await User.find({ _id: { $in: conv.memberIds || [] } })
    .select('_id role status studentProfile.parentIds')
    .lean();
  const teacher = members.find((m) => m.role === 'teacher');
  const student = conv.studentId
    ? await User.findById(conv.studentId).select('_id role status studentProfile.parentIds').lean()
    : members.find((m) => m.role === 'student');
  const parent = members.find((m) => m.role === 'parent');

  // Direct PT: if parent was unlinked from child -> REMOVED from access for that parent!
  if (actor.role === 'parent') {
    const stillLinked = Boolean(
      student && (student.studentProfile?.parentIds || []).some((id) => String(id) === String(actor._id))
    );
    if (!stillLinked) {
      throw new AppError('You are no longer linked to this student.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }

  const activeRel = Boolean(
    teacher &&
      teacher.status === 'active' &&
      student &&
      student.status === 'active' &&
      (!parent || (student.studentProfile?.parentIds || []).some((id) => String(id) === String(parent._id))) &&
      (await hasActiveTeachingRelationship({ studentId: student._id, teacherId: teacher._id }))
  );

  return {
    conv,
    batch: null,
    canPost: activeRel,
    readOnlyReason: activeRel ? '' : 'This teaching relationship has ended — chat history is read-only.',
    visibleSince: null,
    isBatchTeacher: false,
    isMuted: false,
  };
}

function serializeMessage(m, senderMap) {
  const sender = senderMap?.get(String(m.senderId));
  return {
    id: String(m._id),
    conversationId: String(m.conversationId),
    senderId: String(m.senderId),
    senderName: sender?.name || 'User',
    senderRole: sender?.role || '',
    text: m.deleted ? '' : m.text || '',
    hasFile: !m.deleted && Boolean(m.file?.publicId),
    fileName: !m.deleted ? m.file?.name || '' : '',
    fileType: !m.deleted ? m.file?.type || '' : '',
    deleted: Boolean(m.deleted),
    reported: m.reportStatus === 'open',
    createdAt: m.createdAt,
  };
}

export async function listUserConversations({ actor }) {
  const uid = String(actor._id);
  const batchIdsToEnsure = [];

  if (actor.role === 'student') {
    const enrs = await Enrollment.find({ studentId: actor._id, status: 'active' }).select('batchId from').lean();
    for (const e of enrs) batchIdsToEnsure.push(e.batchId);
  } else if (actor.role === 'teacher') {
    const batches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id }).select('_id').lean();
    for (const b of batches) batchIdsToEnsure.push(b._id);
  } else if (actor.role === 'admin') {
    const batches = await Batch.find({ status: 'active' }).select('_id').limit(100).lean();
    for (const b of batches) batchIdsToEnsure.push(b._id);
  }

  for (const bid of batchIdsToEnsure) {
    await ensureBatchConversation(bid);
  }

  const orClauses = [];
  if (actor.role !== 'parent' && batchIdsToEnsure.length) {
    orClauses.push({ kind: 'batch', batchId: { $in: batchIdsToEnsure } });
  }
  if (actor.role !== 'admin') {
    orClauses.push({ kind: 'direct', memberIds: actor._id });
  }

  if (!orClauses.length) return [];

  const convs = await Conversation.find({ $or: orClauses })
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .lean();

  const allBatchIds = [...new Set(convs.filter((c) => c.kind === 'batch').map((c) => String(c.batchId)))];
  const allMemberIds = [...new Set(convs.flatMap((c) => (c.memberIds || []).map(String)))];
  const allChildIds = [...new Set(convs.filter((c) => c.studentId).map((c) => String(c.studentId)))];
  const [batches, users, studentEnr] = await Promise.all([
    allBatchIds.length ? Batch.find({ _id: { $in: allBatchIds } }).select('name status').lean() : [],
    [...allMemberIds, ...allChildIds].length
      ? User.find({ _id: { $in: [...new Set([...allMemberIds, ...allChildIds])] } })
          .select('name role status studentProfile.parentIds')
          .lean()
      : [],
    actor.role === 'student'
      ? Enrollment.find({ studentId: actor._id, status: 'active' }).select('batchId from').lean()
      : [],
  ]);

  const bMap = new Map(batches.map((b) => [String(b._id), b]));
  const uMap = new Map(users.map((u) => [String(u._id), u]));
  const enrSinceMap = new Map(studentEnr.map((e) => [String(e.batchId), istMinutesToUTC(e.from, 0)]));

  const results = [];
  for (const c of convs) {
    let title = '';
    let subtitle = '';
    let canPost = true;
    let readOnlyReason = '';
    let visibleSince = null;

    if (c.kind === 'batch') {
      const b = bMap.get(String(c.batchId));
      if (!b || b.status !== 'active') continue;
      title = `${b.name} Group`;
      subtitle = c.teachersOnly ? 'Teachers only' : 'Batch chat';
      visibleSince = actor.role === 'student' ? enrSinceMap.get(String(c.batchId)) || null : null;
      const isMuted = (c.mutedStudentIds || []).some((id) => String(id) === uid);
      if (actor.role === 'student' && (c.teachersOnly || isMuted)) {
        canPost = false;
        readOnlyReason = c.teachersOnly ? 'Only teachers can post.' : 'You are muted.';
      }
    } else if (c.kind === 'direct') {
      // Check parent unlink removal
      if (actor.role === 'parent' && c.studentId) {
        const child = uMap.get(String(c.studentId));
        if (!child || !(child.studentProfile?.parentIds || []).some((id) => String(id) === uid)) {
          continue;
        }
      }
      const otherId = (c.memberIds || []).map(String).find((id) => id !== uid);
      const other = uMap.get(otherId);
      title = other?.name || 'Direct Chat';
      const child = c.studentId ? uMap.get(String(c.studentId)) : null;
      subtitle = child ? `${other?.role || ''} · re: ${child.name}` : other?.role || 'Direct';
      try {
        const acc = await resolveConversationAccess(c._id, actor);
        canPost = acc.canPost;
        readOnlyReason = acc.readOnlyReason;
      } catch {
        continue;
      }
    }

    const receipt = (c.reads || []).find((r) => String(r.userId) === uid);
    const readAt = receipt?.at || new Date(0);
    const unreadFilter = {
      conversationId: c._id,
      deleted: { $ne: true },
      senderId: { $ne: actor._id },
      createdAt: { $gt: visibleSince && visibleSince > readAt ? visibleSince : readAt },
    };
    const [unreadCount, lastMsg] = await Promise.all([
      Message.countDocuments(unreadFilter),
      Message.findOne({
        conversationId: c._id,
        ...(visibleSince ? { createdAt: { $gte: visibleSince } } : {}),
      })
        .sort({ createdAt: -1 })
        .select('text deleted file createdAt')
        .lean(),
    ]);

    results.push({
      id: String(c._id),
      kind: c.kind,
      batchId: c.batchId ? String(c.batchId) : null,
      studentId: c.studentId ? String(c.studentId) : null,
      title,
      subtitle,
      teachersOnly: Boolean(c.teachersOnly),
      canPost,
      readOnlyReason,
      unreadCount,
      lastMessagePreview: lastMsg
        ? lastMsg.deleted
          ? 'Message deleted'
          : lastMsg.text || (lastMsg.file?.publicId ? `📎 ${lastMsg.file.name || 'Attachment'}` : '')
        : '',
      lastMessageAt: lastMsg?.createdAt || c.lastMessageAt || c.updatedAt,
      mutedStudentIds: actor.role === 'teacher' || actor.role === 'admin' ? (c.mutedStudentIds || []).map(String) : [],
    });
  }

  return results;
}

export async function listEligibleChatContacts({ actor }) {
  if (actor.role === 'admin') {
    const batches = await Batch.find({ status: 'active' }).select('_id name').lean();
    return { batches: batches.map((b) => ({ id: String(b._id), name: b.name })), contacts: [] };
  }

  if (actor.role === 'student') {
    const enr = await Enrollment.findOne({ studentId: actor._id, status: 'active' })
      .select('batchId subjectIds')
      .lean();
    if (!enr) return { batches: [], contacts: [] };
    const batch = await Batch.findOne({ _id: enr.batchId, status: 'active' }).select('name teaching').lean();
    if (!batch) return { batches: [], contacts: [] };
    const teacherIds = [
      ...new Set(
        (batch.teaching || [])
          .filter((t) => enrollmentTakesSubject(enr, t.subjectId))
          .map((t) => String(t.teacherId))
      ),
    ];
    const teachers = teacherIds.length
      ? await User.find({ _id: { $in: teacherIds }, status: 'active' }).select('name role').lean()
      : [];
    return {
      batches: [{ id: String(batch._id), name: batch.name }],
      contacts: teachers.map((t) => ({ userId: String(t._id), name: t.name, role: 'teacher' })),
    };
  }

  if (actor.role === 'parent') {
    const kids = await User.find({ role: 'student', status: 'active', 'studentProfile.parentIds': actor._id })
      .select('_id name')
      .lean();
    const contacts = [];
    for (const kid of kids) {
      const enr = await Enrollment.findOne({ studentId: kid._id, status: 'active' })
        .select('batchId subjectIds')
        .lean();
      if (!enr) continue;
      const batch = await Batch.findOne({ _id: enr.batchId, status: 'active' }).select('teaching').lean();
      if (!batch) continue;
      const tIds = [
        ...new Set(
          (batch.teaching || [])
            .filter((t) => enrollmentTakesSubject(enr, t.subjectId))
            .map((t) => String(t.teacherId))
        ),
      ];
      const teachers = tIds.length ? await User.find({ _id: { $in: tIds }, status: 'active' }).select('name').lean() : [];
      for (const t of teachers) {
        contacts.push({
          userId: String(t._id),
          name: t.name,
          role: 'teacher',
          studentId: String(kid._id),
          studentName: kid.name,
        });
      }
    }
    return { batches: [], contacts };
  }

  // Teacher: active students & their linked parents in active batches they teach!
  const batches = await Batch.find({ status: 'active', 'teaching.teacherId': actor._id })
    .select('_id name teaching')
    .lean();
  const enrs = batches.length
    ? await Enrollment.find({ batchId: { $in: batches.map((b) => b._id) }, status: 'active' })
        .select('studentId batchId subjectIds')
        .lean()
    : [];
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const eligibleStudentIds = new Set();
  for (const e of enrs) {
    const b = batchMap.get(String(e.batchId));
    const teaches = (b?.teaching || []).some(
      (t) => String(t.teacherId) === String(actor._id) && enrollmentTakesSubject(e, t.subjectId)
    );
    if (teaches) eligibleStudentIds.add(String(e.studentId));
  }
  const students = eligibleStudentIds.size
    ? await User.find({ _id: { $in: [...eligibleStudentIds] }, status: 'active' })
        .select('name studentProfile.parentIds')
        .lean()
    : [];
  const parentIds = [...new Set(students.flatMap((s) => (s.studentProfile?.parentIds || []).map(String)))];
  const parents = parentIds.length
    ? await User.find({ _id: { $in: parentIds }, status: 'active' }).select('name').lean()
    : [];
  const pMap = new Map(parents.map((p) => [String(p._id), p]));

  const contacts = [];
  for (const s of students) {
    contacts.push({ userId: String(s._id), name: s.name, role: 'student' });
    for (const pid of s.studentProfile?.parentIds || []) {
      const p = pMap.get(String(pid));
      if (p) {
        contacts.push({
          userId: String(p._id),
          name: p.name,
          role: 'parent',
          studentId: String(s._id),
          studentName: s.name,
        });
      }
    }
  }
  return {
    batches: batches.map((b) => ({ id: String(b._id), name: b.name })),
    contacts,
  };
}

export async function openOrCreateConversation({ actor, kind, batchId, targetUserId, studentId }) {
  if (kind === 'batch') {
    if (!batchId) throw new AppError('batchId is required.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    const conv = await ensureBatchConversation(batchId);
    await resolveConversationAccess(conv._id, actor);
    return { id: String(conv._id), kind: 'batch', batchId: String(batchId) };
  }

  // Direct chat rules: NO student-to-student private chat!
  if (!targetUserId) {
    throw new AppError('targetUserId is required.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  const target = await User.findOne({ _id: targetUserId, status: 'active' })
    .select('_id role name studentProfile.parentIds')
    .lean();
  if (!target) throw new AppError('User not found.', { statusCode: 404, code: 'NOT_FOUND' });

  if (actor.role === 'student' && target.role === 'student') {
    throw new AppError('Student-to-student private chats are not allowed.', {
      statusCode: 403,
      code: 'NO_STUDENT_DM',
    });
  }
  if (actor.role === 'parent' && target.role === 'parent') {
    throw new AppError('Parent-to-parent private chats are not allowed.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  let directKey = null;
  let memberIds = [];
  let childRef = null;

  if (
    (actor.role === 'student' && target.role === 'teacher') ||
    (actor.role === 'teacher' && target.role === 'student')
  ) {
    const sid = actor.role === 'student' ? String(actor._id) : String(target._id);
    const tid = actor.role === 'teacher' ? String(actor._id) : String(target._id);
    const ok = await hasActiveTeachingRelationship({ studentId: sid, teacherId: tid });
    if (!ok) {
      throw new AppError('Direct chat requires an active teaching relationship.', {
        statusCode: 403,
        code: 'NO_TEACHING_RELATIONSHIP',
      });
    }
    directKey = `st:${sid}:${tid}`;
    memberIds = [sid, tid];
  } else if (
    (actor.role === 'parent' && target.role === 'teacher') ||
    (actor.role === 'teacher' && target.role === 'parent')
  ) {
    if (!studentId) {
      throw new AppError('studentId is required for parent-teacher chat.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      });
    }
    const pid = actor.role === 'parent' ? String(actor._id) : String(target._id);
    const tid = actor.role === 'teacher' ? String(actor._id) : String(target._id);
    const child = await User.findOne({ _id: studentId, role: 'student', 'studentProfile.parentIds': pid })
      .select('_id')
      .lean();
    if (!child) {
      throw new AppError('Parent is not linked to this student.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    const ok = await hasActiveTeachingRelationship({ studentId: child._id, teacherId: tid });
    if (!ok) {
      throw new AppError('Direct chat requires an active teaching relationship.', {
        statusCode: 403,
        code: 'NO_TEACHING_RELATIONSHIP',
      });
    }
    directKey = `pt:${pid}:${tid}:${String(child._id)}`;
    memberIds = [pid, tid];
    childRef = child._id;
  } else {
    throw new AppError('This chat pair is not allowed.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  let conv;
  try {
    conv = await Conversation.findOneAndUpdate(
      { directKey },
      {
        $setOnInsert: {
          kind: 'direct',
          directKey,
          memberIds: memberIds.map((id) => new mongoose.Types.ObjectId(id)),
          studentId: childRef,
          reads: [],
        },
      },
      { upsert: true, returnDocument: 'after' }
    ).lean();
  } catch (err) {
    if (err?.code === 11000) conv = await Conversation.findOne({ directKey }).lean();
    else throw err;
  }
  return { id: String(conv._id), kind: 'direct', directKey };
}

/**
 * Supports:
 * - `?before=<messageId>` (older-message cursor paging)
 * - `?after=<messageId>` (reconnect catch-up without missing or duplicating!)
 * - Legacy `?page=&limit=` for live class chat compatibility
 * - Correction #3: students in batch group ONLY see messages from their joining date!
 */
export async function listConversationMessages({ conversationId, query = {}, actor }) {
  const { conv, visibleSince } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const limit = Math.max(1, Math.min(100, Number(query.limit || 50)));

  const filter = { conversationId: conv._id };
  if (visibleSince) {
    filter.createdAt = { $gte: visibleSince };
  }

  if (query.after && mongoose.isValidObjectId(query.after)) {
    const anchor = await Message.findById(query.after).select('createdAt _id').lean();
    if (anchor) {
      filter.$and = [
        ...(filter.$and || []),
        {
          $or: [
            { createdAt: { $gt: anchor.createdAt } },
            { createdAt: anchor.createdAt, _id: { $gt: anchor._id } },
          ],
        },
      ];
    }
    const items = await Message.find(filter).sort({ createdAt: 1, _id: 1 }).limit(limit).lean();
    const senderMap = await loadSenderMap(items);
    return { items: items.map((m) => serializeMessage(m, senderMap)), meta: { mode: 'after', count: items.length } };
  }

  if (query.before && mongoose.isValidObjectId(query.before)) {
    const anchor = await Message.findById(query.before).select('createdAt _id').lean();
    if (anchor) {
      filter.$and = [
        ...(filter.$and || []),
        {
          $or: [
            { createdAt: { $lt: anchor.createdAt } },
            { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
          ],
        },
      ];
    }
    const desc = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = desc.length > limit;
    const slice = desc.slice(0, limit).reverse();
    const senderMap = await loadSenderMap(slice);
    return {
      items: slice.map((m) => serializeMessage(m, senderMap)),
      meta: { mode: 'before', hasMore, oldestId: slice[0] ? String(slice[0]._id) : null },
    };
  }

  if (conv.kind === 'lecture') {
    const { page, skip } = parsePagination(query, { defaultLimit: 50, maxLimit: 100 });
    const [total, items] = await Promise.all([
      Message.countDocuments(filter),
      Message.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
    ]);
    const senderMap = await loadSenderMap(items);
    return { items: items.map((m) => serializeMessage(m, senderMap)), meta: buildPaginationMeta({ page, limit, total }) };
  }

  // Initial load for batch/direct chats: newest `limit` messages reversed to chronological order!
  const desc = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
  const hasMore = desc.length > limit;
  const slice = desc.slice(0, limit).reverse();
  const senderMap = await loadSenderMap(slice);
  return {
    items: slice.map((m) => serializeMessage(m, senderMap)),
    meta: { hasMore, oldestId: slice[0] ? String(slice[0]._id) : null, limit },
  };
}

async function loadSenderMap(messages) {
  const senderIds = [...new Set(messages.map((m) => String(m.senderId)))];
  const senders = senderIds.length
    ? await User.find({ _id: { $in: senderIds } }).select('name role').lean()
    : [];
  return new Map(senders.map((u) => [String(u._id), u]));
}

async function notifyUnreadConversationRecipients({ conv, senderId, senderName }) {
  if (conv.kind === 'lecture') return;
  let recipientIds = [];
  if (conv.kind === 'batch') {
    const [enrs, batch] = await Promise.all([
      Enrollment.find({ batchId: conv.batchId, status: 'active' }).select('studentId').lean(),
      Batch.findById(conv.batchId).select('teaching').lean(),
    ]);
    recipientIds = [
      ...new Set([
        ...enrs.map((e) => String(e.studentId)),
        ...(batch?.teaching || []).map((t) => String(t.teacherId)),
      ]),
    ].filter((id) => id !== String(senderId));
  } else if (conv.kind === 'direct') {
    recipientIds = (conv.memberIds || []).map(String).filter((id) => id !== String(senderId));
  }

  const readSeqMap = new Map((conv.reads || []).map((r) => [String(r.userId), Number(r.seq || 0)]));
  const title = conv.kind === 'batch' ? 'New message in batch chat' : `New message from ${senderName}`;

  for (const rid of recipientIds) {
    const seq = readSeqMap.get(rid) || 0;
    // ONE notification per unread conversation (NOT per message!) until the user reads it and bumps seq!
    await notifyUserWithPrefs({
      userId: rid,
      type: 'chat_unread',
      title,
      body: 'Open Messages to read.',
      link: `/messages?c=${conv._id}`,
      dedupeKey: `chat_unread:${conv._id}:${rid}:s${seq}`,
    });
  }
}

export async function sendConversationMessage({ conversationId, text, file, actor }) {
  const acc = await resolveConversationAccess(conversationId, actor, { allowEnded: false });
  const { conv, lecture } = acc;

  if (conv.kind === 'lecture') {
    if (lecture.status !== 'live') {
      throw new AppError('Class chat is closed.', { statusCode: 400, code: 'CHAT_CLOSED' });
    }
    if (lecture.chatDisabled && acc.perms?.isStudent) {
      throw new AppError('Chat is disabled by the teacher.', { statusCode: 403, code: 'CHAT_DISABLED' });
    }
  } else if (!acc.canPost) {
    throw new AppError(acc.readOnlyReason || 'You cannot post in this conversation.', {
      statusCode: 403,
      code: 'CHAT_READ_ONLY',
    });
  }

  const clean = String(text || '').trim();
  let verifiedFile = null;
  if (file?.publicId) {
    verifiedFile = await verifyUploadedStudyFile({
      publicId: file.publicId,
      userId: actor._id,
      scope: 'chat',
      originalName: file.name || 'attachment',
    });
  }

  if (!clean && !verifiedFile) {
    throw new AppError('Write a message or attach a file.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }
  if (clean.length > 1000) {
    if (verifiedFile) await deleteStudyFile(verifiedFile);
    throw new AppError('Message must be 1000 characters or fewer.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  enforceChatRateLimit(actor._id);

  let created;
  try {
    created = await Message.create({
      conversationId: conv._id,
      senderId: actor._id,
      text: clean,
      file: verifiedFile,
      deleted: false,
    });
  } catch (err) {
    if (verifiedFile) await deleteStudyFile(verifiedFile);
    throw err;
  }

  await Conversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: created.createdAt } });

  const senderMap = new Map([[String(actor._id), { name: actor.name, role: actor.role }]]);
  const serialized = serializeMessage(created.toObject(), senderMap);

  const io = getIO();
  if (io) {
    if (conv.kind === 'lecture' && lecture) {
      io.to(`lecture:${String(lecture._id)}`).emit('chat:message', serialized);
    } else {
      io.to(`conv:${String(conv._id)}`).emit('chat:message', serialized);
    }
  }

  await notifyUnreadConversationRecipients({ conv, senderId: actor._id, senderName: actor.name });

  return serialized;
}

/**
 * Marks conversation read for `actor` and increments `seq` so future unread messages send 1 fresh notice.
 */
export async function markConversationRead({ conversationId, actor }) {
  const { conv } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const now = getNow();
  const hasEntry = (conv.reads || []).some((r) => String(r.userId) === String(actor._id));
  if (hasEntry) {
    await Conversation.updateOne(
      { _id: conv._id, 'reads.userId': actor._id },
      { $set: { 'reads.$.at': now }, $inc: { 'reads.$.seq': 1 } }
    );
  } else {
    await Conversation.updateOne(
      { _id: conv._id },
      { $push: { reads: { userId: actor._id, at: now, seq: 1 } } }
    );
  }
  return { conversationId: String(conv._id), readAt: now };
}

/**
 * Correction #4:
 * - In DIRECT chats, a teacher CANNOT delete the other person's messages!
 * - Deleted messages ALWAYS preserve `deletedTextBackup` & `deletedFileBackup` for admin review!
 */
export async function deleteConversationMessage({ conversationId, messageId, actor }) {
  const isAdmin = actor.role === 'admin';
  let conv = null;
  let lecture = null;
  let acc = null;

  if (isAdmin) {
    conv = await Conversation.findById(conversationId).lean();
    if (!conv) throw new AppError('Conversation not found.', { statusCode: 404, code: 'NOT_FOUND' });
    if (conv.kind === 'lecture') {
      lecture = await Lecture.findById(conv.lectureId).lean();
    }
  } else {
    acc = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
    conv = acc.conv;
    lecture = acc.lecture;
  }

  const isLectureTeacher =
    conv.kind === 'lecture' &&
    lecture &&
    actor.role === 'teacher' &&
    String(actor._id) === getActualTeacherId(lecture);
  const isBatchTeacher = conv.kind === 'batch' && Boolean(acc?.isBatchTeacher);

  if (!isAdmin && !isLectureTeacher && !isBatchTeacher) {
    throw new AppError(
      conv.kind === 'direct'
        ? 'Teachers cannot delete another person\'s messages in direct chats.'
        : 'Only the teacher or admin can delete chat messages.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }

  const existing = await Message.findOne({ _id: messageId, conversationId: conv._id })
    .select('+reports +deletedTextBackup +deletedFileBackup')
    .lean();
  if (!existing) throw new AppError('Message not found.', { statusCode: 404, code: 'NOT_FOUND' });

  // Privacy guard: admins may only delete direct-chat messages that have been reported
  if (isAdmin && conv.kind === 'direct' && existing.reportStatus !== 'open' && !(existing.reports || []).length) {
    throw new AppError('Admins can only delete reported messages in direct chats.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const now = getNow();
  const patch = {
    deleted: true,
    deletedBy: actor._id,
    deletedAt: now,
    text: '',
    file: null,
  };
  if (!existing.deleted) {
    patch.deletedTextBackup = existing.text || '';
    patch.deletedFileBackup = existing.file || null;
  }
  await Message.updateOne({ _id: existing._id }, { $set: patch });

  const io = getIO();
  if (io) {
    const payload = { conversationId: String(conv._id), messageId: String(existing._id) };
    if (conv.kind === 'lecture' && lecture) {
      io.to(`lecture:${String(lecture._id)}`).emit('chat:message_deleted', payload);
    } else {
      io.to(`conv:${String(conv._id)}`).emit('chat:message_deleted', payload);
    }
  }

  return { id: String(existing._id), deleted: true };
}

export async function updateBatchChatSettings({ conversationId, teachersOnly, actor }) {
  const acc = await resolveConversationAccess(conversationId, actor);
  if (acc.conv.kind !== 'batch' || !acc.isBatchTeacher) {
    throw new AppError('Only assigned batch teachers or admin can change group settings.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  await Conversation.updateOne(
    { _id: acc.conv._id },
    { $set: { teachersOnly: Boolean(teachersOnly) } }
  );
  const io = getIO();
  if (io) {
    io.to(`conv:${String(acc.conv._id)}`).emit('chat:settings', {
      conversationId: String(acc.conv._id),
      teachersOnly: Boolean(teachersOnly),
    });
  }
  return { conversationId: String(acc.conv._id), teachersOnly: Boolean(teachersOnly) };
}

export async function toggleBatchChatMute({ conversationId, studentId, muted, actor }) {
  const acc = await resolveConversationAccess(conversationId, actor);
  if (acc.conv.kind !== 'batch' || !acc.isBatchTeacher) {
    throw new AppError('Only assigned batch teachers or admin can mute students.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const sid = new mongoose.Types.ObjectId(studentId);
  if (muted) {
    await Conversation.updateOne({ _id: acc.conv._id }, { $addToSet: { mutedStudentIds: sid } });
  } else {
    await Conversation.updateOne({ _id: acc.conv._id }, { $pull: { mutedStudentIds: sid } });
  }
  return { conversationId: String(acc.conv._id), studentId: String(studentId), muted: Boolean(muted) };
}

export async function reportConversationMessage({ conversationId, messageId, reason, actor }) {
  const { conv } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const msg = await Message.findOne({ _id: messageId, conversationId: conv._id })
    .select('+reports +deletedTextBackup +deletedFileBackup')
    .lean();
  if (!msg) throw new AppError('Message not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const now = getNow();
  await Message.updateOne(
    { _id: msg._id },
    {
      $push: { reports: { reporterId: actor._id, reason: String(reason || '').trim().slice(0, 500), at: now } },
      $set: { reportStatus: 'open' },
    }
  );
  // Return generic confirmation only — never reveal reporter list!
  return { id: String(msg._id), reported: true };
}

/**
 * Correction #5: ADMIN ONLY! Teachers CANNOT see or close reports (especially about themselves!).
 * Returns LIMITED ±2-message context around the reported message (max 5 total), including deleted backups!
 */
export async function listReportedMessages({ actor, query = {} }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only administrators can review reported messages.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const status = query.status || 'open';
  const reported = await Message.find({ reportStatus: status })
    .select('+reports +deletedTextBackup +deletedFileBackup')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const items = [];
  for (const msg of reported) {
    const [before, after] = await Promise.all([
      Message.find({
        conversationId: msg.conversationId,
        $or: [{ createdAt: { $lt: msg.createdAt } }, { createdAt: msg.createdAt, _id: { $lt: msg._id } }],
      })
        .select('+deletedTextBackup')
        .sort({ createdAt: -1, _id: -1 })
        .limit(2)
        .lean(),
      Message.find({
        conversationId: msg.conversationId,
        $or: [{ createdAt: { $gt: msg.createdAt } }, { createdAt: msg.createdAt, _id: { $gt: msg._id } }],
      })
        .select('+deletedTextBackup')
        .sort({ createdAt: 1, _id: 1 })
        .limit(2)
        .lean(),
    ]);
    const contextDocs = [...before.reverse(), msg, ...after];
    const uids = [
      ...new Set([
        ...contextDocs.map((c) => String(c.senderId)),
        ...(msg.reports || []).map((r) => String(r.reporterId)),
      ]),
    ];
    const users = await User.find({ _id: { $in: uids } }).select('name role').lean();
    const uMap = new Map(users.map((u) => [String(u._id), u]));

    items.push({
      id: String(msg._id),
      conversationId: String(msg.conversationId),
      reportStatus: msg.reportStatus,
      senderName: uMap.get(String(msg.senderId))?.name || 'User',
      senderRole: uMap.get(String(msg.senderId))?.role || '',
      deleted: Boolean(msg.deleted),
      text: msg.deleted ? msg.deletedTextBackup || '' : msg.text || '',
      reports: (msg.reports || []).map((r) => ({
        reporterId: String(r.reporterId),
        reporterName: uMap.get(String(r.reporterId))?.name || 'User',
        reason: r.reason,
        at: r.at,
      })),
      context: contextDocs.map((c) => ({
        id: String(c._id),
        isTarget: String(c._id) === String(msg._id),
        senderName: uMap.get(String(c.senderId))?.name || 'User',
        senderRole: uMap.get(String(c.senderId))?.role || '',
        deleted: Boolean(c.deleted),
        text: c.deleted ? c.deletedTextBackup || '' : c.text || '',
        createdAt: c.createdAt,
      })),
    });
  }
  return items;
}

export async function resolveReportedMessage({ actor, messageId, action }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only administrators can close message reports.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const msg = await Message.findById(messageId).select('+deletedTextBackup +deletedFileBackup').lean();
  if (!msg) throw new AppError('Reported message not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const now = getNow();
  if (action === 'delete') {
    await Message.updateOne(
      { _id: msg._id },
      {
        $set: {
          deleted: true,
          deletedTextBackup: msg.deleted ? msg.deletedTextBackup : msg.text || '',
          deletedFileBackup: msg.deleted ? msg.deletedFileBackup : msg.file || null,
          deletedBy: actor._id,
          deletedAt: now,
          text: '',
          file: null,
          reportStatus: 'actioned',
          reviewedBy: actor._id,
          reviewedAt: now,
        },
      }
    );
  } else {
    await Message.updateOne(
      { _id: msg._id },
      { $set: { reportStatus: 'dismissed', reviewedBy: actor._id, reviewedAt: now } }
    );
  }
  await recordActivity({
    actorId: actor._id,
    action: `chat_report.${action}`,
    entity: 'messages',
    entityId: msg._id,
    after: { reportStatus: action === 'delete' ? 'actioned' : 'dismissed' },
  });
  return { id: String(msg._id), reportStatus: action === 'delete' ? 'actioned' : 'dismissed' };
}

export async function getChatMessageFileUrl({ conversationId, messageId, actor }) {
  const { conv, visibleSince } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const msg = await Message.findOne({ _id: messageId, conversationId: conv._id }).lean();
  if (!msg || msg.deleted || !msg.file?.publicId) {
    throw new AppError('File not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (visibleSince && msg.createdAt < visibleSince) {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  return getExpiringStudyDownloadUrl(msg.file, { attachment: true });
}
