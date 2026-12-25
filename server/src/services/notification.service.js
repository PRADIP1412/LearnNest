import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { sendEmail } from '../utils/email.js';

/**
 * Creates an in-app notification safely (idempotent when dedupeKey matches).
 * Respects user notificationPrefs (email / inApp). Failed emails never throw.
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
      return { created: false, duplicate: true, notification: null };
    }
    throw err;
  }

  if (sendEmailTo && !session) {
    const res = await sendEmail({
      to: sendEmailTo,
      subject: emailSubject || title,
      html: emailHtml || `<p>${body || title}</p>`,
      text: emailText || body || title,
    });
    if (res.sent) {
      await Notification.updateOne(
        { _id: created._id },
        { $set: { emailedAt: new Date() } }
      );
    }
  }

  return { created: true, duplicate: false, notification: created };
}

/**
 * Sends a notification to a user respecting `notificationPrefs.inApp` and
 * `notificationPrefs.email`, with idempotent `dedupeKey`.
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
}) {
  const target =
    user ||
    (await User.findById(userId)
      .select('_id email name notificationPrefs')
      .lean());
  if (!target) return { created: false, skipped: true };

  const wantsInApp = target.notificationPrefs?.inApp !== false;
  const wantsEmail = target.notificationPrefs?.email !== false && Boolean(target.email);

  if (!wantsInApp && !wantsEmail) {
    return { created: false, skipped: true };
  }

  if (wantsInApp) {
    return createNotification({
      userId: target._id,
      type,
      title,
      body,
      link,
      dedupeKey,
      sendEmailTo: wantsEmail ? target.email : undefined,
      emailSubject: title,
      emailText: body || title,
    });
  }

  // Email-only preference: still track dedupeKey in Notification with readAt pre-set?
  // Better: skip creating visible in-app row, OR send email only if no dedupe marker exists.
  // We store a lightweight dedupe record with `type: 'email_only:' + type` so running twice
  // never emails twice without showing in the user's in-app inbox.
  try {
    await Notification.create({
      userId: target._id,
      type: `email_only:${type}`,
      title,
      body: '',
      readAt: new Date(),
      dedupeKey: dedupeKey || undefined,
    });
  } catch (err) {
    if (err?.code === 11000 && dedupeKey) {
      return { created: false, duplicate: true, notification: null };
    }
    throw err;
  }

  const res = await sendEmail({
    to: target.email,
    subject: title,
    text: body || title,
    html: `<p>${body || title}</p>`,
  });
  return { created: true, duplicate: false, emailed: Boolean(res?.sent) };
}
