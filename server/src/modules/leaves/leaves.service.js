import mongoose from 'mongoose';
import { TeacherLeave } from '../../models/TeacherLeave.js';
import { User } from '../../models/User.js';
import { Lecture } from '../../models/Lecture.js';
import { Event } from '../../models/Event.js';
import { Batch } from '../../models/Batch.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { addDaysIST, getISTDayOfWeek, getNow, getTodayIST } from '../../utils/clock.js';
import { recordActivity } from '../../services/activityLog.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';
import { getAffectedClassesForTeacherRange } from '../../services/cover.service.js';
import { handlePtmConflictOnApprovedLeave } from '../../services/ptm.service.js';
import {
  checkSpecificLectureClashes,
  findBlockingEventForDate,
  lockTeachersForSchedule,
} from '../../services/schedule.service.js';

const MAX_LEAVE_DAYS = 60;

function countDaysInclusive(fromDate, toDate) {
  let count = 0;
  let cursor = fromDate;
  while (cursor <= toDate && count <= MAX_LEAVE_DAYS + 5) {
    count += 1;
    cursor = addDaysIST(cursor, 1);
  }
  return count;
}

function serializeLeave(leave, { teacherMap } = {}) {
  const teacher = teacherMap?.get(String(leave.teacherId));
  return {
    id: String(leave._id),
    teacherId: String(leave.teacherId),
    teacherName: teacher?.name || '',
    teacherUsername: teacher?.username || '',
    fromDate: leave.fromDate,
    toDate: leave.toDate,
    reason: leave.reason,
    status: leave.status,
    decidedBy: leave.decidedBy ? String(leave.decidedBy) : null,
    decidedAt: leave.decidedAt || null,
    createdAt: leave.createdAt,
    updatedAt: leave.updatedAt,
  };
}

