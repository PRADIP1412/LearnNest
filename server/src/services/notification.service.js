import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { getNow } from '../utils/clock.js';
import { getIO } from '../sockets/index.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import {
  mapNotificationTypeToCategory,
  sendCentralEmail,
  userAllowsEmailCategory,
} from './email.service.js';

function serializeNotification(n) {
  return {
    id: String(n._id),
    type: n.type,
    category: mapNotificationTypeToCategory(n.type),
    title: n.title,
    body: n.body || '',
    link: n.link || '',
    readAt: n.readAt || null,
    emailedAt: n.emailedAt || null,
    createdAt: n.createdAt,
  };
}

export async function getUnreadNotificationCount(userId) {
  return Notification.countDocuments({
    userId,
    readAt: null,
    type: { $not: /^email_only:/ },
  });
}

async function emitNotificationNew(userId, notificationDoc) {
  try {
    const io = getIO();
    if (!io || !userId) return;
    const unreadCount = await getUnreadNotificationCount(userId);
    io.to(`user:${String(userId)}`).emit('notification:new', {
      notification: serializeNotification(notificationDoc),
      unreadCount,
    });
  } catch {
    // Socket emit failure never breaks notification creation.
  }
}

/**
 * Creates an in-app notification safely (idempotent when dedupeKey matches).
 * Emits Socket.IO `notification:new` for real-time bell updates.
 * Routes optional email through the single central email sender.
 */
export async function createNotification({
  userId,
  type,
  title,
  body = '',
  link = '',
  dedupeKey,
  sendEmailTo,
  emailSubject,
  emailHtml,
  emailText,
  emailCategory,
  emailUser,
  session,
}) {
  const doc = {
    userId,
    type,
    title,
    body,
    link,
    dedupeKey: dedupeKey || undefined,
  };

  let created;
  try {
    if (session) {
      [created] = await Notification.create([doc], { session });
    } else {
      created = await Notification.create(doc);
    }
  } catch (err) {
    if (err?.code === 11000 && dedupeKey) {
      return { created: false, duplicate: true, emailed: false, emailSkipped: false, notification: null };
    }
    throw err;
  }

  let emailed = false;
  let emailSkipped = false;
  let emailReason = null;

  if (!session && !String(type || '').startsWith('email_only:')) {
    await emitNotificationNew(userId, created);
  }

  if (sendEmailTo && !session) {
    const res = await sendCentralEmail({
      to: sendEmailTo,
      subject: emailSubject || title,
      html: emailHtml || `<p>${body || title}</p>`,
      text: emailText || body || title,
      category: emailCategory || mapNotificationTypeToCategory(type),
      user: emailUser || undefined,
      dedupeKey: dedupeKey ? `notif:${dedupeKey}` : null,
    });
    if (res?.sent) {
      emailed = true;
      await Notification.updateOne(
        { _id: created._id },
        { $set: { emailedAt: getNow() } }
      );
    } else if (res?.skipped) {
      emailSkipped = true;
      emailReason = res.reason || 'skipped';
    } else {
      emailReason = res?.reason || 'failed';
    }
  }

  return {
    created: true,
    duplicate: false,
    emailed,
    emailSkipped,
    emailReason,
    notification: created,
  };
}

/**
 * Sends a notification to a user respecting `notificationPrefs.inApp`,
 * `notificationPrefs.email`, and per-category preferences via central email sender.
 * Never throws on email failure and never duplicates on repeat calls.
 */
export async function notifyUserWithPrefs({
  userId,
  user = null,
  type,
  title,
  body = '',
  link = '',
  dedupeKey,
  sendEmail = true,
  emailCategory = null,
  emailHtml = null,
}) {
  const target =
    user ||
    (await User.findById(userId)
      .select('_id email name notificationPrefs')
      .lean());
  if (!target) {
    return { created: false, skipped: true, emailed: false, emailSkipped: true, emailReason: 'no_user' };
  }

  const category = emailCategory || mapNotificationTypeToCategory(type);
  const wantsInApp = target.notificationPrefs?.inApp !== false;
  const wantsEmail = Boolean(sendEmail) && userAllowsEmailCategory(target, category);

  if (!wantsInApp && !wantsEmail) {
    return {
      created: false,
      skipped: true,
      emailed: false,
      emailSkipped: Boolean(sendEmail),
      emailReason: 'preference_disabled',
    };
  }

  if (wantsInApp) {
    const res = await createNotification({
      userId: target._id,
      type,
      title,
      body,
      link,
      dedupeKey,
      sendEmailTo: wantsEmail ? target.email : undefined,
      emailSubject: title,
      emailText: body || title,
      emailHtml: emailHtml || undefined,
      emailCategory: category,
      emailUser: target,
    });
    if (sendEmail && !wantsEmail) {
      return { ...res, emailSkipped: true, emailReason: target.email ? 'preference_disabled' : 'no_email' };
    }
    return res;
  }

  // Email-only preference: store a hidden dedupe marker so repeat calls never email twice.
  try {
    await Notification.create({
      userId: target._id,
      type: `email_only:${type}`,
      title,
      body: '',
      readAt: getNow(),
      dedupeKey: dedupeKey || undefined,
    });
  } catch (err) {
    if (err?.code === 11000 && dedupeKey) {
      return { created: false, duplicate: true, emailed: false, emailSkipped: true, emailReason: 'duplicate', notification: null };
    }
    throw err;
  }

  const mailRes = await sendCentralEmail({
    to: target.email,
    subject: title,
    text: body || title,
    html: emailHtml || `<p>${body || title}</p>`,
    category,
    user: target,
    dedupeKey: dedupeKey ? `notif:${dedupeKey}` : null,
  });

  return {
    created: true,
    duplicate: false,
    emailed: Boolean(mailRes?.sent),
    emailSkipped: Boolean(mailRes?.skipped),
    emailReason: mailRes?.reason || null,
  };
}

export async function listUserNotifications({ userId, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 50 });
  const filter = {
    userId,
    type: { $not: /^email_only:/ },
  };
  if (query.unreadOnly === 'true' || query.unreadOnly === true) {
    filter.readAt = null;
  }

  const [total, items, unreadCount] = await Promise.all([
    Notification.countDocuments(filter),
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    getUnreadNotificationCount(userId),
  ]);

  return {
    items: items.map(serializeNotification),
    meta: { ...buildPaginationMeta({ page, limit, total }), unreadCount },
  };
}

export async function markNotificationRead({ userId, notificationId }) {
  const now = getNow();
  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, userId, type: { $not: /^email_only:/ } },
    { $set: { readAt: now } },
    { returnDocument: 'after' }
  ).lean();
  const unreadCount = await getUnreadNotificationCount(userId);
  return {
    notification: updated ? serializeNotification(updated) : null,
    unreadCount,
  };
}

export async function markAllNotificationsRead({ userId, ids = [] }) {
  const now = getNow();
  const filter = {
    userId,
    readAt: null,
    type: { $not: /^email_only:/ },
  };
  if (Array.isArray(ids) && ids.length > 0) {
    filter._id = { $in: ids };
  }
  const res = await Notification.updateMany(filter, { $set: { readAt: now } });
  const unreadCount = await getUnreadNotificationCount(userId);
  return { markedCount: res.modifiedCount || 0, unreadCount };
}
