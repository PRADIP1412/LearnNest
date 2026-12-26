import mongoose from 'mongoose';
import { Event } from '../../models/Event.js';
import { Batch } from '../../models/Batch.js';
import { Lecture } from '../../models/Lecture.js';
import { Enrollment } from '../../models/Enrollment.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  eventAppliesToBatch,
  findBlockingEventForDate,
} from '../../services/schedule.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';

function serializeEvent(ev) {
  return {
    id: String(ev._id),
    title: ev.title,
    kind: ev.kind,
    blocksClasses: Boolean(ev.blocksClasses),
    fromDate: ev.fromDate,
    toDate: ev.toDate,
    batchIds: (ev.batchIds || []).map(String),
    description: ev.description || '',
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
  };
}

async function applyBlockingEventToLectures(event) {
  const warnings = [];
  if (!event.blocksClasses) return { cancelledCount: 0, warnings };

  const filter = {
    date: { $gte: event.fromDate, $lte: event.toDate },
    kind: { $ne: 'video' },
  };
  if (event.batchIds && event.batchIds.length > 0) {
    filter.batchId = { $in: event.batchIds };
  }

  const lectures = await Lecture.find(filter)
    .select('_id batchId subjectId substituteTeacherId coverVersion date startMin endMin status coverageLogged attendanceMarked cancelledByEventId')
    .lean();

  const toCancelIds = [];
  const subbedCancelled = [];
  for (const lec of lectures) {
    if (lec.status === 'cancelled') continue;
    if (lec.status === 'live') {
      warnings.push({
        code: 'LIVE_CLASS_KEPT',
        lectureId: String(lec._id),
        date: lec.date,
        message: `Live class on ${lec.date} is currently running and was not cancelled.`,
      });
      continue;
    }
    if (lec.coverageLogged || lec.attendanceMarked) {
      warnings.push({
        code: lec.attendanceMarked ? 'ATTENDANCE_CLASS_KEPT' : 'LOGGED_CLASS_KEPT',
        lectureId: String(lec._id),
        date: lec.date,
        message: `Already logged class (topics or attendance) on ${lec.date} was kept and not cancelled by "${event.title}".`,
      });
      continue;
    }
    toCancelIds.push(lec._id);
    if (lec.substituteTeacherId) {
      subbedCancelled.push(lec);
    }
  }

  if (toCancelIds.length > 0) {
    await Lecture.updateMany(
      { _id: { $in: toCancelIds }, coverageLogged: false, attendanceMarked: { $ne: true }, status: { $nin: ['cancelled', 'live'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledByEventId: event._id,
          cancelReason: event.title,
        },
        $inc: { coverVersion: 1 },
      }
    );

    // Addition #8: notify substitute when a holiday/blocking event cancels a substituted class.
    for (const sc of subbedCancelled) {
      await notifyUserWithPrefs({
        userId: sc.substituteTeacherId,
        type: 'class_cancelled',
        title: `Cover class cancelled: ${event.title}`,
        body: `Your cover class on ${sc.date} was cancelled due to "${event.title}".`,
        link: '/teacher/classes',
        dedupeKey: `ev_cancel:${event._id}:${sc._id}:v${(sc.coverVersion || 0) + 1}:sub:${sc.substituteTeacherId}`,
      });
    }
  }

  return { cancelledCount: toCancelIds.length, warnings };
}

/**
 * Restores ONLY lectures cancelled by `eventId` that are no longer covered by
 * `stillCoversEventFn` (or any other active blocking event).
 */
async function releaseLecturesCancelledByEvent(eventId, { keepCoveringEvent = null } = {}) {
  const affected = await Lecture.find({
    cancelledByEventId: eventId,
    status: 'cancelled',
  })
    .select('_id batchId date')
    .lean();

  if (!affected.length) return { restoredCount: 0, reassignedCount: 0 };

  const candidates = affected.filter((lec) => {
    if (!keepCoveringEvent || !keepCoveringEvent.blocksClasses) return true;
    const stillInside =
      keepCoveringEvent.fromDate <= lec.date &&
      lec.date <= keepCoveringEvent.toDate &&
      eventAppliesToBatch(keepCoveringEvent, lec.batchId);
    return !stillInside;
  });

  if (!candidates.length) return { restoredCount: 0, reassignedCount: 0 };

  const minDate = candidates.map((c) => c.date).sort()[0];
  const maxDate = candidates.map((c) => c.date).sort().pop();

  const otherBlockingEvents = await Event.find({
    _id: { $ne: eventId },
    blocksClasses: true,
    fromDate: { $lte: maxDate },
    toDate: { $gte: minDate },
  })
    .select('_id title blocksClasses fromDate toDate batchIds')
    .lean();

  let restoredCount = 0;
  let reassignedCount = 0;

  for (const lec of candidates) {
    const fallback = findBlockingEventForDate(otherBlockingEvents, lec.batchId, lec.date);
    if (fallback) {
      await Lecture.updateOne(
        { _id: lec._id, cancelledByEventId: eventId },
        {
          $set: {
            cancelledByEventId: fallback._id,
            cancelReason: fallback.title,
          },
        }
      );
      reassignedCount += 1;
    } else {
      await Lecture.updateOne(
        { _id: lec._id, cancelledByEventId: eventId, status: 'cancelled' },
        {
          $set: {
            status: 'scheduled',
            cancelledByEventId: null,
            cancelReason: '',
          },
        }
      );
      restoredCount += 1;
    }
  }

  return { restoredCount, reassignedCount };
}

async function getUserRelevantBatchIds(user) {
  if (user.role === 'admin') return null;
  if (user.role === 'teacher') {
    const batches = await Batch.find({ status: 'active', 'teaching.teacherId': user._id })
      .select('_id')
      .lean();
    return batches.map((b) => b._id);
  }
  if (user.role === 'student') {
    const enr = await Enrollment.find({ studentId: user._id, status: 'active' })
      .select('batchId')
      .lean();
    return enr.map((e) => e.batchId);
  }
  if (user.role === 'parent') {
    const children = await User.find({ role: 'student', 'studentProfile.parentIds': user._id })
      .select('_id')
      .lean();
    if (!children.length) return [];
    const enr = await Enrollment.find({
      studentId: { $in: children.map((c) => c._id) },
      status: 'active',
    })
      .select('batchId')
      .lean();
    return [...new Set(enr.map((e) => String(e.batchId)))].map(
      (id) => new mongoose.Types.ObjectId(id)
    );
  }
  return [];
}

export async function listEvents({ query, user }) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.kind) filter.kind = query.kind;
  if (query.fromDate) filter.toDate = { ...(filter.toDate || {}), $gte: query.fromDate };
  if (query.toDate) filter.fromDate = { ...(filter.fromDate || {}), $lte: query.toDate };

  const allowedBatchIds = await getUserRelevantBatchIds(user);
  if (allowedBatchIds !== null) {
    filter.$or = [
      { batchIds: { $size: 0 } },
      ...(allowedBatchIds.length ? [{ batchIds: { $in: allowedBatchIds } }] : []),
    ];
  } else if (query.batchId) {
    filter.$or = [
      { batchIds: { $size: 0 } },
      { batchIds: new mongoose.Types.ObjectId(query.batchId) },
    ];
  }

  const [events, total] = await Promise.all([
    Event.find(filter)
      .sort({ fromDate: 1, title: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Event.countDocuments(filter),
  ]);

  return {
    events: events.map(serializeEvent),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function createEvent({ actorId, data }) {
  if (data.toDate < data.fromDate) {
    throw new AppError('End date cannot be before start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
      fields: { toDate: 'Must be on or after start date' },
    });
  }

  const batchIds = [...new Set((data.batchIds || []).map(String))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  if (batchIds.length > 0) {
    const found = await Batch.countDocuments({ _id: { $in: batchIds } });
    if (found !== batchIds.length) {
      throw new AppError('One or more selected batches do not exist.', {
        statusCode: 400,
        code: 'INVALID_BATCH',
      });
    }
  }

  // Holidays ALWAYS block classes; optional for exam and event.
  const blocksClasses = data.kind === 'holiday' ? true : Boolean(data.blocksClasses);

  const created = await Event.create({
    title: data.title,
    kind: data.kind,
    blocksClasses,
    fromDate: data.fromDate,
    toDate: data.toDate,
    batchIds,
    description: data.description || '',
  });

  const impact = await applyBlockingEventToLectures(created);

  await recordActivity({
    actorId,
    action: 'event.create',
    entity: 'events',
    entityId: created._id,
    after: {
      title: created.title,
      kind: created.kind,
      blocksClasses: created.blocksClasses,
      fromDate: created.fromDate,
      toDate: created.toDate,
      cancelledLectures: impact.cancelledCount,
    },
  });

  return {
    event: serializeEvent(created),
    cancelledLectures: impact.cancelledCount,
    warnings: impact.warnings,
  };
}

export async function updateEvent({ actorId, eventId, data }) {
  const existing = await Event.findById(eventId).lean();
  if (!existing) {
    throw new AppError('Event not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const nextKind = data.kind ?? existing.kind;
  const nextFrom = data.fromDate ?? existing.fromDate;
  const nextTo = data.toDate ?? existing.toDate;
  if (nextTo < nextFrom) {
    throw new AppError('End date cannot be before start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
      fields: { toDate: 'Must be on or after start date' },
    });
  }

  let nextBatchIds = existing.batchIds || [];
  if (data.batchIds !== undefined) {
    nextBatchIds = [...new Set(data.batchIds.map(String))].map(
      (id) => new mongoose.Types.ObjectId(id)
    );
    if (nextBatchIds.length > 0) {
      const found = await Batch.countDocuments({ _id: { $in: nextBatchIds } });
      if (found !== nextBatchIds.length) {
        throw new AppError('One or more selected batches do not exist.', {
          statusCode: 400,
          code: 'INVALID_BATCH',
        });
      }
    }
  }

  const nextBlocksClasses =
    nextKind === 'holiday'
      ? true
      : data.blocksClasses !== undefined
        ? Boolean(data.blocksClasses)
        : Boolean(existing.blocksClasses);

  const updated = await Event.findByIdAndUpdate(
    eventId,
    {
      $set: {
        title: data.title ?? existing.title,
        kind: nextKind,
        blocksClasses: nextBlocksClasses,
        fromDate: nextFrom,
        toDate: nextTo,
        batchIds: nextBatchIds,
        description: data.description ?? existing.description ?? '',
      },
    },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  // Release any previously cancelled lectures no longer covered.
  const released = await releaseLecturesCancelledByEvent(existing._id, {
    keepCoveringEvent: updated,
  });
  // Update cancelReason on still-covered ones if title changed.
  if (updated.blocksClasses && updated.title !== existing.title) {
    await Lecture.updateMany(
      { cancelledByEventId: existing._id, status: 'cancelled' },
      { $set: { cancelReason: updated.title } }
    );
  }
  const impact = await applyBlockingEventToLectures(updated);

  await recordActivity({
    actorId,
    action: 'event.update',
    entity: 'events',
    entityId: existing._id,
    before: {
      title: existing.title,
      kind: existing.kind,
      blocksClasses: Boolean(existing.blocksClasses),
      fromDate: existing.fromDate,
      toDate: existing.toDate,
    },
    after: {
      title: updated.title,
      kind: updated.kind,
      blocksClasses: Boolean(updated.blocksClasses),
      fromDate: updated.fromDate,
      toDate: updated.toDate,
    },
    requireDiff: true,
  });

  return {
    event: serializeEvent(updated),
    cancelledLectures: impact.cancelledCount,
    restoredLectures: released.restoredCount,
    warnings: impact.warnings,
  };
}

export async function deleteEvent({ actorId, eventId }) {
  const existing = await Event.findById(eventId).lean();
  if (!existing) {
    throw new AppError('Event not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  await Event.deleteOne({ _id: existing._id });
  const released = await releaseLecturesCancelledByEvent(existing._id, {
    keepCoveringEvent: null,
  });

  await recordActivity({
    actorId,
    action: 'event.delete',
    entity: 'events',
    entityId: existing._id,
    before: {
      title: existing.title,
      kind: existing.kind,
      blocksClasses: Boolean(existing.blocksClasses),
      fromDate: existing.fromDate,
      toDate: existing.toDate,
    },
    after: { restoredLectures: released.restoredCount },
  });

  return {
    deleted: true,
    restoredLectures: released.restoredCount,
    reassignedLectures: released.reassignedCount,
  };
}
