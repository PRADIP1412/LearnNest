import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Event } from '../models/Event.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import {
  addDaysIST,
  formatMinutes12h,
  getISTDayOfWeek,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../utils/clock.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  checkSpecificLectureClashes,
  checkTeacherAvailabilityWarning,
  findApprovedLeaveForTeacherOnDate,
  findBlockingEventForDate,
  lockTeachersForSchedule,
  notifyStudentsAndParentsForLecture,
} from './schedule.service.js';

/**
 * Projects ALL classes affected by a teacher's date range [fromDate, toDate],
 * combining already-materialized non-cancelled lectures AND un-materialized future slots.
 */
export async function getAffectedClassesForTeacherRange({ teacherId, fromDate, toDate }) {
  const tid = new mongoose.Types.ObjectId(teacherId);
  const [batches, existingLectures, blockingEvents, subjects] = await Promise.all([
    Batch.find({ status: 'active', 'teaching.teacherId': tid })
      .select('_id name academicYear startDate endDate teaching slots')
      .lean(),
    Lecture.find({
      kind: { $ne: 'video' },
      date: { $gte: fromDate, $lte: toDate },
      status: { $ne: 'cancelled' },
      $or: [{ teacherId: tid }, { substituteTeacherId: tid }],
    })
      .select('_id batchId subjectId teacherId substituteTeacherId slotId isExtra date startMin endMin startAt endAt status coverageLogged attendanceMarked')
      .sort({ date: 1, startMin: 1 })
      .lean(),
    Event.find({
      blocksClasses: true,
      fromDate: { $lte: toDate },
      toDate: { $gte: fromDate },
    })
      .select('_id title blocksClasses fromDate toDate batchIds')
      .lean(),
    Subject.find({}).select('_id name').lean(),
  ]);

  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s.name]));

  // Also grab any batch names from substitute lectures outside teacher's teaching list.
  const missingBatchIds = [
    ...new Set(
      existingLectures
        .map((l) => String(l.batchId))
        .filter((bid) => !batchMap.has(bid))
    ),
  ];
  if (missingBatchIds.length > 0) {
    const extraBatches = await Batch.find({ _id: { $in: missingBatchIds } })
      .select('_id name academicYear')
      .lean();
    for (const eb of extraBatches) batchMap.set(String(eb._id), eb);
  }

  // Track materialized slot keys (including cancelled ones so we never project cancelled slots!).
  const materializedSlotDocs = await Lecture.find({
    date: { $gte: fromDate, $lte: toDate },
    slotId: { $type: 'objectId' },
  })
    .select('slotId date')
    .lean();
  const seenSlotKeys = new Set(
    materializedSlotDocs.map((l) => `${String(l.slotId)}:${l.date}`)
  );

  const items = [];

  for (const lec of existingLectures) {
    const actualTeacher = String(lec.substituteTeacherId || lec.teacherId);
    if (actualTeacher !== String(teacherId)) continue;
    const b = batchMap.get(String(lec.batchId));
    items.push({
      kind: 'materialized',
      lectureId: String(lec._id),
      batchId: String(lec.batchId),
      batchName: b?.name || '',
      subjectId: String(lec.subjectId),
      subjectName: subjectMap.get(String(lec.subjectId)) || '',
      slotId: lec.slotId ? String(lec.slotId) : null,
      date: lec.date,
      startMin: lec.startMin,
      endMin: lec.endMin,
      isExtra: Boolean(lec.isExtra),
      coverageLogged: Boolean(lec.coverageLogged),
      isSubstituteDuty: Boolean(lec.substituteTeacherId && String(lec.substituteTeacherId) === String(teacherId)),
    });
  }

  let cursor = fromDate;
  for (let guard = 0; cursor <= toDate && guard < 120; guard += 1) {
    const dow = getISTDayOfWeek(cursor);
    for (const b of batches) {
      if (b.startDate && cursor < b.startDate) continue;
      if (b.endDate && cursor > b.endDate) continue;
      if (findBlockingEventForDate(blockingEvents, b._id, cursor)) continue;

      const teachingMap = new Map(
        (b.teaching || []).map((t) => [String(t.subjectId), String(t.teacherId)])
      );
      for (const slot of b.slots || []) {
        if (slot.day !== dow) continue;
        if (cursor < slot.validFrom) continue;
        if (slot.validTo && cursor > slot.validTo) continue;
        if (teachingMap.get(String(slot.subjectId)) !== String(teacherId)) continue;
        const key = `${String(slot._id)}:${cursor}`;
        if (seenSlotKeys.has(key)) continue;
        seenSlotKeys.add(key);

        items.push({
          kind: 'projected',
          lectureId: null,
          batchId: String(b._id),
          batchName: b.name,
          subjectId: String(slot.subjectId),
          subjectName: subjectMap.get(String(slot.subjectId)) || '',
          slotId: String(slot._id),
          date: cursor,
          startMin: slot.startMin,
          endMin: slot.endMin,
          isExtra: false,
          coverageLogged: false,
          isSubstituteDuty: false,
        });
      }
    }
    cursor = addDaysIST(cursor, 1);
  }

  return items.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
}

