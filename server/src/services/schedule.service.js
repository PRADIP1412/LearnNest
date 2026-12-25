import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Event } from '../models/Event.js';
import { Lecture } from '../models/Lecture.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { Enrollment } from '../models/Enrollment.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import {
  addDaysIST,
  dateRangesOverlap,
  formatMinutes12h,
  getISTDayOfWeek,
  getTodayIST,
  istMinutesToUTC,
  minutesOverlap,
} from '../utils/clock.js';
import { notifyUserWithPrefs } from './notification.service.js';

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function getDayLabel(day) {
  return DAY_NAMES[day] || `Day ${day}`;
}

/**
 * Serialized write lock across ALL teacher-time-booking transactions
 * (substitute, extra class, reschedule, timetable save, teacher reassign, restore, leave approve).
 * Sorted ID order prevents deadlocks. Never touches `tokenVersion`.
 */
export async function lockTeachersForSchedule(teacherIds = [], session) {
  const uniqueSorted = [...new Set(teacherIds.filter(Boolean).map(String))].sort();
  for (const tid of uniqueSorted) {
    await User.findOneAndUpdate(
      { _id: tid },
      { $inc: { scheduleLockSeq: 1 } },
      { returnDocument: 'after', session }
    ).select('_id');
  }
}

export async function findApprovedLeaveForTeacherOnDate(teacherId, date, { session } = {}) {
  const q = TeacherLeave.findOne({
    teacherId,
    status: 'approved',
    fromDate: { $lte: date },
    toDate: { $gte: date },
  }).lean();
  if (session) q.session(session);
  return q;
}

export async function notifyStudentsAndParentsForLecture({
  lecture,
  type,
  title,
  body,
  dedupePrefix,
}) {
  // Never include leave reason in messages to students or parents!
  const enrollments = await Enrollment.find({
    batchId: lecture.batchId,
    status: 'active',
    $or: [{ subjectIds: { $size: 0 } }, { subjectIds: lecture.subjectId }],
  })
    .select('studentId')
    .lean();
  if (!enrollments.length) return;

  const studentIds = enrollments.map((e) => e.studentId);
  const students = await User.find({ _id: { $in: studentIds }, status: 'active' })
    .select('_id email name notificationPrefs studentProfile.parentIds')
    .lean();

  const parentIds = [
    ...new Set(students.flatMap((s) => (s.studentProfile?.parentIds || []).map(String))),
  ];
  const parents = parentIds.length
    ? await User.find({ _id: { $in: parentIds }, status: 'active' })
        .select('_id email name notificationPrefs')
        .lean()
    : [];

  for (const s of students) {
    await notifyUserWithPrefs({
      user: s,
      type,
      title,
      body,
      link: '/student/batch',
      dedupeKey: `${dedupePrefix}:u:${s._id}`,
    });
  }
  for (const p of parents) {
    await notifyUserWithPrefs({
      user: p,
      type,
      title,
      body,
      link: '/parent/children',
      dedupeKey: `${dedupePrefix}:u:${p._id}`,
    });
  }
}

export function eventAppliesToBatch(event, batchId) {
  if (!event) return false;
  if (!event.batchIds || event.batchIds.length === 0) return true;
  const bid = String(batchId);
  return event.batchIds.some((id) => String(id) === bid);
}

export function findBlockingEventForDate(blockingEvents = [], batchId, date) {
  for (const ev of blockingEvents) {
    if (!ev.blocksClasses) continue;
    if (ev.fromDate <= date && date <= ev.toDate && eventAppliesToBatch(ev, batchId)) {
      return ev;
    }
  }
  return null;
}

export function checkTeacherAvailabilityWarning({ teacher, day, startMin, endMin }) {
  const avail = teacher?.teacherProfile?.availability || [];
  if (!avail.length) return null; // No restriction set

  const fits = avail.some(
    (window) =>
      window.day === day && startMin >= window.startMin && endMin <= window.endMin
  );
  if (!fits) {
    return {
      code: 'OUTSIDE_AVAILABILITY',
      message: `${teacher.name || 'Teacher'} is outside listed availability on ${getDayLabel(day)} ${formatMinutes12h(startMin)}–${formatMinutes12h(endMin)}.`,
    };
  }
  return null;
}

