import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { getEnv } from '../config/env.js';
import { Lecture } from '../models/Lecture.js';
import { User } from '../models/User.js';

let ioInstance = null;

export function initSocket(httpServer, { clientUrl }) {
  const allowedOrigins = String(clientUrl || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  ioInstance = new Server(httpServer, {
    cors: {
      origin: allowedOrigins.length
        ? allowedOrigins
        : process.env.NODE_ENV === 'production'
          ? false
          : true,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // Authenticate every Socket.IO connection with JWT + active status + tokenVersion.
  ioInstance.use(async (socket, next) => {
    try {
      const rawAuth = socket.handshake.auth?.token || socket.handshake.headers?.authorization || '';
      const token = String(rawAuth).replace(/^Bearer\s+/i, '').trim();
      if (!token) return next(new Error('AUTH_REQUIRED'));

      const env = getEnv();
      const decoded = jwt.verify(token, env.JWT_SECRET);
      const userId = decoded?.sub || decoded?.userId || decoded?.id;
      if (!userId) return next(new Error('AUTH_INVALID'));

      const user = await User.findById(userId)
        .select('_id name role status tokenVersion mustChangePassword')
        .lean();
      if (!user || user.status !== 'active') return next(new Error('AUTH_INACTIVE'));
      if ((user.tokenVersion ?? 0) !== (decoded.tv ?? decoded.tokenVersion ?? 0)) {
        return next(new Error('AUTH_REVOKED'));
      }
      if (user.mustChangePassword) return next(new Error('MUST_CHANGE_PASSWORD'));

      socket.data.user = user;
      return next();
    } catch {
      return next(new Error('AUTH_INVALID'));
    }
  });

  ioInstance.on('connection', (socket) => {
    const user = socket.data.user;
    if (user?._id) {
      socket.join(`user:${String(user._id)}`);
    }

    socket.on('class:join', async ({ lectureId } = {}, ack) => {
      try {
        if (user?.role === 'accountant') {
          return ack?.({ ok: false, error: 'FORBIDDEN', message: 'Access denied' });
        }
        if (!lectureId || !/^[0-9a-fA-F]{24}$/.test(String(lectureId))) {
          return ack?.({ ok: false, error: 'INVALID_LECTURE_ID' });
        }
        // Dynamic import avoids circular dependency with liveClass.service.js.
        const { assertLiveAccess } = await import('../services/liveClass.service.js');
        const lecture = await Lecture.findById(lectureId).lean();
        await assertLiveAccess(lecture, user, { allowEnded: true });
        await socket.join(`lecture:${String(lecture._id)}`);
        return ack?.({ ok: true, lectureId: String(lecture._id) });
      } catch (err) {
        return ack?.({ ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Access denied' });
      }
    });

    socket.on('class:leave', async ({ lectureId } = {}) => {
      if (lectureId) {
        await socket.leave(`lecture:${String(lectureId)}`);
      }
    });

    socket.on('chat:join', async ({ conversationId } = {}, ack) => {
      try {
        if (user?.role === 'accountant') {
          return ack?.({ ok: false, error: 'FORBIDDEN', message: 'Access denied' });
        }
        if (!conversationId || !/^[0-9a-fA-F]{24}$/.test(String(conversationId))) {
          return ack?.({ ok: false, error: 'INVALID_CONVERSATION_ID' });
        }
        const { resolveConversationAccess } = await import('../services/chat.service.js');
        await resolveConversationAccess(conversationId, user, { allowEnded: true });
        await socket.join(`conv:${String(conversationId)}`);
        return ack?.({ ok: true, conversationId: String(conversationId) });
      } catch (err) {
        return ack?.({ ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Access denied' });
      }
    });

    socket.on('chat:leave', async ({ conversationId } = {}) => {
      if (conversationId) {
        await socket.leave(`conv:${String(conversationId)}`);
      }
    });

    socket.on('chat:send', async ({ conversationId, text } = {}, ack) => {
      try {
        if (user?.role === 'accountant') {
          return ack?.({ ok: false, error: 'FORBIDDEN', message: 'Access denied' });
        }
        const { sendConversationMessage } = await import('../services/chat.service.js');
        const message = await sendConversationMessage({ conversationId, text, actor: user });
        return ack?.({ ok: true, message });
      } catch (err) {
        return ack?.({
          ok: false,
          error: err?.code || 'CHAT_ERROR',
          message: err?.message || 'Could not send message',
        });
      }
    });

    socket.on('disconnect', () => {
      // Presence is measured strictly via LiveKit RoomServiceClient, never raw socket disconnect.
    });
  });

  return ioInstance;
}

export function getIO() {
  return ioInstance;
}