/**
 * Dynamic "needs cover" list (never stored!).
 * Separates:
 *  - `needsCover`: classes NOT yet started where the actual teacher (primary or assigned substitute) is on approved leave.
 *  - `startedUnloggedDuringLeave`: classes already started, unlogged, during approved leave (admin records who took it or cancels).
 */
export async function getNeedsCoverList({ fromDate, toDate } = {}) {
  const now = getNow();
  const todayIST = getTodayIST();
  const startRange = fromDate || todayIST;
  const endRange = toDate || addDaysIST(todayIST, 30);

  const leaves = await TeacherLeave.find({
    status: 'approved',
    fromDate: { $lte: endRange },
    toDate: { $gte: startRange },
  })
    .select('_id teacherId fromDate toDate')
    .lean();

  if (!leaves.length) {
    return { needsCover: [], startedUnloggedDuringLeave: [] };
  }

  const leaveTeacherIds = [...new Set(leaves.map((l) => String(l.teacherId)))];
  const teachers = await User.find({ _id: { $in: leaveTeacherIds } })
    .select('_id name username')
    .lean();
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));

  const needsCover = [];
  const startedUnloggedDuringLeave = [];
  const seenKey = new Set();

  for (const leave of leaves) {
    const effFrom = leave.fromDate > startRange ? leave.fromDate : startRange;
    const effTo = leave.toDate < endRange ? leave.toDate : endRange;
    const affected = await getAffectedClassesForTeacherRange({
      teacherId: leave.teacherId,
      fromDate: effFrom,
      toDate: effTo,
    });

    for (const item of affected) {
      if (item.coverageLogged || item.attendanceMarked) continue;
      const dedupe = item.lectureId
        ? `lec:${item.lectureId}`
        : `slot:${item.slotId}:${item.date}`;
      if (seenKey.has(dedupe)) continue;
      seenKey.add(dedupe);

      const startAt = istMinutesToUTC(item.date, item.startMin);
      const tInfo = teacherMap.get(String(leave.teacherId));
      const row = {
        ...item,
        leaveId: String(leave._id),
        absentTeacherId: String(leave.teacherId),
        absentTeacherName: tInfo?.name || '',
        reasonFlag: item.isSubstituteDuty
          ? 'Assigned substitute is on approved leave'
          : 'Teacher is on approved leave',
        startAt,
      };

      if (startAt > now) {
        needsCover.push(row);
      } else {
        startedUnloggedDuringLeave.push(row);
      }
    }
  }

  needsCover.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
  startedUnloggedDuringLeave.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);

  return { needsCover, startedUnloggedDuringLeave };
}

/**
 * Ensures an un-materialized future slot lecture exists so cover actions can operate on a real Lecture _id.
 */