/**
 * Watermarked, lazy, idempotent lecture materializer for a single batch.
 * Scans ONLY days after `batch.generatedThrough` up to `min(upToDate, batch.endDate)`.
 * Never creates lectures before `max(batch.startDate, slot.validFrom)` or after `slot.validTo`.
 * Safe to run concurrently — uses unique partial index `{ slotId, date }` + `$setOnInsert`.
 */
export async function ensureLecturesForBatch(batchId, upToDate = getTodayIST()) {
  const batch = await Batch.findById(batchId)
    .select('_id startDate endDate status teaching slots generatedThrough')
    .lean();
  if (!batch || batch.status !== 'active') return { created: 0, skipped: true };

  const slots = batch.slots || [];
  if (!slots.length) {
    return { created: 0, generatedThrough: batch.generatedThrough || null };
  }

  // Cap upper bound at batch.endDate when defined.
  const effectiveEnd =
    batch.endDate && batch.endDate < upToDate ? batch.endDate : upToDate;

  // Earliest possible start across all slots.
  const earliestSlotStart = slots
    .map((s) => s.validFrom)
    .filter(Boolean)
    .sort()[0];
  if (!earliestSlotStart) return { created: 0 };

  let start = earliestSlotStart;
  if (batch.startDate && batch.startDate > start) start = batch.startDate;
  if (batch.generatedThrough) {
    const dayAfterWatermark = addDaysIST(batch.generatedThrough, 1);
    if (dayAfterWatermark > start) start = dayAfterWatermark;
  }

  if (start > effectiveEnd) {
    return { created: 0, generatedThrough: batch.generatedThrough };
  }

  const teachingMap = new Map(
    (batch.teaching || []).map((t) => [String(t.subjectId), t.teacherId])
  );

  // Preload blocking events covering [start, effectiveEnd].
  const blockingEvents = await Event.find({
    blocksClasses: true,
    fromDate: { $lte: effectiveEnd },
    toDate: { $gte: start },
    $or: [{ batchIds: { $size: 0 } }, { batchIds: batch._id }],
  })
    .select('_id title blocksClasses fromDate toDate batchIds')
    .lean();

  const ops = [];
  let cursor = start;
  // Safety cap: 400 days per pass prevents runaway loops on malformed dates.
  for (let guard = 0; cursor <= effectiveEnd && guard < 400; guard += 1) {
    const dow = getISTDayOfWeek(cursor);
    const blockingEvent = findBlockingEventForDate(blockingEvents, batch._id, cursor);

    for (const slot of slots) {
      if (slot.day !== dow) continue;
      if (cursor < slot.validFrom) continue;
      if (slot.validTo && cursor > slot.validTo) continue;

      const teacherId = teachingMap.get(String(slot.subjectId));
      if (!teacherId) continue;

      const startAt = istMinutesToUTC(cursor, slot.startMin);
      const endAt = istMinutesToUTC(cursor, slot.endMin);

      ops.push({
        updateOne: {
          filter: { slotId: slot._id, date: cursor },
          update: {
            $setOnInsert: {
              batchId: batch._id,
              subjectId: slot.subjectId,
              teacherId,
              substituteTeacherId: null,
              slotId: slot._id,
              rescheduledFromId: null,
              isExtra: false,
              title: '',
              date: cursor,
              startMin: slot.startMin,
              endMin: slot.endMin,
              startAt,
              endAt,
              status: blockingEvent ? 'cancelled' : 'scheduled',
              cancelledByEventId: blockingEvent ? blockingEvent._id : null,
              cancelReason: blockingEvent ? blockingEvent.title : '',
              cancelRequest: null,
              coverageLogged: false,
              topics: [],
              noNewTopic: false,
              noNewTopicKind: null,
              coverageNote: '',
              loggedBy: null,
              loggedAt: null,
              kind: 'class',
              mode: 'offline',
            },
          },
          upsert: true,
        },
      });
    }

    cursor = addDaysIST(cursor, 1);
  }

  let created = 0;
  if (ops.length > 0) {
    const res = await Lecture.bulkWrite(ops, { ordered: false });
    created = res.upsertedCount || 0;
  }

  // Advance per-batch watermark only forward.
  await Batch.updateOne(
    {
      _id: batch._id,
      $or: [
        { generatedThrough: null },
        { generatedThrough: { $lt: effectiveEnd } },
      ],
    },
    { $set: { generatedThrough: effectiveEnd } }
  );

  return { created, generatedThrough: effectiveEnd };
}