export async function listLeaves({ query, user }) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (user.role === 'teacher') {
    filter.teacherId = user._id;
  } else if (user.role === 'admin') {
    if (query.teacherId) filter.teacherId = new mongoose.Types.ObjectId(query.teacherId);
  } else {
    throw new AppError('You do not have access to teacher leaves.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  if (query.status) filter.status = query.status;
  if (query.fromDate) filter.toDate = { ...(filter.toDate || {}), $gte: query.fromDate };
  if (query.toDate) filter.fromDate = { ...(filter.fromDate || {}), $lte: query.toDate };

  const [rows, total] = await Promise.all([
    TeacherLeave.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    TeacherLeave.countDocuments(filter),
  ]);

  const tIds = [...new Set(rows.map((r) => String(r.teacherId)))];
  const teachers = tIds.length
    ? await User.find({ _id: { $in: tIds } }).select('name username').lean()
    : [];
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));

  return {
    leaves: rows.map((r) => serializeLeave(r, { teacherMap })),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getLeaveById({ leaveId, user }) {
  const leave = await TeacherLeave.findById(leaveId).lean();
  if (!leave) {
    throw new AppError('Leave request not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (user.role === 'teacher' && String(leave.teacherId) !== String(user._id)) {
    throw new AppError('You can only view your own leave requests.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (user.role !== 'admin' && user.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const teacher = await User.findById(leave.teacherId).select('name username').lean();
  const teacherMap = new Map(teacher ? [[String(teacher._id), teacher]] : []);
  const affectedClasses = await getAffectedClassesForTeacherRange({
    teacherId: leave.teacherId,
    fromDate: leave.fromDate,
    toDate: leave.toDate,
  });

  return {
    leave: serializeLeave(leave, { teacherMap }),
    affectedClasses,
  };
}

export async function createLeave({ actor, data }) {
  const isAdmin = actor.role === 'admin';
  const targetTeacherId = isAdmin && data.teacherId ? data.teacherId : String(actor._id);

  if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Only teachers or admins can submit leave requests.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  if (data.toDate < data.fromDate) {
    throw new AppError('End date cannot be before start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
      fields: { toDate: 'Must be on or after start date' },
    });
  }

  const todayIST = getTodayIST();
  if (!isAdmin && data.fromDate < todayIST) {
    throw new AppError('Teachers can only apply for leave from today onward.', {
      statusCode: 400,
      code: 'PAST_LEAVE_DATE',
    });
  }

  const days = countDaysInclusive(data.fromDate, data.toDate);
  if (days > MAX_LEAVE_DAYS) {
    throw new AppError(`Leave cannot exceed ${MAX_LEAVE_DAYS} consecutive days.`, {
      statusCode: 400,
      code: 'LEAVE_TOO_LONG',
    });
  }

  const status = isAdmin && data.autoApprove ? 'approved' : 'pending';
  const session = await mongoose.startSession();
  let created = null;

  try {
    await session.withTransaction(async () => {
      await lockTeachersForSchedule([targetTeacherId], session);

      const teacher = await User.findById(targetTeacherId)
        .select('_id role status name')
        .session(session)
        .lean();
      if (!teacher || teacher.role !== 'teacher') {
        throw new AppError('Teacher account not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }

      const overlap = await TeacherLeave.findOne({
        teacherId: teacher._id,
        status: { $in: ['pending', 'approved'] },
        fromDate: { $lte: data.toDate },
        toDate: { $gte: data.fromDate },
      })
        .select('_id fromDate toDate status')
        .session(session)
        .lean();

      if (overlap) {
        throw new AppError(
          `Overlaps an existing ${overlap.status} leave (${overlap.fromDate} to ${overlap.toDate}).`,
          { statusCode: 409, code: 'LEAVE_OVERLAP' }
        );
      }

      const [doc] = await TeacherLeave.create(
        [
          {
            teacherId: teacher._id,
            fromDate: data.fromDate,
            toDate: data.toDate,
            reason: data.reason,
            status,
            decidedBy: status === 'approved' ? actor._id : null,
            decidedAt: status === 'approved' ? getNow() : null,
          },
        ],
        { session }
      );
      created = doc.toObject();

      await recordActivity({
        actorId: actor._id,
        action: status === 'approved' ? 'leave.create_approved' : 'leave.apply',
        entity: 'teacherLeaves',
        entityId: doc._id,
        after: {
          teacherId: String(teacher._id),
          fromDate: data.fromDate,
          toDate: data.toDate,
          status,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const affectedClasses = await getAffectedClassesForTeacherRange({
    teacherId: targetTeacherId,
    fromDate: data.fromDate,
    toDate: data.toDate,
  });

  if (status === 'approved') {
    await handlePtmConflictOnApprovedLeave({
      teacherId: targetTeacherId,
      fromDate: data.fromDate,
      toDate: data.toDate,
      leaveId: created._id,
      actorId: actor._id,
    });
  }

  const teacher = await User.findById(targetTeacherId).select('name username').lean();
  return {
    leave: serializeLeave(created, {
      teacherMap: new Map(teacher ? [[String(teacher._id), teacher]] : []),
    }),
    affectedClasses,
  };
}

export async function decideOrCancelLeave({
  actor,
  leaveId,
  action,
  restoreCancelledClasses = false,
}) {
  const existing = await TeacherLeave.findById(leaveId).lean();
  if (!existing) {
    throw new AppError('Leave request not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const isAdmin = actor.role === 'admin';
  const isOwner = String(existing.teacherId) === String(actor._id);

  if (action === 'approve' || action === 'reject') {
    if (!isAdmin) {
      throw new AppError('Only admins can approve or reject leave.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (action === 'cancel') {
    if (!isAdmin && !isOwner) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    if (!isAdmin && existing.status !== 'pending') {
      throw new AppError('Teachers can only cancel pending leave requests.', {
        statusCode: 400,
        code: 'CANNOT_CANCEL_DECIDED_LEAVE',
      });
    }
  }

  const now = getNow();
  const session = await mongoose.startSession();
  let updated = null;
  let clearedSubs = 0;
  let restoredClasses = [];
  let restoreSkipped = [];

  try {
    await session.withTransaction(async () => {
      await lockTeachersForSchedule([existing.teacherId], session);

      // Conditional status transition prevents two admins/actions winning at once!
      if (action === 'approve' || action === 'reject') {
        const nextStatus = action === 'approve' ? 'approved' : 'rejected';
        updated = await TeacherLeave.findOneAndUpdate(
          { _id: existing._id, status: 'pending' },
          {
            $set: {
              status: nextStatus,
              decidedBy: actor._id,
              decidedAt: now,
            },
          },
          { returnDocument: 'after', session }
        ).lean();
        if (!updated) {
          throw new AppError('This leave request has already been decided or cancelled.', {
            statusCode: 409,
            code: 'LEAVE_ALREADY_DECIDED',
          });
        }
      } else if (action === 'cancel') {
        const allowedFrom = isAdmin ? ['pending', 'approved'] : ['pending'];
        updated = await TeacherLeave.findOneAndUpdate(
          { _id: existing._id, status: { $in: allowedFrom } },
          {
            $set: {
              status: 'cancelled',
              decidedBy: actor._id,
              decidedAt: now,
            },
          },
          { returnDocument: 'after', session }
        ).lean();
        if (!updated) {
          throw new AppError('This leave cannot be cancelled in its current state.', {
            statusCode: 409,
            code: 'LEAVE_STATE_CONFLICT',
          });
        }

        // If cancelling an APPROVED leave:
        //  1. Remove substitutes ONLY from future, unlogged classes in that leave range.
        if (existing.status === 'approved') {
          const subRes = await Lecture.updateMany(
            {
              teacherId: existing.teacherId,
              date: { $gte: existing.fromDate, $lte: existing.toDate },
              startAt: { $gt: now },
              coverageLogged: false,
              attendanceMarked: { $ne: true },
              status: { $ne: 'cancelled' },
              substituteTeacherId: { $ne: null },
            },
            { $set: { substituteTeacherId: null }, $inc: { coverVersion: 1 } },
            { session }
          );
          clearedSubs = subRes.modifiedCount || 0;

          // 2. Optionally restore ONLY future classes cancelled specifically by this leave,
          //    after clash, blocking-event, and valid-timetable checks!
          if (restoreCancelledClasses) {
            const leaveCancelled = await Lecture.find({
              cancelledByLeaveId: existing._id,
              status: 'cancelled',
              startAt: { $gt: now },
            })
              .session(session)
              .lean();

            for (const lc of leaveCancelled) {
              // Check blocking event
              const blocking = await Event.findOne({
                blocksClasses: true,
                fromDate: { $lte: lc.date },
                toDate: { $gte: lc.date },
                $or: [{ batchIds: { $size: 0 } }, { batchIds: lc.batchId }],
              })
                .session(session)
                .lean();
              if (blocking) {
                restoreSkipped.push({ lectureId: String(lc._id), date: lc.date, reason: `Blocked by event: ${blocking.title}` });
                continue;
              }
              // Check timetable slot still open if slot-based
              if (lc.slotId) {
                const batch = await Batch.findById(lc.batchId).session(session).lean();
                const slotValid = (batch?.slots || []).some(
                  (s) =>
                    String(s._id) === String(lc.slotId) &&
                    s.day === getISTDayOfWeek(lc.date) &&
                    s.validFrom <= lc.date &&
                    (!s.validTo || s.validTo >= lc.date)
                );
                if (!batch || batch.status !== 'active' || !slotValid) {
                  restoreSkipped.push({ lectureId: String(lc._id), date: lc.date, reason: 'Timetable slot no longer active' });
                  continue;
                }
              }
              try {
                await checkSpecificLectureClashes({
                  batchId: lc.batchId,
                  teacherId: lc.teacherId,
                  date: lc.date,
                  startMin: lc.startMin,
                  endMin: lc.endMin,
                  excludeLectureId: lc._id,
                  excludeSlotId: lc.slotId || null,
                  session,
                });
              } catch (err) {
                restoreSkipped.push({ lectureId: String(lc._id), date: lc.date, reason: err.message });
                continue;
              }

              await Lecture.updateOne(
                { _id: lc._id, cancelledByLeaveId: existing._id, status: 'cancelled' },
                { $set: { status: 'scheduled', cancelledByLeaveId: null, cancelReason: '' } },
                { session }
              );
              restoredClasses.push({ lectureId: String(lc._id), date: lc.date });
            }
          }
        }
      }

      await recordActivity({
        actorId: actor._id,
        action: `leave.${action}`,
        entity: 'teacherLeaves',
        entityId: existing._id,
        before: { status: existing.status },
        after: { status: updated.status, clearedSubs, restoredCount: restoredClasses.length },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  // Notify the teacher (idempotent by leave ID + status).
  if (action === 'approve' || action === 'reject') {
    if (action === 'approve') {
      await handlePtmConflictOnApprovedLeave({
        teacherId: updated.teacherId,
        fromDate: updated.fromDate,
        toDate: updated.toDate,
        leaveId: updated._id,
        actorId: actor._id,
      });
    }
    await notifyUserWithPrefs({
      userId: updated.teacherId,
      type: `leave_${updated.status}`,
      title: `Leave request ${updated.status}`,
      body: `Your leave (${updated.fromDate} to ${updated.toDate}) was ${updated.status}.`,
      link: '/teacher/leaves',
      dedupeKey: `leave:${updated._id}:status:${updated.status}`,
    });
  }

  const teacher = await User.findById(updated.teacherId).select('name username').lean();
  const restorableFutureCount =
    action === 'cancel' && existing.status === 'approved' && !restoreCancelledClasses
      ? await Lecture.countDocuments({
          cancelledByLeaveId: existing._id,
          status: 'cancelled',
          startAt: { $gt: now },
        })
      : 0;

  return {
    leave: serializeLeave(updated, {
      teacherMap: new Map(teacher ? [[String(teacher._id), teacher]] : []),
    }),
    clearedSubstitutes: clearedSubs,
    restoredClasses,
    restoreSkipped,
    restorableFutureCount,
  };
}
