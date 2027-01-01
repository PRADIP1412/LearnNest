import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { PtmSlot } from '../models/PtmSlot.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import {
  formatMinutes12h,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../utils/clock.js';
import { isValidDateString } from '../utils/date.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import { getAffectedClassesForTeacherRange } from './cover.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  findApprovedLeaveForTeacherOnDate,
  lockTeachersForSchedule,
} from './schedule.service.js';

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function isValidOnlineUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function lockPtmUsersSorted(userIds = [], session) {
  const unique = [...new Set(userIds.filter(Boolean).map(String))].sort();
  for (const uid of unique) {
    await User.updateOne({ _id: uid }, { $inc: { ptmLockSeq: 1 } }, { session });
  }
}

async function notifySafe(payload) {
  try {
    await notifyUserWithPrefs(payload);
  } catch {
    // Notification failure never breaks PTM flows.
  }
}

async function getTeacherTeachingChildren(parentId, childId = null) {
  const childFilter = { role: 'student', 'studentProfile.parentIds': parentId };
  if (childId) childFilter._id = childId;

  const children = await User.find(childFilter).select('_id name status').lean();
  if (childId && children.length === 0) {
    throw new AppError('You can only access meetings for your own linked child.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const activeChildren = children.filter((c) => c.status === 'active');
  if (!activeChildren.length) return { children: activeChildren, enrollments: [], teacherMap: new Map() };

  const childIds = activeChildren.map((c) => c._id);
  const enrollments = await Enrollment.find({
    studentId: { $in: childIds },
    status: 'active',
  })
    .select('studentId batchId')
    .lean();

  const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
  const batches = batchIds.length
    ? await Batch.find({ _id: { $in: batchIds }, status: 'active' }).select('_id name teaching').lean()
    : [];

  const batchById = new Map(batches.map((b) => [String(b._id), b]));
  const teacherIds = new Set();
  const teacherByChild = new Map();

  for (const enr of enrollments) {
    const b = batchById.get(String(enr.batchId));
    if (!b) continue;
    const list = new Set(teacherByChild.get(String(enr.studentId)) || []);
    for (const t of b.teaching || []) {
      list.add(String(t.teacherId));
      teacherIds.add(String(t.teacherId));
    }
    teacherByChild.set(String(enr.studentId), list);
  }

  return { children: activeChildren, enrollments, batchById, teacherByChild, teacherIds: [...teacherIds] };
}

/**
 * Checks whether a teacher has ANY clash on (date, startMin, endMin):
 * - teacher inactive
 * - approved leave
 * - materialized lectures (own or substitute)
 * - UN-GENERATED future timetable classes (Meetings #2)
 * - another non-cancelled PTM slot (optional excludeSlotId)
 */
export async function checkTeacherPtmAvailability({
  teacherId,
  date,
  startMin,
  endMin,
  excludeSlotId = null,
}) {
  const teacher = await User.findById(teacherId).select('_id name role status').lean();
  if (!teacher || teacher.role !== 'teacher') {
    throw new AppError('Teacher not found.', { statusCode: 404, code: 'TEACHER_NOT_FOUND' });
  }
  if (teacher.status !== 'active') {
    return {
      ok: false,
      code: 'TEACHER_INACTIVE',
      message: 'This teacher account is no longer active.',
    };
  }

  const leave = await findApprovedLeaveForTeacherOnDate(teacherId, date);
  if (leave) {
    return {
      ok: false,
      code: 'TEACHER_ON_LEAVE',
      message: 'Teacher is on approved leave on this date.',
      leaveId: leave._id,
    };
  }

  // Includes BOTH materialized classes/substitutes AND un-generated future timetable slots!
  const affected = await getAffectedClassesForTeacherRange({
    teacherId: String(teacherId),
    fromDate: date,
    toDate: date,
  });

  const classClash = affected.find((item) =>
    overlaps(startMin, endMin, item.startMin, item.endMin)
  );
  if (classClash) {
    const label = classClash.isSubstituteDuty
      ? 'substitute class'
      : classClash.kind === 'projected'
        ? 'scheduled timetable class'
        : 'class';
    return {
      ok: false,
      code: classClash.isSubstituteDuty ? 'CLASH_SUBSTITUTE' : 'CLASH_CLASS',
      message: `Clashes with teacher’s ${label} (${formatMinutes12h(classClash.startMin)}–${formatMinutes12h(classClash.endMin)}).`,
    };
  }

  const ptmFilter = {
    teacherId: new mongoose.Types.ObjectId(String(teacherId)),
    date,
    status: { $in: ['available', 'booked'] },
  };
  if (excludeSlotId) ptmFilter._id = { $ne: new mongoose.Types.ObjectId(String(excludeSlotId)) };
  const existingSlots = await PtmSlot.find(ptmFilter).select('_id startMin endMin').lean();
  const ptmClash = existingSlots.find((s) => overlaps(startMin, endMin, s.startMin, s.endMin));
  if (ptmClash) {
    return {
      ok: false,
      code: 'CLASH_PTM',
      message: `Overlaps with an existing PTM slot (${formatMinutes12h(ptmClash.startMin)}–${formatMinutes12h(ptmClash.endMin)}).`,
    };
  }

  return { ok: true, teacher };
}

function serializeSlot(slot, userMap, batchMap) {
  const teacher = userMap.get(String(slot.teacherId));
  const parent = slot.booking?.parentId ? userMap.get(String(slot.booking.parentId)) : null;
  const student = slot.booking?.studentId ? userMap.get(String(slot.booking.studentId)) : null;
  const batchName = slot.booking?.batchId ? batchMap.get(String(slot.booking.batchId)) || '' : '';

  return {
    id: String(slot._id),
    teacherId: String(slot.teacherId),
    teacherName: teacher?.name || 'Teacher',
    date: slot.date,
    startMin: slot.startMin,
    endMin: slot.endMin,
    timeLabel: `${formatMinutes12h(slot.startMin)} – ${formatMinutes12h(slot.endMin)}`,
    startAt: slot.startAt,
    endAt: slot.endAt,
    mode: slot.mode,
    locationOrLink: slot.locationOrLink || '',
    status: slot.status,
    booking: slot.booking
      ? {
          parentId: String(slot.booking.parentId),
          parentName: parent?.name || 'Parent',
          studentId: String(slot.booking.studentId),
          studentName: student?.name || 'Student',
          batchId: String(slot.booking.batchId),
          batchName,
          note: slot.booking.note || '',
          bookedAt: slot.booking.bookedAt,
        }
      : null,
    conflictWarning: slot.conflictWarning
      ? {
          kind: slot.conflictWarning.kind,
          message: slot.conflictWarning.message,
          at: slot.conflictWarning.at,
        }
      : null,
    cancelReason: slot.cancelReason || '',
    cancelledAt: slot.cancelledAt || null,
    completedAt: slot.completedAt || null,
  };
}

export async function listTeachersForParentChild({ actor, childId }) {
  if (actor.role !== 'parent') {
    throw new AppError('Only parents can list their child’s teachers.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const { teacherIds } = await getTeacherTeachingChildren(actor._id, childId);
  if (!teacherIds.length) return [];

  const teachers = await User.find({ _id: { $in: teacherIds }, role: 'teacher', status: 'active' })
    .select('_id name')
    .sort({ name: 1 })
    .lean();

  return teachers.map((t) => ({ id: String(t._id), name: t.name }));
}

export async function listPtmSlots({ actor, query }) {
  if (actor.role === 'student') {
    throw new AppError('Students cannot access parent-teacher meetings.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.date) filter.date = query.date;
  if (query.fromDate || query.toDate) {
    filter.date = {};
    if (query.fromDate) filter.date.$gte = query.fromDate;
    if (query.toDate) filter.date.$lte = query.toDate;
  }
  if (query.status) filter.status = query.status;

  if (actor.role === 'teacher') {
    filter.teacherId = actor._id;
  } else if (actor.role === 'admin') {
    if (query.teacherId) filter.teacherId = new mongoose.Types.ObjectId(query.teacherId);
  } else if (actor.role === 'parent') {
    const info = await getTeacherTeachingChildren(actor._id, query.childId || null);
    const allowedTeachers = info.teacherIds.map((id) => new mongoose.Types.ObjectId(id));
    if (query.teacherId) {
      const requested = String(query.teacherId);
      const isAllowed = info.teacherIds.includes(requested);
      filter.$or = [
        { 'booking.parentId': actor._id, teacherId: new mongoose.Types.ObjectId(requested) },
        ...(isAllowed
          ? [{ status: 'available', teacherId: new mongoose.Types.ObjectId(requested), conflictWarning: null }]
          : []),
      ];
    } else {
      filter.$or = [
        { 'booking.parentId': actor._id },
        ...(allowedTeachers.length
          ? [{ status: 'available', teacherId: { $in: allowedTeachers }, conflictWarning: null, startAt: { $gt: getNow() } }]
          : []),
      ];
    }
  }

  const [total, rows] = await Promise.all([
    PtmSlot.countDocuments(filter),
    PtmSlot.find(filter)
      .sort({ date: 1, startMin: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const userIds = new Set();
  const batchIds = new Set();
  for (const r of rows) {
    userIds.add(String(r.teacherId));
    if (r.booking?.parentId) userIds.add(String(r.booking.parentId));
    if (r.booking?.studentId) userIds.add(String(r.booking.studentId));
    if (r.booking?.batchId) batchIds.add(String(r.booking.batchId));
  }

  const [users, batches] = await Promise.all([
    userIds.size ? User.find({ _id: { $in: [...userIds] } }).select('_id name').lean() : Promise.resolve([]),
    batchIds.size ? Batch.find({ _id: { $in: [...batchIds] } }).select('_id name').lean() : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b.name]));

  // Privacy: for parents viewing another parent's booked slot (never returned by filter anyway), booking is never leaked.
  const items = rows.map((r) => serializeSlot(r, userMap, batchMap));
  return { items, meta: buildPaginationMeta(total, page, limit) };
}

export async function createPtmSlot({ actor, data }) {
  if (actor.role !== 'teacher' && actor.role !== 'admin') {
    throw new AppError('Only teachers or admins can publish PTM slots.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const teacherId = actor.role === 'teacher' ? String(actor._id) : String(data.teacherId || '');
  if (!teacherId) {
    throw new AppError('Select a teacher for this slot.', { statusCode: 400, code: 'TEACHER_REQUIRED' });
  }
  if (!isValidDateString(data.date)) {
    throw new AppError('Invalid date format.', { statusCode: 400, code: 'INVALID_DATE' });
  }
  if (data.endMin <= data.startMin) {
    throw new AppError('End time must be after start time.', { statusCode: 400, code: 'INVALID_TIME' });
  }
  const duration = data.endMin - data.startMin;
  if (duration < 10 || duration > 120) {
    throw new AppError('Slot duration must be between 10 and 120 minutes.', {
      statusCode: 400,
      code: 'INVALID_DURATION',
    });
  }

  if (data.mode === 'online' && !isValidOnlineUrl(data.locationOrLink)) {
    throw new AppError('Online meetings require a valid https:// link.', {
      statusCode: 400,
      code: 'INVALID_MEETING_LINK',
    });
  }

  const startAt = istMinutesToUTC(data.date, data.startMin);
  const endAt = istMinutesToUTC(data.date, data.endMin);
  if (startAt <= getNow()) {
    throw new AppError('Cannot publish a PTM slot in the past.', {
      statusCode: 400,
      code: 'SLOT_IN_PAST',
    });
  }

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      await lockTeachersForSchedule([teacherId], session);
      const check = await checkTeacherPtmAvailability({
        teacherId,
        date: data.date,
        startMin: data.startMin,
        endMin: data.endMin,
      });
      if (!check.ok) {
        throw new AppError(check.message, { statusCode: 409, code: check.code });
      }
      [created] = await PtmSlot.create(
        [
          {
            teacherId,
            date: data.date,
            startMin: data.startMin,
            endMin: data.endMin,
            startAt,
            endAt,
            mode: data.mode,
            locationOrLink: String(data.locationOrLink || '').trim(),
            status: 'available',
            createdBy: actor._id,
          },
        ],
        { session }
      );
      await recordActivity({
        actorId: actor._id,
        action: 'ptm.slot_create',
        entity: 'ptmSlot',
        entityId: created._id,
        after: {
          teacherId,
          date: data.date,
          startMin: data.startMin,
          endMin: data.endMin,
          mode: data.mode,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const teacher = await User.findById(teacherId).select('_id name').lean();
  return serializeSlot(created.toObject(), new Map([[String(teacherId), teacher]]), new Map());
}

export async function bookPtmSlot({ actor, slotId, data }) {
  if (actor.role !== 'parent') {
    throw new AppError('Only parents can book PTM slots.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const studentId = String(data.studentId);
  const now = getNow();

  const student = await User.findOne({ _id: studentId, role: 'student' })
    .select('_id name status studentProfile.parentIds')
    .lean();
  if (!student || student.status !== 'active') {
    throw new AppError('Student not found or inactive.', { statusCode: 404, code: 'STUDENT_NOT_FOUND' });
  }
  const isLinked = (student.studentProfile?.parentIds || []).some(
    (pid) => String(pid) === String(actor._id)
  );
  if (!isLinked) {
    throw new AppError('You can only book meetings for your own linked child.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const activeEnr = await Enrollment.findOne({ studentId, status: 'active' })
    .select('batchId')
    .lean();
  if (!activeEnr) {
    throw new AppError('This student does not have an active batch enrollment.', {
      statusCode: 400,
      code: 'NO_ACTIVE_ENROLLMENT',
    });
  }
  const batch = await Batch.findById(activeEnr.batchId).select('_id name status teaching').lean();
  if (!batch || batch.status !== 'active') {
    throw new AppError('Active batch not found.', { statusCode: 400, code: 'BATCH_NOT_ACTIVE' });
  }

  const initialSlot = await PtmSlot.findById(slotId).lean();
  if (!initialSlot) throw new AppError('PTM slot not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const teachesChild = (batch.teaching || []).some(
    (t) => String(t.teacherId) === String(initialSlot.teacherId)
  );
  if (!teachesChild) {
    throw new AppError('You can only book meetings with a teacher who currently teaches your child.', {
      statusCode: 403,
      code: 'TEACHER_NOT_ASSIGNED',
    });
  }

  if (initialSlot.conflictWarning) {
    throw new AppError('This slot has a scheduling conflict and cannot be booked.', {
      statusCode: 409,
      code: 'SLOT_HAS_CONFLICT',
    });
  }
  if (initialSlot.status !== 'available') {
    throw new AppError('This slot is no longer available.', {
      statusCode: 409,
      code: 'SLOT_ALREADY_BOOKED',
    });
  }
  if (new Date(initialSlot.startAt) <= now) {
    throw new AppError('This slot is in the past and cannot be booked.', {
      statusCode: 409,
      code: 'SLOT_IN_PAST',
    });
  }

  // Meetings #1: recheck teacher active, leave, materialized classes, substitute duty & un-generated timetable!
  const availCheck = await checkTeacherPtmAvailability({
    teacherId: initialSlot.teacherId,
    date: initialSlot.date,
    startMin: initialSlot.startMin,
    endMin: initialSlot.endMin,
    excludeSlotId: initialSlot._id,
  });
  if (!availCheck.ok) {
    throw new AppError(
      `This slot can no longer be booked: ${availCheck.message}`,
      { statusCode: 409, code: availCheck.code }
    );
  }

  const session = await mongoose.startSession();
  let booked;
  try {
    await session.withTransaction(async () => {
      // Meetings #3: serialize BOTH parent AND student (sorted to prevent deadlocks!)
      // so two parents booking overlapping meetings for the same child at the same moment cannot both win!
      await lockTeachersForSchedule([String(initialSlot.teacherId)], session);
      await lockPtmUsersSorted([String(actor._id), studentId], session);

      // Re-check overlapping booked meeting for the same parent OR the same child!
      const overlapping = await PtmSlot.findOne({
        _id: { $ne: initialSlot._id },
        date: initialSlot.date,
        status: 'booked',
        startMin: { $lt: initialSlot.endMin },
        endMin: { $gt: initialSlot.startMin },
        $or: [
          { 'booking.parentId': actor._id },
          { 'booking.studentId': student._id },
        ],
      })
        .session(session)
        .lean();

      if (overlapping) {
        const isParentConflict = String(overlapping.booking?.parentId) === String(actor._id);
        throw new AppError(
          isParentConflict
            ? 'You already have an overlapping meeting at this time.'
            : `${student.name} already has an overlapping meeting booked at this time.`,
          {
            statusCode: 409,
            code: isParentConflict ? 'PARENT_MEETING_OVERLAP' : 'STUDENT_MEETING_OVERLAP',
          }
        );
      }

      // Atomic conditional claim so two parents racing for the exact same slot NEVER both win!
      booked = await PtmSlot.findOneAndUpdate(
        {
          _id: initialSlot._id,
          status: 'available',
          conflictWarning: null,
          startAt: { $gt: now },
        },
        {
          $set: {
            status: 'booked',
            booking: {
              parentId: actor._id,
              studentId: student._id,
              batchId: batch._id,
              note: String(data.note || '').trim(),
              bookedAt: now,
            },
          },
        },
        { returnDocument: 'after', session }
      ).lean();

      if (!booked) {
        throw new AppError('This slot was just booked by another parent or is no longer available.', {
          statusCode: 409,
          code: 'SLOT_ALREADY_BOOKED',
        });
      }

      await recordActivity({
        actorId: actor._id,
        action: 'ptm.book',
        entity: 'ptmSlot',
        entityId: booked._id,
        after: {
          teacherId: String(booked.teacherId),
          studentId,
          date: booked.date,
          startMin: booked.startMin,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const timeStr = `${booked.date} ${formatMinutes12h(booked.startMin)}`;
  await Promise.all([
    notifySafe({
      userId: booked.teacherId,
      type: 'ptm_booked',
      title: 'New PTM booked',
      body: `${actor.name} booked a meeting regarding ${student.name} for ${timeStr}.`,
      link: '/teacher/ptm',
      dedupeKey: `ptm_book:${booked._id}:teacher`,
    }),
    notifySafe({
      userId: actor._id,
      type: 'ptm_booked',
      title: 'PTM confirmed',
      body: `Meeting confirmed for ${student.name} with ${availCheck.teacher.name} on ${timeStr}.`,
      link: '/parent/ptm',
      dedupeKey: `ptm_book:${booked._id}:parent`,
    }),
  ]);

  const userMap = new Map([
    [String(booked.teacherId), availCheck.teacher],
    [String(actor._id), actor],
    [String(student._id), student],
  ]);
  return serializeSlot(booked, userMap, new Map([[String(batch._id), batch.name]]));
}

export async function cancelPtmSlot({ actor, slotId, reason = '' }) {
  const existing = await PtmSlot.findById(slotId).lean();
  if (!existing) throw new AppError('PTM slot not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const isParent = actor.role === 'parent';
  const isTeacher = actor.role === 'teacher';
  const isAdmin = actor.role === 'admin';

  if (!isParent && !isTeacher && !isAdmin) {
    throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (isTeacher && String(existing.teacherId) !== String(actor._id)) {
    throw new AppError('You can only cancel your own PTM slots.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (isParent && String(existing.booking?.parentId || '') !== String(actor._id)) {
    throw new AppError('You can only cancel your own booked meeting.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  if (existing.status === 'cancelled' || existing.status === 'completed') {
    throw new AppError(`Cannot cancel a ${existing.status} slot.`, {
      statusCode: 409,
      code: 'INVALID_STATUS',
    });
  }

  const now = getNow();
  if (new Date(existing.startAt) <= now) {
    throw new AppError('Cannot cancel a meeting that has already started or passed.', {
      statusCode: 400,
      code: 'SLOT_ALREADY_STARTED',
    });
  }

  const cleanReason = String(reason || '').trim();
  const updated = await PtmSlot.findOneAndUpdate(
    { _id: existing._id, status: existing.status },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: now,
        cancelledBy: actor._id,
        cancelReason: cleanReason || (isParent ? 'Cancelled by parent' : 'Cancelled by staff'),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Slot status just changed. Please refresh and try again.', {
      statusCode: 409,
      code: 'STATUS_CONFLICT',
    });
  }

  // Meetings #4: NEVER overwrite a past booking!
  // On parent cancellation, keep the cancelled record intact and, if still valid/conflict-free,
  // create a fresh `available` slot document!
  let reopenedSlotId = null;
  if (isParent && !updated.conflictWarning && new Date(updated.startAt) > now) {
    const check = await checkTeacherPtmAvailability({
      teacherId: updated.teacherId,
      date: updated.date,
      startMin: updated.startMin,
      endMin: updated.endMin,
      excludeSlotId: updated._id,
    });
    if (check.ok) {
      const fresh = await PtmSlot.create({
        teacherId: updated.teacherId,
        date: updated.date,
        startMin: updated.startMin,
        endMin: updated.endMin,
        startAt: updated.startAt,
        endAt: updated.endAt,
        mode: updated.mode,
        locationOrLink: updated.locationOrLink || '',
        status: 'available',
        createdBy: updated.createdBy,
      });
      reopenedSlotId = String(fresh._id);
    }
  }

  await recordActivity({
    actorId: actor._id,
    action: 'ptm.cancel',
    entity: 'ptmSlot',
    entityId: updated._id,
    before: { status: existing.status },
    after: { status: 'cancelled', cancelReason: updated.cancelReason, reopenedSlotId },
  });

  const timeStr = `${updated.date} ${formatMinutes12h(updated.startMin)}`;
  if (updated.booking) {
    if (isParent) {
      await notifySafe({
        userId: updated.teacherId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled by parent',
        body: `The meeting on ${timeStr} was cancelled${cleanReason ? `: ${cleanReason}` : '.'}`,
        link: '/teacher/ptm',
        dedupeKey: `ptm_cancel:${updated._id}:teacher`,
      });
    } else {
      await notifySafe({
        userId: updated.booking.parentId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Your meeting on ${timeStr} was cancelled${cleanReason ? `: ${cleanReason}` : '.'}`,
        link: '/parent/ptm',
        dedupeKey: `ptm_cancel:${updated._id}:parent`,
      });
    }
  }

  return { id: String(updated._id), status: 'cancelled', reopenedSlotId };
}

export async function completePtmSlot({ actor, slotId }) {
  const existing = await PtmSlot.findById(slotId).lean();
  if (!existing) throw new AppError('PTM slot not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'teacher' && String(existing.teacherId) !== String(actor._id)) {
    throw new AppError('You can only complete your own PTM slots.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (actor.role !== 'teacher' && actor.role !== 'admin') {
    throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (existing.status !== 'booked') {
    throw new AppError('Only booked meetings can be marked completed.', {
      statusCode: 409,
      code: 'INVALID_STATUS',
    });
  }
  if (new Date(existing.startAt) > getNow()) {
    throw new AppError('Cannot mark a future meeting as completed.', {
      statusCode: 400,
      code: 'SLOT_IN_FUTURE',
    });
  }

  const updated = await PtmSlot.findOneAndUpdate(
    { _id: existing._id, status: 'booked' },
    { $set: { status: 'completed', completedAt: getNow(), completedBy: actor._id } },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw new AppError('Status changed concurrently.', { statusCode: 409, code: 'STATUS_CONFLICT' });

  await recordActivity({
    actorId: actor._id,
    action: 'ptm.complete',
    entity: 'ptmSlot',
    entityId: updated._id,
    before: { status: 'booked' },
    after: { status: 'completed' },
  });

  return { id: String(updated._id), status: 'completed' };
}

export async function deleteAvailablePtmSlot({ actor, slotId }) {
  const existing = await PtmSlot.findById(slotId).lean();
  if (!existing) throw new AppError('PTM slot not found.', { statusCode: 404, code: 'NOT_FOUND' });
  if (actor.role === 'teacher' && String(existing.teacherId) !== String(actor._id)) {
    throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (actor.role !== 'teacher' && actor.role !== 'admin') {
    throw new AppError('Forbidden', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const deleted = await PtmSlot.findOneAndDelete({ _id: existing._id, status: 'available' }).lean();
  if (!deleted) {
    throw new AppError('Only unbooked available slots can be deleted. Cancel booked slots instead.', {
      statusCode: 409,
      code: 'SLOT_NOT_AVAILABLE',
    });
  }
  return { deleted: true, id: String(existing._id) };
}

// ---------------- Lifecycle & Conflict Hooks ----------------

/**
 * Approved leave: auto-cancels conflicting unbooked AND booked future PTMs,
 * notifying both parent & teacher (Answer #4).
 */
export async function handlePtmConflictOnApprovedLeave({ teacherId, fromDate, toDate, leaveId, actorId }) {
  const now = getNow();
  const slots = await PtmSlot.find({
    teacherId,
    date: { $gte: fromDate, $lte: toDate },
    status: { $in: ['available', 'booked'] },
    startAt: { $gt: now },
  }).lean();

  if (!slots.length) return { cancelledCount: 0 };

  for (const s of slots) {
    await PtmSlot.updateOne(
      { _id: s._id, status: s.status },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actorId || null,
          cancelledByLeaveId: leaveId || null,
          cancelReason: 'Teacher on approved leave',
        },
      }
    );
    if (s.booking) {
      const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
      await Promise.all([
        notifySafe({
          userId: s.booking.parentId,
          type: 'ptm_cancelled',
          title: 'PTM cancelled',
          body: `Your meeting on ${timeStr} was cancelled because the teacher is unavailable. Please book another slot.`,
          link: '/parent/ptm',
          dedupeKey: `ptm_leave:${s._id}:${leaveId}:parent`,
        }),
        notifySafe({
          userId: s.teacherId,
          type: 'ptm_cancelled',
          title: 'PTM cancelled (leave approved)',
          body: `Booked meeting on ${timeStr} was cancelled due to approved leave.`,
          link: '/teacher/ptm',
          dedupeKey: `ptm_leave:${s._id}:${leaveId}:teacher`,
        }),
      ]);
    }
  }
  return { cancelledCount: slots.length };
}

/**
 * Later class / extra class / reschedule / substitute duty:
 * - Unbooked available slots: auto-cancelled.
 * - Booked slots: flagged with conflictWarning + teacher & admins notified (Answer #4).
 */
export async function handlePtmConflictOnLectureChange({
  teacherIds = [],
  date,
  startMin,
  endMin,
  kind = 'class',
  refId = null,
  label = 'Scheduled class',
  actorId = null,
}) {
  const uniqueTeachers = [...new Set(teacherIds.filter(Boolean).map(String))];
  if (!uniqueTeachers.length || !date) return { cancelledUnbooked: 0, flaggedBooked: 0 };

  const now = getNow();
  const slots = await PtmSlot.find({
    teacherId: { $in: uniqueTeachers },
    date,
    status: { $in: ['available', 'booked'] },
    startAt: { $gt: now },
    startMin: { $lt: endMin },
    endMin: { $gt: startMin },
  }).lean();

  let cancelledUnbooked = 0;
  let flaggedBooked = 0;
  const admins = slots.some((s) => s.status === 'booked')
    ? await User.find({ role: 'admin', status: 'active' }).select('_id').lean()
    : [];

  for (const s of slots) {
    if (s.status === 'available') {
      await PtmSlot.updateOne(
        { _id: s._id, status: 'available' },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: now,
            cancelledBy: actorId || null,
            cancelReason: `Conflict with ${kind}`,
          },
        }
      );
      cancelledUnbooked += 1;
    } else {
      const msg = `Conflicts with ${label} (${formatMinutes12h(startMin)}–${formatMinutes12h(endMin)}). Please cancel or reschedule.`;
      await PtmSlot.updateOne(
        { _id: s._id },
        { $set: { conflictWarning: { kind, refId, message: msg, at: now } } }
      );
      flaggedBooked += 1;
      const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
      await Promise.all([
        notifySafe({
          userId: s.teacherId,
          type: 'ptm_conflict',
          title: 'PTM schedule conflict',
          body: `Booked PTM on ${timeStr} conflicts with ${label}.`,
          link: '/teacher/ptm',
          dedupeKey: `ptm_conflict:${s._id}:${refId || date}:${s.teacherId}`,
        }),
        ...admins.map((a) =>
          notifySafe({
            userId: a._id,
            type: 'ptm_conflict',
            title: 'PTM schedule conflict',
            body: `Booked PTM on ${timeStr} conflicts with ${label}.`,
            link: '/admin/ptm',
            dedupeKey: `ptm_conflict:${s._id}:${refId || date}:${a._id}`,
          })
        ),
      ]);
    }
  }
  return { cancelledUnbooked, flaggedBooked };
}

/**
 * Later timetable change (Meetings #2): re-checks all future PTM slots of affected teachers
 * against un-generated future timetable classes and cancels unbooked / flags booked ones.
 */
export async function handlePtmConflictOnTimetableSave({ teacherIds = [], actorId = null }) {
  const uniqueTeachers = [...new Set(teacherIds.filter(Boolean).map(String))];
  if (!uniqueTeachers.length) return { cancelledUnbooked: 0, flaggedBooked: 0 };

  const todayIST = getTodayIST();
  const now = getNow();
  const slots = await PtmSlot.find({
    teacherId: { $in: uniqueTeachers },
    date: { $gte: todayIST },
    status: { $in: ['available', 'booked'] },
    startAt: { $gt: now },
  }).lean();

  if (!slots.length) return { cancelledUnbooked: 0, flaggedBooked: 0 };

  const datesByTeacher = new Map();
  for (const s of slots) {
    const tid = String(s.teacherId);
    if (!datesByTeacher.has(tid)) datesByTeacher.set(tid, []);
    datesByTeacher.get(tid).push(s.date);
  }

  let cancelledUnbooked = 0;
  let flaggedBooked = 0;
  const admins = slots.some((s) => s.status === 'booked')
    ? await User.find({ role: 'admin', status: 'active' }).select('_id').lean()
    : [];

  for (const [tid, dates] of datesByTeacher.entries()) {
    const sorted = [...new Set(dates)].sort();
    const affected = await getAffectedClassesForTeacherRange({
      teacherId: tid,
      fromDate: sorted[0],
      toDate: sorted[sorted.length - 1],
    });
    const tSlots = slots.filter((s) => String(s.teacherId) === tid);
    for (const s of tSlots) {
      const clash = affected.find(
        (c) => c.date === s.date && overlaps(s.startMin, s.endMin, c.startMin, c.endMin)
      );
      if (!clash) continue;
      if (s.status === 'available') {
        await PtmSlot.updateOne(
          { _id: s._id, status: 'available' },
          {
            $set: {
              status: 'cancelled',
              cancelledAt: now,
              cancelledBy: actorId || null,
              cancelReason: 'Conflict with updated timetable',
            },
          }
        );
        cancelledUnbooked += 1;
      } else {
        const msg = `Conflicts with updated timetable (${formatMinutes12h(clash.startMin)}–${formatMinutes12h(clash.endMin)}).`;
        await PtmSlot.updateOne(
          { _id: s._id },
          { $set: { conflictWarning: { kind: 'timetable', refId: null, message: msg, at: now } } }
        );
        flaggedBooked += 1;
        await Promise.all([
          notifySafe({
            userId: s.teacherId,
            type: 'ptm_conflict',
            title: 'PTM timetable conflict',
            body: `Booked PTM on ${s.date} ${formatMinutes12h(s.startMin)} conflicts with updated timetable.`,
            link: '/teacher/ptm',
          }),
          ...admins.map((a) =>
            notifySafe({
              userId: a._id,
              type: 'ptm_conflict',
              title: 'PTM timetable conflict',
              body: `Booked PTM on ${s.date} ${formatMinutes12h(s.startMin)} conflicts with updated timetable.`,
              link: '/admin/ptm',
            })
          ),
        ]);
      }
    }
  }
  return { cancelledUnbooked, flaggedBooked };
}

/**
 * Unlinking a parent from a child (Meetings #5) cancels that parent's future booked PTMs for that child.
 */
export async function cancelBookedPtmsForParentUnlinked({ studentId, parentId, actorId = null }) {
  const now = getNow();
  const slots = await PtmSlot.find({
    'booking.studentId': studentId,
    'booking.parentId': parentId,
    status: 'booked',
    startAt: { $gt: now },
  }).lean();

  for (const s of slots) {
    await PtmSlot.updateOne(
      { _id: s._id, status: 'booked' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actorId || null,
          cancelReason: 'Parent unlinked from student',
        },
      }
    );
    const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
    await Promise.all([
      notifySafe({
        userId: s.teacherId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Scheduled PTM on ${timeStr} was cancelled because the parent account was unlinked from the student.`,
        link: '/teacher/ptm',
      }),
      notifySafe({
        userId: parentId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Your meeting on ${timeStr} was cancelled because your account was unlinked from the student.`,
        link: '/parent/ptm',
      }),
    ]);
  }
  return slots.length;
}

/**
 * Cancels future booked PTMs when a student leaves or transfers to a batch where the teacher no longer teaches them.
 */
export async function cancelBookedPtmsOnStudentBatchChange({
  studentId,
  newTeacherIds = [],
  reason = 'Student batch changed',
  actorId = null,
}) {
  const now = getNow();
  const keepSet = new Set((newTeacherIds || []).map(String));
  const slots = await PtmSlot.find({
    'booking.studentId': studentId,
    status: 'booked',
    startAt: { $gt: now },
  }).lean();

  let count = 0;
  for (const s of slots) {
    if (keepSet.has(String(s.teacherId))) continue;
    await PtmSlot.updateOne(
      { _id: s._id, status: 'booked' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actorId || null,
          cancelReason: reason,
        },
      }
    );
    count += 1;
    const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
    await Promise.all([
      notifySafe({
        userId: s.teacherId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Meeting on ${timeStr} was cancelled (${reason}).`,
        link: '/teacher/ptm',
      }),
      notifySafe({
        userId: s.booking.parentId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Your meeting on ${timeStr} was cancelled (${reason}).`,
        link: '/parent/ptm',
      }),
    ]);
  }
  return count;
}

/**
 * Cancels future booked PTMs where a teacher no longer teaches students in a batch after teacher reassignment.
 */
export async function cancelBookedPtmsForBatchTeacherRemoved({ batchId, teacherId, actorId = null }) {
  const batch = await Batch.findById(batchId).select('teaching').lean();
  const stillTeachesBatch = (batch?.teaching || []).some(
    (t) => String(t.teacherId) === String(teacherId)
  );
  if (stillTeachesBatch) return 0;

  const now = getNow();
  const slots = await PtmSlot.find({
    teacherId,
    'booking.batchId': batchId,
    status: 'booked',
    startAt: { $gt: now },
  }).lean();

  for (const s of slots) {
    await PtmSlot.updateOne(
      { _id: s._id, status: 'booked' },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actorId || null,
          cancelReason: 'Teacher reassigned from batch',
        },
      }
    );
    const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
    await Promise.all([
      notifySafe({
        userId: s.booking.parentId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Your meeting on ${timeStr} was cancelled because the teacher was reassigned.`,
        link: '/parent/ptm',
      }),
      notifySafe({
        userId: teacherId,
        type: 'ptm_cancelled',
        title: 'PTM cancelled',
        body: `Meeting on ${timeStr} was cancelled because you were reassigned from the batch.`,
        link: '/teacher/ptm',
      }),
    ]);
  }
  return slots.length;
}

/**
 * User deactivation: cancels affected future PTM slots and notifies the other party.
 */
export async function cancelFuturePtmsForDeactivatedUser({ userId, role, actorId = null }) {
  const now = getNow();
  const filter = { startAt: { $gt: now } };
  if (role === 'teacher') {
    filter.teacherId = userId;
    filter.status = { $in: ['available', 'booked'] };
  } else if (role === 'student') {
    filter['booking.studentId'] = userId;
    filter.status = 'booked';
  } else if (role === 'parent') {
    filter['booking.parentId'] = userId;
    filter.status = 'booked';
  } else {
    return 0;
  }

  const slots = await PtmSlot.find(filter).lean();
  for (const s of slots) {
    await PtmSlot.updateOne(
      { _id: s._id, status: s.status },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actorId || null,
          cancelReason: `${role[0].toUpperCase() + role.slice(1)} account deactivated`,
        },
      }
    );
    if (s.booking) {
      const timeStr = `${s.date} ${formatMinutes12h(s.startMin)}`;
      if (role === 'teacher') {
        await notifySafe({
          userId: s.booking.parentId,
          type: 'ptm_cancelled',
          title: 'PTM cancelled',
          body: `Your meeting on ${timeStr} was cancelled because the teacher account is no longer active.`,
          link: '/parent/ptm',
        });
      } else if (role === 'parent') {
        await notifySafe({
          userId: s.teacherId,
          type: 'ptm_cancelled',
          title: 'PTM cancelled',
          body: `Meeting on ${timeStr} was cancelled because the parent account was deactivated.`,
          link: '/teacher/ptm',
        });
      } else if (role === 'student') {
        await Promise.all([
          notifySafe({
            userId: s.teacherId,
            type: 'ptm_cancelled',
            title: 'PTM cancelled',
            body: `Meeting on ${timeStr} was cancelled because the student account was deactivated.`,
            link: '/teacher/ptm',
          }),
          notifySafe({
            userId: s.booking.parentId,
            type: 'ptm_cancelled',
            title: 'PTM cancelled',
            body: `Your meeting on ${timeStr} was cancelled because the student account was deactivated.`,
            link: '/parent/ptm',
          }),
        ]);
      }
    }
  }
  return slots.length;
}
