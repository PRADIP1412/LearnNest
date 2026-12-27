import { Invoice } from '../models/Invoice.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { Counter } from '../models/Counter.js';
import { addDaysIST, getNow, getTodayIST } from '../utils/clock.js';
import { formatINR } from '../utils/money.js';
import { sendCentralEmail, userAllowsEmailCategory } from './email.service.js';
import { computeInvoiceState } from './fee.service.js';

export const DEFAULT_DAILY_REMINDER_EMAIL_CAP = 50;

/**
 * Reserves one daily reminder email slot atomically in `counters`.
 * Returns true if under cap, false if daily cap has been reached.
 */
async function tryReserveDailyEmailSlot(todayIST, cap = DEFAULT_DAILY_REMINDER_EMAIL_CAP) {
  const key = `fee_reminder_emails:${todayIST}`;
  const doc = await Counter.findOneAndUpdate(
    {
      key,
      $or: [{ value: { $lt: cap } }, { value: { $exists: false } }],
    },
    {
      $inc: { value: 1 },
      $setOnInsert: { expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean().catch((err) => {
    // When cap is reached, upsert fails with E11000 because existing doc fails value < cap.
    if (err?.code === 11000) return null;
    throw err;
  });
  return Boolean(doc);
}

/**
 * Runs fee reminders:
 *  - Stage `upcoming_3d`: anything due within the next 3 days (today <= dueDate <= today + 3) — Addition #5!
 *  - Stage `overdue`: anything with dueDate < today and totalDue > 0
 *  - Dedupe: no repeat reminder for same (invoiceId, stage, userId) within 7 days.
 *  - Respects `notificationPrefs.inApp` and `notificationPrefs.email`.
 *  - Daily email cap tracked in `counters`.
 *  - Per-item error isolation: one failure never stops the batch.
 */
export async function runFeeReminders({
  stage = 'all', // 'all' | 'upcoming_3d' | 'overdue'
  dryRun = false,
  dailyEmailCap = DEFAULT_DAILY_REMINDER_EMAIL_CAP,
} = {}) {
  const todayIST = getTodayIST();
  const in3DaysIST = addDaysIST(todayIST, 3);
  const sevenDaysAgo = new Date(getNow().getTime() - 7 * 24 * 60 * 60 * 1000);

  const report = {
    todayIST,
    upcomingFound: 0,
    overdueFound: 0,
    sentInApp: 0,
    sentEmail: 0,
    skippedRecent: 0,
    skippedPreference: 0,
    skippedDailyCap: 0,
    skippedNoEmail: 0,
    failed: 0,
  };

  const openInvoices = await Invoice.find({
    status: { $in: ['pending', 'partial'] },
    dueDate: { $lte: in3DaysIST },
  })
    .sort({ dueDate: 1, instalmentNo: 1 })
    .lean();

  const targets = [];
  for (const inv of openInvoices) {
    const state = computeInvoiceState(inv, todayIST);
    if (state.totalDue <= 0) continue;

    if (inv.dueDate < todayIST && (stage === 'all' || stage === 'overdue')) {
      report.overdueFound += 1;
      targets.push({ inv, state, reminderStage: 'overdue' });
    } else if (
      inv.dueDate >= todayIST &&
      inv.dueDate <= in3DaysIST &&
      (stage === 'all' || stage === 'upcoming_3d')
    ) {
      report.upcomingFound += 1;
      targets.push({ inv, state, reminderStage: 'upcoming_3d' });
    }
  }

  if (!targets.length) return report;

  const studentIds = [...new Set(targets.map((t) => String(t.inv.studentId)))];
  const students = await User.find({ _id: { $in: studentIds }, role: 'student' })
    .select('_id name email status notificationPrefs studentProfile.parentIds')
    .lean();
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  const parentIds = [
    ...new Set(
      students.flatMap((s) => (s.studentProfile?.parentIds || []).map(String))
    ),
  ];
  const parents = parentIds.length
    ? await User.find({ _id: { $in: parentIds }, role: 'parent', status: 'active' })
        .select('_id name email notificationPrefs')
        .lean()
    : [];
  const parentMap = new Map(parents.map((p) => [String(p._id), p]));

  for (const { inv, state, reminderStage } of targets) {
    const student = studentMap.get(String(inv.studentId));
    if (!student) continue;

    const recipients = [];
    if (student.status === 'active') recipients.push({ user: student, link: '/student/fees' });
    for (const pid of student.studentProfile?.parentIds || []) {
      const p = parentMap.get(String(pid));
      if (p) recipients.push({ user: p, link: '/parent/fees' });
    }

    const notifType = `fee_reminder:${reminderStage}:${inv._id}`;
    const markerType = `email_only:${notifType}`;
    const title =
      reminderStage === 'overdue'
        ? `Fee overdue: ${inv.label || `Instalment #${inv.instalmentNo}`}`
        : `Fee due soon: ${inv.label || `Instalment #${inv.instalmentNo}`}`;
    const body =
      reminderStage === 'overdue'
        ? `${student.name}: ${formatINR(state.totalDue)} (incl. ${formatINR(state.fineDue)} fine) was due on ${inv.dueDate}.`
        : `${student.name}: ${formatINR(state.totalDue)} is due on ${inv.dueDate}.`;

    for (const { user, link } of recipients) {
      try {
        // 7-day deduplication per (invoice, stage, user)
        const recent = await Notification.exists({
          userId: user._id,
          type: { $in: [notifType, markerType] },
          createdAt: { $gte: sevenDaysAgo },
        });
        if (recent) {
          report.skippedRecent += 1;
          continue;
        }

        const wantsInApp = user.notificationPrefs?.inApp !== false;
        const wantsEmail = userAllowsEmailCategory(user, 'fees');

        if (!wantsInApp && !wantsEmail) {
          report.skippedPreference += 1;
          continue;
        }

        if (dryRun) {
          if (wantsInApp) report.sentInApp += 1;
          if (wantsEmail && user.email) report.sentEmail += 1;
          continue;
        }

        let createdNotifId = null;
        if (wantsInApp) {
          const created = await Notification.create({
            userId: user._id,
            type: notifType,
            title,
            body,
            link,
          });
          createdNotifId = created._id;
          report.sentInApp += 1;
        } else {
          // Marker row so email-only users still get 7-day dedupe!
          await Notification.create({
            userId: user._id,
            type: markerType,
            title,
            body: '',
            readAt: new Date(),
          });
        }

        if (!wantsEmail) {
          report.skippedPreference += 1;
          continue;
        }
        if (!user.email) {
          report.skippedNoEmail += 1;
          continue;
        }

        const slotOk = await tryReserveDailyEmailSlot(todayIST, dailyEmailCap);
        if (!slotOk) {
          report.skippedDailyCap += 1;
          continue;
        }

        const mailRes = await sendCentralEmail({
          to: user.email,
          subject: title,
          text: body,
          html: `<p>${body}</p>`,
          category: 'fees',
          user,
          dedupeKey: `fee_rem:${reminderStage}:${inv._id}:${user._id}:${todayIST}`,
        });
        if (mailRes?.sent) {
          report.sentEmail += 1;
          if (createdNotifId) {
            await Notification.updateOne(
              { _id: createdNotifId },
              { $set: { emailedAt: getNow() } }
            );
          }
        } else if (mailRes?.reason === 'daily_cap_reached') {
          report.skippedDailyCap += 1;
        } else if (mailRes?.reason === 'preference_disabled') {
          report.skippedPreference += 1;
        } else {
          report.failed += 1;
        }
      } catch {
        report.failed += 1;
      }
    }
  }

  return report;
}