export async function ensureLecturesForBatches(batchIds = [], upToDate = getTodayIST()) {
  const uniqueIds = [...new Set(batchIds.map(String))];
  for (const bid of uniqueIds) {
    await ensureLecturesForBatch(bid, upToDate);
  }
}

/**
 * Checks clashes for a set of proposed recurring slots against:
 *  - other slots in the same batch (overlapping date range & minutes)
 *  - same teacher's slots across ALL active batches
 *  - non-cancelled extra/rescheduled lectures for the batch or teacher on dates within [validFrom, validTo]
 */
export async function checkRecurringSlotsClashes({
  batch,
  candidateSlots = [],
  teachingMap,
  teacherMap,
}) {
  // 1. Intra-batch clashes among candidate slots.
  for (let i = 0; i < candidateSlots.length; i += 1) {
    const a = candidateSlots[i];
    for (let j = i + 1; j < candidateSlots.length; j += 1) {
      const b = candidateSlots[j];
      if (a.day !== b.day) continue;
      if (!dateRangesOverlap(a.validFrom, a.validTo, b.validFrom, b.validTo)) continue;
      if (minutesOverlap(a.startMin, a.endMin, b.startMin, b.endMin)) {
        throw new AppError(
          `Timetable clash within this batch on ${getDayLabel(a.day)} (${formatMinutes12h(a.startMin)}–${formatMinutes12h(a.endMin)} overlaps ${formatMinutes12h(b.startMin)}–${formatMinutes12h(b.endMin)}).`,
          { statusCode: 409, code: 'BATCH_SLOT_CLASH' }
        );
      }
    }
  }

  const teacherIds = [
    ...new Set(
      candidateSlots
        .map((s) => teachingMap.get(String(s.subjectId)))
        .filter(Boolean)
        .map(String)
    ),
  ];

  // 2. Cross-batch teacher clashes across ALL active batches.
  if (teacherIds.length > 0) {
    const otherBatches = await Batch.find({
      _id: { $ne: batch._id },
      status: 'active',
      'teaching.teacherId': {
        $in: teacherIds.map((id) => new mongoose.Types.ObjectId(id)),
      },
    })
      .select('name teaching slots')
      .lean();

    for (const candidate of candidateSlots) {
      const candTeacherId = teachingMap.get(String(candidate.subjectId));
      if (!candTeacherId) continue;
      const candTeacherStr = String(candTeacherId);

      for (const other of otherBatches) {
        const otherTeachingMap = new Map(
          (other.teaching || []).map((t) => [String(t.subjectId), String(t.teacherId)])
        );
        for (const oSlot of other.slots || []) {
          if (otherTeachingMap.get(String(oSlot.subjectId)) !== candTeacherStr) continue;
          if (oSlot.day !== candidate.day) continue;
          if (!dateRangesOverlap(candidate.validFrom, candidate.validTo, oSlot.validFrom, oSlot.validTo)) {
            continue;
          }
          if (minutesOverlap(candidate.startMin, candidate.endMin, oSlot.startMin, oSlot.endMin)) {
            const teacherName = teacherMap.get(candTeacherStr)?.name || 'Teacher';
            throw new AppError(
              `Teacher clash: ${teacherName} is already teaching batch "${other.name}" on ${getDayLabel(oSlot.day)} ${formatMinutes12h(oSlot.startMin)}–${formatMinutes12h(oSlot.endMin)}.`,
              { statusCode: 409, code: 'TEACHER_SLOT_CLASH' }
            );
          }
        }
      }
    }
  }

  // 3. Clash against existing future non-cancelled extra/rescheduled lectures AND substitute duties.
  const openExtraOrSubLectures = await Lecture.find({
    status: { $ne: 'cancelled' },
    date: { $gte: getTodayIST() },
    $or: [
      { isExtra: true, batchId: batch._id },
      ...(teacherIds.length
        ? [
            {
              isExtra: true,
              teacherId: { $in: teacherIds.map((id) => new mongoose.Types.ObjectId(id)) },
            },
            {
              substituteTeacherId: { $in: teacherIds.map((id) => new mongoose.Types.ObjectId(id)) },
            },
          ]
        : []),
    ],
  })
    .select('batchId teacherId substituteTeacherId isExtra date startMin endMin title')
    .lean();

  for (const candidate of candidateSlots) {
    const candTeacherStr = String(teachingMap.get(String(candidate.subjectId)) || '');
    for (const lec of openExtraOrSubLectures) {
      if (lec.date < candidate.validFrom) continue;
      if (candidate.validTo && lec.date > candidate.validTo) continue;
      if (getISTDayOfWeek(lec.date) !== candidate.day) continue;
      if (!minutesOverlap(candidate.startMin, candidate.endMin, lec.startMin, lec.endMin)) {
        continue;
      }
      if (lec.isExtra && String(lec.batchId) === String(batch._id)) {
        throw new AppError(
          `Timetable clash with an extra class on ${lec.date} (${formatMinutes12h(lec.startMin)}–${formatMinutes12h(lec.endMin)}).`,
          { statusCode: 409, code: 'BATCH_SLOT_CLASH' }
        );
      }
      const actualTeacherStr = String(lec.substituteTeacherId || lec.teacherId);
      if (candTeacherStr && actualTeacherStr === candTeacherStr) {
        const teacherName = teacherMap.get(candTeacherStr)?.name || 'Teacher';
        throw new AppError(
          `Teacher clash: ${teacherName} has a class or substitute duty on ${lec.date} (${formatMinutes12h(lec.startMin)}–${formatMinutes12h(lec.endMin)}).`,
          { statusCode: 409, code: 'TEACHER_SLOT_CLASH' }
        );
      }
    }
  }

  // 4. Non-blocking teacher availability warnings.
  const warnings = [];
  for (const candidate of candidateSlots) {
    const tId = String(teachingMap.get(String(candidate.subjectId)) || '');
    const teacher = teacherMap.get(tId);
    const warning = checkTeacherAvailabilityWarning({
      teacher,
      day: candidate.day,
      startMin: candidate.startMin,
      endMin: candidate.endMin,
    });
    if (warning) warnings.push(warning);
  }
  return warnings;
}

