import { Notification } from '../models/Notification.js';
import { sendEmail } from '../utils/email.js';

/**
 * Creates an in-app notification safely (idempotent when dedupeKey matches).
 * Notification UI arrives in Section 6.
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