async function materializeSingleSlotLecture({ batchId, slotId, date, session }) {
  const existingQ = Lecture.findOne({ slotId, date }).lean();
  if (session) existingQ.session(session);
  const existing = await existingQ;
  if (existing) return existing;

  const batchQ = Batch.findById(batchId).lean();
  if (session) batchQ.session(session);
  const batch = await batchQ;
  if (!batch || batch.status !== 'active') {
    throw new AppError('Batch not found or archived.', { statusCode: 400, code: 'BATCH_ARCHIVED' });
  }
  const slot = (batch.slots || []).find((s) => String(s._id) === String(slotId));
  if (!slot) {
    throw new AppError('Timetable slot not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const teach = (batch.teaching || []).find(
    (t) => String(t.subjectId) === String(slot.subjectId)
  );
  if (!teach) {
    throw new AppError('No teacher assigned for this subject.', {
      statusCode: 400,
      code: 'SUBJECT_NOT_ASSIGNED',
    });
  }

  const [created] = await Lecture.create(
    [
      {
        batchId: batch._id,
        subjectId: slot.subjectId,
        teacherId: teach.teacherId,
        slotId: slot._id,
        isExtra: false,
        date,
        startMin: slot.startMin,
        endMin: slot.endMin,
        startAt: istMinutesToUTC(date, slot.startMin),
        endAt: istMinutesToUTC(date, slot.endMin),
        status: 'scheduled',
      },
    ],
    session ? { session } : undefined
  );
  return created.toObject();
}

/**
 * Performs a single cover action inside a MongoDB transaction serialized via `scheduleLockSeq`:
 *  - `assign_substitute`: validates active, qualified, not self, not on leave, free (counting other subs!).
 *  - `remove_substitute`: clears substitute on unlogged class.
 *  - `cancel`: cancels class storing `cancelledByLeaveId` when linked to an approved leave.
 */
export async function applyCoverAction({
  actorId,
  lectureId = null,
  slotRef = null, // { batchId, slotId, date } for un-materialized future slots
  action, // 'assign_substitute' | 'remove_substitute' | 'cancel'
  substituteTeacherId = null,
  reason = '',
}) {
  const session = await mongoose.startSession();
  let updatedLecture = null;
  let prevSubId = null;
  let warnings = [];
  let leaveIdUsed = null;
  let versionAfter = 0;

  try {
    await session.withTransaction(async () => {
      let lec = lectureId
        ? await Lecture.findById(lectureId).session(session).lean()
        : await materializeSingleSlotLecture({ ...slotRef, session });

      if (!lec) {
        throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (lec.status === 'live') {
        throw new AppError('Cannot change substitute or cancel while a class is live.', {
          statusCode: 409,
          code: 'LECTURE_IS_LIVE',
        });
      }
      if (lec.coverageLogged || lec.attendanceMarked) {
        throw new AppError('Cannot change substitute or cancel via cover after topics or attendance are logged.', {
          statusCode: 400,
          code: 'LOGGED_LECTURE_CANNOT_CHANGE_SUBSTITUTE',
        });
      }

      prevSubId = lec.substituteTeacherId ? String(lec.substituteTeacherId) : null;

      // Serialize ALL involved teachers (primary, previous sub, candidate sub)!
      await lockTeachersForSchedule(
        [lec.teacherId, prevSubId, substituteTeacherId],
        session
      );

      // Re-read inside transaction after lock.
      lec = await Lecture.findById(lec._id).session(session).lean();
      if (lec.status === 'live') {
        throw new AppError('Cannot change substitute while a class is live.', {
          statusCode: 409,
          code: 'LECTURE_IS_LIVE',
        });
      }
      if (lec.coverageLogged || lec.attendanceMarked) {
        throw new AppError('Cannot change substitute on a class with logged topics or attendance.', {
          statusCode: 400,
          code: 'LOGGED_LECTURE_CANNOT_CHANGE_SUBSTITUTE',
        });
      }

      if (action === 'assign_substitute') {
        if (lec.status === 'cancelled') {
          throw new AppError('Cannot assign a substitute to a cancelled class.', {
            statusCode: 400,
            code: 'LECTURE_CANCELLED',
          });
        }
        if (!substituteTeacherId) {
          throw new AppError('Choose a substitute teacher.', {
            statusCode: 400,
            code: 'SUBSTITUTE_REQUIRED',
          });
        }
        if (String(substituteTeacherId) === String(lec.teacherId)) {
          throw new AppError('A teacher cannot substitute their own class.', {
            statusCode: 400,
            code: 'CANNOT_SELF_SUBSTITUTE',
          });
        }

        const sub = await User.findById(substituteTeacherId)
          .select('_id name email role status teacherProfile notificationPrefs')
          .session(session)
          .lean();
        if (!sub || sub.role !== 'teacher' || sub.status !== 'active') {
          throw new AppError('Substitute must be an active teacher account.', {
            statusCode: 400,
            code: 'INVALID_SUBSTITUTE',
          });
        }

        const qualifiedIds = (sub.teacherProfile?.subjectIds || []).map(String);
        if (!qualifiedIds.includes(String(lec.subjectId))) {
          throw new AppError(
            `${sub.name} is not qualified to teach this subject.`,
            { statusCode: 400, code: 'SUBSTITUTE_NOT_QUALIFIED' }
          );
        }

        const subLeave = await findApprovedLeaveForTeacherOnDate(sub._id, lec.date, { session });
        if (subLeave) {
          throw new AppError(
            `${sub.name} is on approved leave on ${lec.date}.`,
            { statusCode: 409, code: 'SUBSTITUTE_ON_LEAVE' }
          );
        }

        await checkSpecificLectureClashes({
          batchId: lec.batchId,
          teacherId: sub._id,
          date: lec.date,
          startMin: lec.startMin,
          endMin: lec.endMin,
          excludeLectureId: lec._id,
          excludeSlotId: lec.slotId || null,
          session,
        });

        const availWarning = checkTeacherAvailabilityWarning({
          teacher: sub,
          day: getISTDayOfWeek(lec.date),
          startMin: lec.startMin,
          endMin: lec.endMin,
        });
        if (availWarning) warnings.push(availWarning);

        // Idempotent: if same substitute is already assigned, return without bumping version or re-notifying!
        if (prevSubId === String(sub._id)) {
          updatedLecture = lec;
          versionAfter = lec.coverVersion ?? 0;
          return;
        }

        updatedLecture = await Lecture.findByIdAndUpdate(
          lec._id,
          {
            $set: { substituteTeacherId: sub._id },
            $inc: { coverVersion: 1 },
          },
          { returnDocument: 'after', session }
        ).lean();
        versionAfter = updatedLecture.coverVersion;

        await recordActivity({
          actorId,
          action: prevSubId ? 'lecture.substitute_replace' : 'lecture.substitute_assign',
          entity: 'lectures',
          entityId: lec._id,
          before: { substituteTeacherId: prevSubId },
          after: { substituteTeacherId: String(sub._id), coverVersion: versionAfter },
          session,
        });
      } else if (action === 'remove_substitute') {
        if (!prevSubId) {
          updatedLecture = lec;
          versionAfter = lec.coverVersion ?? 0;
          return;
        }
        updatedLecture = await Lecture.findByIdAndUpdate(
          lec._id,
          {
            $set: { substituteTeacherId: null },
            $inc: { coverVersion: 1 },
          },
          { returnDocument: 'after', session }
        ).lean();
        versionAfter = updatedLecture.coverVersion;

        await recordActivity({
          actorId,
          action: 'lecture.substitute_remove',
          entity: 'lectures',
          entityId: lec._id,
          before: { substituteTeacherId: prevSubId },
          after: { substituteTeacherId: null, coverVersion: versionAfter },
          session,
        });
      } else if (action === 'cancel') {
        // Track leave link if primary or sub teacher is on approved leave on lec.date.
        const leave = await findApprovedLeaveForTeacherOnDate(
          lec.substituteTeacherId || lec.teacherId,
          lec.date,
          { session }
        );
        leaveIdUsed = leave ? leave._id : null;

        updatedLecture = await Lecture.findByIdAndUpdate(
          lec._id,
          {
            $set: {
              status: 'cancelled',
              substituteTeacherId: null,
              cancelledByEventId: null,
              cancelledByLeaveId: leaveIdUsed,
              cancelReason: reason || 'Cancelled (teacher unavailable)',
            },
            $inc: { coverVersion: 1 },
          },
          { returnDocument: 'after', session }
        ).lean();
        versionAfter = updatedLecture.coverVersion;

        await recordActivity({
          actorId,
          action: 'lecture.cover_cancel',
          entity: 'lectures',
          entityId: lec._id,
          before: { status: lec.status, substituteTeacherId: prevSubId },
          after: { status: 'cancelled', cancelledByLeaveId: leaveIdUsed ? String(leaveIdUsed) : null },
          session,
        });
      } else {
        throw new AppError('Unsupported cover action.', { statusCode: 400, code: 'INVALID_ACTION' });
      }
    });
  } finally {
    await session.endSession();
  }

  // Send idempotent notifications & emails AFTER commit (never fails action on email error,
  // NEVER includes leave reason in messages to substitute, students, or parents!).
  if (updatedLecture && versionAfter > 0) {
    const [batch, subject, subUser] = await Promise.all([
      Batch.findById(updatedLecture.batchId).select('name').lean(),
      Subject.findById(updatedLecture.subjectId).select('name').lean(),
      updatedLecture.substituteTeacherId
        ? User.findById(updatedLecture.substituteTeacherId).select('_id name email notificationPrefs').lean()
        : null,
    ]);
    const label = `${subject?.name || 'Class'} (${batch?.name || 'Batch'}) on ${updatedLecture.date} ${formatMinutes12h(updatedLecture.startMin)}–${formatMinutes12h(updatedLecture.endMin)}`;
    const ver = versionAfter;

    if (action === 'assign_substitute' && subUser && prevSubId !== String(subUser._id)) {
      // Notify new substitute (NO leave reason!)
      await notifyUserWithPrefs({
        user: subUser,
        type: 'cover_assigned',
        title: `Cover duty assigned: ${subject?.name || 'Class'}`,
        body: `You have been assigned to cover ${label}.`,
        link: `/teacher/classes`,
        dedupeKey: `cover:${updatedLecture._id}:v${ver}:sub:${subUser._id}`,
      });
      // Notify primary teacher
      await notifyUserWithPrefs({
        userId: updatedLecture.teacherId,
        type: 'cover_assigned',
        title: `Substitute assigned: ${subject?.name || 'Class'}`,
        body: `${subUser.name} will cover ${label}.`,
        link: `/teacher/classes`,
        dedupeKey: `cover:${updatedLecture._id}:v${ver}:primary:${updatedLecture.teacherId}`,
      });
      // Notify replaced previous substitute
      if (prevSubId && prevSubId !== String(subUser._id)) {
        await notifyUserWithPrefs({
          userId: prevSubId,
          type: 'cover_removed',
          title: `Cover duty updated: ${subject?.name || 'Class'}`,
          body: `You are no longer assigned to cover ${label}.`,
          link: `/teacher/classes`,
          dedupeKey: `cover:${updatedLecture._id}:v${ver}:oldsub:${prevSubId}`,
        });
      }
      // Notify students & parents (name only, NO leave reason!)
      await notifyStudentsAndParentsForLecture({
        lecture: updatedLecture,
        type: 'class_substitute',
        title: `Substitute teacher for ${subject?.name || 'Class'}`,
        body: `${subUser.name} will take ${label}.`,
        dedupePrefix: `cover:${updatedLecture._id}:v${ver}:sp`,
      });
    } else if (action === 'remove_substitute' && prevSubId) {
      await notifyUserWithPrefs({
        userId: prevSubId,
        type: 'cover_removed',
        title: `Cover duty removed: ${subject?.name || 'Class'}`,
        body: `You have been removed from covering ${label}.`,
        link: `/teacher/classes`,
        dedupeKey: `cover:${updatedLecture._id}:v${ver}:rm:${prevSubId}`,
      });
      await notifyUserWithPrefs({
        userId: updatedLecture.teacherId,
        type: 'cover_removed',
        title: `Substitute removed: ${subject?.name || 'Class'}`,
        body: `The substitute was removed for ${label}.`,
        link: `/teacher/classes`,
        dedupeKey: `cover:${updatedLecture._id}:v${ver}:primary:${updatedLecture.teacherId}`,
      });
    } else if (action === 'cancel') {
      if (prevSubId) {
        await notifyUserWithPrefs({
          userId: prevSubId,
          type: 'class_cancelled',
          title: `Cover class cancelled: ${subject?.name || 'Class'}`,
          body: `${label} has been cancelled.`,
          link: `/teacher/classes`,
          dedupeKey: `cover:${updatedLecture._id}:v${ver}:cancel_sub:${prevSubId}`,
        });
      }
      await notifyUserWithPrefs({
        userId: updatedLecture.teacherId,
        type: 'class_cancelled',
        title: `Class cancelled: ${subject?.name || 'Class'}`,
        body: `${label} has been cancelled.`,
        link: `/teacher/classes`,
        dedupeKey: `cover:${updatedLecture._id}:v${ver}:cancel_primary:${updatedLecture.teacherId}`,
      });
      await notifyStudentsAndParentsForLecture({
        lecture: updatedLecture,
        type: 'class_cancelled',
        title: `Class cancelled: ${subject?.name || 'Class'}`,
        body: `${label} has been cancelled.`,
        dedupePrefix: `cover:${updatedLecture._id}:v${ver}:cancel_sp`,
      });
    }
  }

  if (action === 'assign_substitute' && updatedLecture?.substituteTeacherId) {
    const { handlePtmConflictOnLectureChange } = await import('./ptm.service.js');
    await handlePtmConflictOnLectureChange({
      teacherIds: [updatedLecture.substituteTeacherId],
      date: updatedLecture.date,
      startMin: updatedLecture.startMin,
      endMin: updatedLecture.endMin,
      kind: 'substitute',
      refId: updatedLecture._id,
      label: 'Substitute class',
      actorId,
    });
  }

  return {
    lecture: updatedLecture,
    warnings,
  };
}

/**
 * Bulk cover actions returning per-item results (one conflict never aborts valid items!).
 */
export async function applyBulkCoverActions({ actorId, items = [] }) {
  const results = [];
  for (const item of items) {
    try {
      const res = await applyCoverAction({
        actorId,
        lectureId: item.lectureId || null,
        slotRef: item.lectureId
          ? null
          : { batchId: item.batchId, slotId: item.slotId, date: item.date },
        action: item.action,
        substituteTeacherId: item.substituteTeacherId || null,
        reason: item.reason || '',
      });
      results.push({
        ok: true,
        lectureId: String(res.lecture._id),
        status: res.lecture.status,
        substituteTeacherId: res.lecture.substituteTeacherId
          ? String(res.lecture.substituteTeacherId)
          : null,
        warnings: res.warnings || [],
      });
    } catch (err) {
      results.push({
        ok: false,
        lectureId: item.lectureId || null,
        slotId: item.slotId || null,
        date: item.date || null,
        error: {
          code: err?.code || 'ERROR',
          message: err?.message || 'Cover action failed',
        },
      });
    }
  }
  return results;
}

/**
 * Dynamically calculates a teacher's workload for [fromDate, toDate] (defaults to current Mon–Sun IST week).
 */
export async function calculateTeacherWorkload({ teacherId, fromDate, toDate }) {
  const todayIST = getTodayIST();
  const dow = getISTDayOfWeek(todayIST);
  const start = fromDate || addDaysIST(todayIST, -(dow - 1));
  const end = toDate || addDaysIST(start, 6);

  const tid = new mongoose.Types.ObjectId(teacherId);
  const [batches, subLectures, approvedLeaves, pendingLeavesCount] = await Promise.all([
    Batch.find({ status: 'active', 'teaching.teacherId': tid })
      .select('name teaching slots')
      .lean(),
    Lecture.find({
      substituteTeacherId: tid,
      status: { $ne: 'cancelled' },
      date: { $gte: start, $lte: end },
    })
      .select('date startMin endMin')
      .lean(),
    TeacherLeave.find({
      teacherId: tid,
      status: 'approved',
      fromDate: { $lte: end },
      toDate: { $gte: start },
    })
      .select('fromDate toDate')
      .lean(),
    TeacherLeave.countDocuments({ teacherId: tid, status: 'pending' }),
  ]);

  let weeklyClasses = 0;
  let weeklyMinutes = 0;
  for (const b of batches) {
    const teachingSet = new Set(
      (b.teaching || [])
        .filter((t) => String(t.teacherId) === String(teacherId))
        .map((t) => String(t.subjectId))
    );
    for (const s of b.slots || []) {
      if (!teachingSet.has(String(s.subjectId))) continue;
      if (s.validTo && s.validTo < start) continue;
      if (s.validFrom > end) continue;
      weeklyClasses += 1;
      weeklyMinutes += Math.max(0, s.endMin - s.startMin);
    }
  }

  let leaveDays = 0;
  for (const lv of approvedLeaves) {
    const effFrom = lv.fromDate > start ? lv.fromDate : start;
    const effTo = lv.toDate < end ? lv.toDate : end;
    let cursor = effFrom;
    for (let g = 0; cursor <= effTo && g < 400; g += 1) {
      leaveDays += 1;
      cursor = addDaysIST(cursor, 1);
    }
  }

  return {
    teacherId: String(teacherId),
    fromDate: start,
    toDate: end,
    weeklyClasses,
    weeklyHours: Number((weeklyMinutes / 60).toFixed(1)),
    substituteDuties: subLectures.length,
    leaveDays,
    pendingLeaveRequests: pendingLeavesCount,
  };
}
