import { Conversation } from '../models/Conversation.js';
import { Lecture } from '../models/Lecture.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { getIO } from '../sockets/index.js';
import { assertLiveAccess, getActualTeacherId } from './liveClass.service.js';

const RATE_WINDOW_MS = 10_000;
const RATE_MAX_MESSAGES = 5;
const rateBuckets = new Map(); // userId -> number[] timestamps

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

async function resolveConversationAccess(conversationId, actor, { allowEnded = true } = {}) {
  const conv = await Conversation.findById(conversationId).lean();
  if (!conv) {
    throw new AppError('Conversation not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (conv.kind === 'lecture') {
    const lecture = await Lecture.findById(conv.lectureId).lean();
    const perms = await assertLiveAccess(lecture, actor, { allowEnded });
    return { conv, lecture, perms };
  }
  // Batch / direct chats come in Section 6; enforce membership for safety.
  if (actor.role !== 'admin' && !(conv.memberIds || []).map(String).includes(String(actor._id))) {
    throw new AppError('Access denied.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  return { conv, lecture: null, perms: { isAdmin: actor.role === 'admin', isTeacher: actor.role === 'teacher', isStudent: actor.role === 'student' } };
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
    deleted: Boolean(m.deleted),
    createdAt: m.createdAt,
  };
}

export async function listConversationMessages({ conversationId, query, actor }) {
  const { conv } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 50, maxLimit: 100 });

  const filter = { conversationId: conv._id };
  const [total, items] = await Promise.all([
    Message.countDocuments(filter),
    Message.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
  ]);

  const senderIds = [...new Set(items.map((m) => String(m.senderId)))];
  const senders = senderIds.length
    ? await User.find({ _id: { $in: senderIds } }).select('name role').lean()
    : [];
  const senderMap = new Map(senders.map((u) => [String(u._id), u]));

  return {
    items: items.map((m) => serializeMessage(m, senderMap)),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function sendConversationMessage({ conversationId, text, actor }) {
  const { conv, lecture, perms } = await resolveConversationAccess(conversationId, actor, {
    allowEnded: false,
  });

  if (conv.kind === 'lecture') {
    if (lecture.status !== 'live') {
      throw new AppError('Class chat is closed.', {
        statusCode: 400,
        code: 'CHAT_CLOSED',
      });
    }
    if (lecture.chatDisabled && perms.isStudent) {
      throw new AppError('Chat is disabled by the teacher.', {
        statusCode: 403,
        code: 'CHAT_DISABLED',
      });
    }
  }

  const clean = String(text || '').trim();
  if (!clean || clean.length > 1000) {
    throw new AppError('Message must be between 1 and 1000 characters.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  enforceChatRateLimit(actor._id);

  const created = await Message.create({
    conversationId: conv._id,
    senderId: actor._id,
    text: clean,
    deleted: false,
  });
  await Conversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: created.createdAt } });

  const senderMap = new Map([[String(actor._id), { name: actor.name, role: actor.role }]]);
  const serialized = serializeMessage(created.toObject(), senderMap);

  const io = getIO();
  if (io && conv.kind === 'lecture' && lecture) {
    io.to(`lecture:${String(lecture._id)}`).emit('chat:message', serialized);
  }

  return serialized;
}

export async function deleteConversationMessage({ conversationId, messageId, actor }) {
  const { conv, lecture } = await resolveConversationAccess(conversationId, actor, { allowEnded: true });
  const isAdmin = actor.role === 'admin';
  const isActualTeacher =
    conv.kind === 'lecture' &&
    lecture &&
    actor.role === 'teacher' &&
    String(actor._id) === getActualTeacherId(lecture);

  if (!isAdmin && !isActualTeacher) {
    throw new AppError('Only the teacher or admin can delete chat messages.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const updated = await Message.findOneAndUpdate(
    { _id: messageId, conversationId: conv._id },
    { $set: { deleted: true, text: '' } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Message not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const io = getIO();
  if (io && conv.kind === 'lecture' && lecture) {
    io.to(`lecture:${String(lecture._id)}`).emit('chat:message_deleted', {
      conversationId: String(conv._id),
      messageId: String(updated._id),
    });
  }

  return { id: String(updated._id), deleted: true };
}