/**
 * Checks clashes for a single specific lecture (extra class, reschedule, or teacher reassign)
 * against ALL non-cancelled lectures on that date AND active recurring slots across ALL batches.
 */
export async function checkSpecificLectureClashes({
  batchId,
  teacherId,
  date,
  startMin,
  endMin,
  excludeLectureId = null,
  excludeSlotId = null,
  session = null,
}) {
  const dow = getISTDayOfWeek(date);
  const bObj = new mongoose.Types.ObjectId(batchId);
  const tObj = new mongoose.Types.ObjectId(teacherId);

  // Check ALL non-cancelled lectures on that date for this batch or where this teacher
  // is ACTUALLY teaching (substituteTeacherId if set, else teacherId).
  const lecFilter = {
    date,
    status: { $ne: 'cancelled' },
    $or: [{ batchId: bObj }, { teacherId: tObj }, { substituteTeacherId: tObj }],
  };
  if (excludeLectureId) {
    lecFilter._id = { $ne: new mongoose.Types.ObjectId(excludeLectureId) };
  }

  const lecQuery = Lecture.find(lecFilter)
    .select('batchId teacherId substituteTeacherId slotId startMin endMin')
    .lean();
  if (session) lecQuery.session(session);
  const sameDayLectures = await lecQuery;

  for (const lec of sameDayLectures) {
    if (!minutesOverlap(startMin, endMin, lec.startMin, lec.endMin)) continue;
    if (String(lec.batchId) === String(batchId)) {
      throw new AppError(
        `Batch already has a class on ${date} overlapping ${formatMinutes12h(lec.startMin)}–${formatMinutes12h(lec.endMin)}.`,
        { statusCode: 409, code: 'BATCH_CLASH' }
      );
    }
    const actualTeacherId = String(lec.substituteTeacherId || lec.teacherId);
    if (actualTeacherId === String(teacherId)) {
      throw new AppError(
        `Teacher already has a class on ${date} overlapping ${formatMinutes12h(lec.startMin)}–${formatMinutes12h(lec.endMin)}.`,
        { statusCode: 409, code: 'TEACHER_CLASH' }
      );
    }
  }

  // Also check un-materialized recurring slots covering `date` across ALL active batches.
  const batchQ = Batch.find({
    status: 'active',
    $or: [{ _id: bObj }, { 'teaching.teacherId': tObj }],
  })
    .select('_id name startDate endDate teaching slots')
    .lean();
  if (session) batchQ.session(session);
  const activeBatches = await batchQ;

  const existingSlotIdsOnDate = new Set(
    sameDayLectures.filter((l) => l.slotId).map((l) => String(l.slotId))
  );
  if (excludeSlotId) existingSlotIdsOnDate.add(String(excludeSlotId));

  // If a slot already has ANY lecture doc on `date` that is cancelled OR handed to a substitute,
  // do NOT treat the original teacher's slot as still occupying their time.
  const overrideQ = Lecture.find({
    date,
    slotId: { $type: 'objectId' },
    $or: [{ status: 'cancelled' }, { substituteTeacherId: { $ne: null } }],
  })
    .select('slotId status substituteTeacherId')
    .lean();
  if (session) overrideQ.session(session);
  const overrideSlotDocs = await overrideQ;
  const subbedSlotIds = new Set();
  for (const c of overrideSlotDocs) {
    if (c.status === 'cancelled') {
      existingSlotIdsOnDate.add(String(c.slotId));
    } else if (c.substituteTeacherId) {
      subbedSlotIds.add(String(c.slotId));
    }
  }

  for (const b of activeBatches) {
    if (b.startDate && date < b.startDate) continue;
    if (b.endDate && date > b.endDate) continue;
    const teachingMap = new Map(
      (b.teaching || []).map((t) => [String(t.subjectId), String(t.teacherId)])
    );
    for (const slot of b.slots || []) {
      if (slot.day !== dow) continue;
      if (date < slot.validFrom) continue;
      if (slot.validTo && date > slot.validTo) continue;
      if (existingSlotIdsOnDate.has(String(slot._id))) continue;
      if (!minutesOverlap(startMin, endMin, slot.startMin, slot.endMin)) continue;

      const slotTeacherId = teachingMap.get(String(slot.subjectId));
      if (String(b._id) === String(batchId)) {
        throw new AppError(
          `Batch has a scheduled timetable slot on ${date} (${formatMinutes12h(slot.startMin)}–${formatMinutes12h(slot.endMin)}).`,
          { statusCode: 409, code: 'BATCH_CLASH' }
        );
      }
      if (slotTeacherId === String(teacherId) && !subbedSlotIds.has(String(slot._id))) {
        throw new AppError(
          `Teacher has a scheduled slot in batch "${b.name}" on ${date} (${formatMinutes12h(slot.startMin)}–${formatMinutes12h(slot.endMin)}).`,
          { statusCode: 409, code: 'TEACHER_CLASH' }
        );
      }
    }
  }
}
