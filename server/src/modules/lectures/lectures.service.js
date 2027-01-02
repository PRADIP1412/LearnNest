import mongoose from 'mongoose';
import { Lecture } from '../../models/Lecture.js';
import { Batch } from '../../models/Batch.js';
import { Subject } from '../../models/Subject.js';
import { Enrollment } from '../../models/Enrollment.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  addDaysIST,
  getISTDayOfWeek,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../../utils/clock.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  checkSpecificLectureClashes,
  checkTeacherAvailabilityWarning,
  ensureLecturesForBatches,
  findApprovedLeaveForTeacherOnDate,
  lockTeachersForSchedule,
  notifyStudentsAndParentsForLecture,
} from '../../services/schedule.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';
import { handlePtmConflictOnLectureChange } from '../../services/ptm.service.js';
import {
  isLectureLockedByLogs,
  recalculateLowAttendanceForLecture,
} from '../../services/attendance.service.js';
import { syncLiveLecturePresence } from '../../services/liveClass.service.js';

function isStaffRole(role) {
  return role === 'admin' || role === 'teacher';
}

function serializeLecture(lec, { batchMap, subjectMap, teacherMap, topicNameMap, isStaff, now }) {
  const batch = batchMap?.get(String(lec.batchId));
  const subject = subjectMap?.get(String(lec.subjectId));
  const teacher = teacherMap?.get(String(lec.teacherId));
  const subTeacher = lec.substituteTeacherId
    ? teacherMap?.get(String(lec.substituteTeacherId))
    : null;
  const endAt = new Date(lec.endAt);
  const startAt = new Date(lec.startAt);
  const isNotLogged =
    lec.status !== 'cancelled' && !lec.coverageLogged && endAt < now;
  const canLogCoverage =
    lec.status !== 'cancelled' && now >= startAt;

  const base = {
    id: String(lec._id),
    batchId: String(lec.batchId),
    batchName: batch?.name || '',
    academicYear: batch?.academicYear || '',
    subjectId: String(lec.subjectId),
    subjectName: subject?.name || '',
    teacherId: String(lec.teacherId),
    teacherName: teacher?.name || '',
    substituteTeacherId: lec.substituteTeacherId ? String(lec.substituteTeacherId) : null,
    substituteTeacherName: subTeacher?.name || '',
    slotId: lec.slotId ? String(lec.slotId) : null,
    rescheduledFromId: lec.rescheduledFromId ? String(lec.rescheduledFromId) : null,
    isExtra: Boolean(lec.isExtra),
    title: lec.title || '',
    date: lec.date,
    startMin: lec.startMin,
    endMin: lec.endMin,
    startAt: lec.startAt,
    endAt: lec.endAt,
    status: lec.status,
    cancelReason: lec.cancelReason || '',
    cancelledByEventId: lec.cancelledByEventId ? String(lec.cancelledByEventId) : null,
    coverageLogged: Boolean(lec.coverageLogged),
    attendanceMarked: Boolean(lec.attendanceMarked),
    attendanceRevision: lec.attendanceRevision ?? 0,
    isNotLogged,
    canLogCoverage,
    mode: lec.mode || 'offline',
    youtubeId: lec.youtubeId || '',
    isRecording: Boolean(lec.isRecording),
    hasRecording: Boolean((lec.recordingParts || []).length > 0),
    recordingPartsCount: (lec.recordingParts || []).length,
    liveSuggestionsIncomplete: Boolean(lec.liveSuggestionsIncomplete),
    canStartLive:
      lec.status !== 'cancelled' &&
      now.getTime() >= startAt.getTime() - 10 * 60 * 1000 &&
      (lec.status === 'scheduled' ||
        (lec.status === 'completed' && Boolean(lec.liveStartedAt) && now < endAt)),
    canJoinLive: lec.status === 'live',
    topics: (lec.topics || []).map((t) => ({
      topicId: String(t.topicId),
      name: topicNameMap?.get(String(t.topicId)) || '',
      status: t.status,
    })),
    noNewTopic: Boolean(lec.noNewTopic),
    noNewTopicKind: lec.noNewTopicKind || null,
    loggedAt: lec.loggedAt || null,
  };

  // Coverage notes and teacher cancellation reports are STAFF ONLY.
  if (isStaff) {
    base.coverageNote = lec.coverageNote || '';
    base.cancelRequest = lec.cancelRequest
      ? {
          requestedBy: String(lec.cancelRequest.requestedBy),
          requestedAt: lec.cancelRequest.requestedAt,
          reason: lec.cancelRequest.reason,
          status: lec.cancelRequest.status,
          decidedAt: lec.cancelRequest.decidedAt || null,
        }
      : null;
  }

  return base;
}

async function hydrateLecturesMeta(lectures = []) {
  const batchIds = [...new Set(lectures.map((l) => String(l.batchId)))];
  const subjectIds = [...new Set(lectures.map((l) => String(l.subjectId)))];
  const teacherIds = [
    ...new Set(
      lectures
        .flatMap((l) => [l.teacherId, l.substituteTeacherId])
        .filter(Boolean)
        .map(String)
    ),
  ];

  const [batches, subjects, teachers] = await Promise.all([
    batchIds.length
      ? Batch.find({ _id: { $in: batchIds } }).select('name academicYear courseId status').lean()
      : [],
    subjectIds.length
      ? Subject.find({ _id: { $in: subjectIds } }).select('name units').lean()
      : [],
    teacherIds.length
      ? User.find({ _id: { $in: teacherIds } }).select('name username').lean()
      : [],
  ]);

  const topicNameMap = new Map();
  for (const s of subjects) {
    for (const u of s.units || []) {
      for (const t of u.topics || []) {
        topicNameMap.set(String(t._id), t.name);
      }
    }
  }

  return {
    batchMap: new Map(batches.map((b) => [String(b._id), b])),
    subjectMap: new Map(subjects.map((s) => [String(s._id), s])),
    teacherMap: new Map(teachers.map((t) => [String(t._id), t])),
    topicNameMap,
  };
}

async function getScopeForUser(user) {
  if (user.role === 'admin') {
    const activeBatches = await Batch.find({ status: 'active' }).select('_id').lean();
    return {
      batchIds: activeBatches.map((b) => b._id),
      isAdmin: true,
      subjectFilterMap: null,
    };
  }
  if (user.role === 'teacher') {
    const batches = await Batch.find({ status: 'active', 'teaching.teacherId': user._id })
      .select('_id')
      .lean();
    return {
      batchIds: batches.map((b) => b._id),
      isTeacher: true,
      subjectFilterMap: null,
    };
  }
  if (user.role === 'student' || user.role === 'parent') {
    let studentIds = [user._id];
    if (user.role === 'parent') {
      const children = await User.find({ role: 'student', 'studentProfile.parentIds': user._id })
        .select('_id')
        .lean();
      studentIds = children.map((c) => c._id);
      if (!studentIds.length) return { batchIds: [], subjectFilterMap: new Map() };
    }
    const enrollments = await Enrollment.find({
      studentId: { $in: studentIds },
      status: 'active',
    })
      .select('batchId subjectIds')
      .lean();
    const subjectFilterMap = new Map(); // batchId -> Set | null (null = all subjects)
    for (const enr of enrollments) {
      const bid = String(enr.batchId);
      if (!enr.subjectIds || enr.subjectIds.length === 0) {
        subjectFilterMap.set(bid, null);
      } else if (subjectFilterMap.get(bid) !== null) {
        const set = subjectFilterMap.get(bid) || new Set();
        for (const sid of enr.subjectIds) set.add(String(sid));
        subjectFilterMap.set(bid, set);
      }
    }
    return {
      batchIds: [...subjectFilterMap.keys()].map((id) => new mongoose.Types.ObjectId(id)),
      subjectFilterMap,
    };
  }
  return { batchIds: [], subjectFilterMap: new Map() };
}

export async function listLectures({ query, user }) {
  const { page, limit, skip } = parsePagination(query);
  const now = getNow();
  const todayIST = getTodayIST();
  const scope = await getScopeForUser(user);

  // Determine watermarked generation target (today, or up to +14d when viewing upcoming week).
  const maxUpcoming = addDaysIST(todayIST, 14);
  const requestedEnd = query.date || query.toDate || todayIST;
  const genUpTo = requestedEnd > todayIST
    ? (requestedEnd < maxUpcoming ? requestedEnd : maxUpcoming)
    : todayIST;

  const batchesToEnsure = query.batchId
    ? [query.batchId]
    : scope.batchIds;
  if (batchesToEnsure.length > 0) {
    await ensureLecturesForBatches(batchesToEnsure, genUpTo);
  }

  // Standalone uploaded videos (kind: 'video') never appear in timetable/class lists.
  const filter = { kind: { $ne: 'video' } };
  if (user.role === 'teacher') {
    filter.$or = [{ teacherId: user._id }, { substituteTeacherId: user._id }];
    if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);
  } else if (user.role === 'admin') {
    if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);
    if (query.teacherId) filter.teacherId = new mongoose.Types.ObjectId(query.teacherId);
  } else {
    if (!scope.batchIds.length) {
      return { lectures: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    const allowedBatchSet = new Set(scope.batchIds.map(String));
    if (query.batchId && !allowedBatchSet.has(String(query.batchId))) {
      throw new AppError('You do not have access to this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const effectiveBatchIds = query.batchId
      ? [new mongoose.Types.ObjectId(query.batchId)]
      : scope.batchIds;

    // Apply enrolled subjectIds filtering per batch.
    const orClauses = [];
    for (const bid of effectiveBatchIds) {
      const set = scope.subjectFilterMap.get(String(bid));
      if (set === null) {
        orClauses.push({ batchId: bid });
      } else if (set && set.size > 0) {
        orClauses.push({
          batchId: bid,
          subjectId: { $in: [...set].map((id) => new mongoose.Types.ObjectId(id)) },
        });
      }
    }
    if (!orClauses.length) {
      return { lectures: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    filter.$or = orClauses;
  }

  if (query.subjectId) filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.status) filter.status = query.status;
  if (query.date) {
    filter.date = query.date;
  } else if (query.fromDate || query.toDate) {
    filter.date = {};
    if (query.fromDate) filter.date.$gte = query.fromDate;
    if (query.toDate) filter.date.$lte = query.toDate;
  }
  if (query.unloggedOnly) {
    filter.status = { $ne: 'cancelled' };
    filter.coverageLogged = false;
    filter.endAt = { $lt: now };
  }
  if (query.pendingCancelRequests && user.role === 'admin') {
    filter['cancelRequest.status'] = 'pending';
  }

  const [lectures, total] = await Promise.all([
    Lecture.find(filter)
      .sort({ date: -1, startMin: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Lecture.countDocuments(filter),
  ]);

  const maps = await hydrateLecturesMeta(lectures);
  const staff = isStaffRole(user.role);

  return {
    lectures: lectures.map((l) => serializeLecture(l, { ...maps, isStaff: staff, now })),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getLectureById({ lectureId, user }) {
  let lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  // Check auto-end on read if the server slept.
  if (lecture.status === 'live') {
    await syncLiveLecturePresence(lecture._id).catch(() => {});
    lecture = await Lecture.findById(lectureId).lean();
  }

  if (user.role === 'teacher') {
    const isAssigned =
      String(lecture.teacherId) === String(user._id) ||
      (lecture.substituteTeacherId && String(lecture.substituteTeacherId) === String(user._id));
    if (!isAssigned) {
      throw new AppError('You do not have access to this lecture.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (user.role === 'student' || user.role === 'parent') {
    const scope = await getScopeForUser(user);
    const bid = String(lecture.batchId);
    if (!scope.subjectFilterMap.has(bid)) {
      throw new AppError('You do not have access to this lecture.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const allowedSubjects = scope.subjectFilterMap.get(bid);
    if (allowedSubjects !== null && !allowedSubjects.has(String(lecture.subjectId))) {
      throw new AppError('You do not have access to this lecture.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }

  const maps = await hydrateLecturesMeta([lecture]);
  return serializeLecture(lecture, {
    ...maps,
    isStaff: isStaffRole(user.role),
    now: getNow(),
  });
}

export async function createExtraLecture({ actorId, data }) {
  const batch = await Batch.findById(data.batchId).lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (batch.status !== 'active') {
    throw new AppError('Cannot schedule classes on an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const subject = await Subject.findById(data.subjectId).select('_id name status courseId').lean();
  if (!subject || subject.status !== 'active') {
    throw new AppError('Cannot schedule classes for an archived or missing subject.', {
      statusCode: 400,
      code: 'SUBJECT_ARCHIVED',
    });
  }

  const teachingEntry = (batch.teaching || []).find(
    (t) => String(t.subjectId) === String(subject._id)
  );
  if (!teachingEntry) {
    throw new AppError('Assign a teacher to this subject in the batch before scheduling a class.', {
      statusCode: 400,
      code: 'SUBJECT_NOT_ASSIGNED',
    });
  }

  let created;
  let availWarning = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await lockTeachersForSchedule([teachingEntry.teacherId], session);

      await checkSpecificLectureClashes({
        batchId: batch._id,
        teacherId: teachingEntry.teacherId,
        date: data.date,
        startMin: data.startMin,
        endMin: data.endMin,
        session,
      });

      const teacher = await User.findById(teachingEntry.teacherId)
        .select('_id name teacherProfile.availability')
        .session(session)
        .lean();
      availWarning = checkTeacherAvailabilityWarning({
        teacher,
        day: getISTDayOfWeek(data.date),
        startMin: data.startMin,
        endMin: data.endMin,
      });

      const [doc] = await Lecture.create(
        [
          {
            batchId: batch._id,
            subjectId: subject._id,
            teacherId: teachingEntry.teacherId,
            isExtra: true,
            title: data.title || 'Extra Class',
            date: data.date,
            startMin: data.startMin,
            endMin: data.endMin,
            startAt: istMinutesToUTC(data.date, data.startMin),
            endAt: istMinutesToUTC(data.date, data.endMin),
            status: 'scheduled',
          },
        ],
        { session }
      );
      created = doc.toObject();

      await recordActivity({
        actorId,
        action: 'lecture.create_extra',
        entity: 'lectures',
        entityId: created._id,
        after: {
          batchId: String(batch._id),
          subjectId: String(subject._id),
          date: data.date,
          startMin: data.startMin,
          endMin: data.endMin,
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const maps = await hydrateLecturesMeta([created]);
  await handlePtmConflictOnLectureChange({
    teacherIds: [created.teacherId],
    date: created.date,
    startMin: created.startMin,
    endMin: created.endMin,
    kind: 'class',
    refId: created._id,
    label: created.title || 'Extra class',
    actorId,
  });
  return {
    lecture: serializeLecture(created, { ...maps, isStaff: true, now: getNow() }),
    warnings: availWarning ? [availWarning] : [],
  };
}

export async function updateLecture({ actorId, lectureId, data }) {
  const existing = await Lecture.findById(lectureId).lean();
  if (!existing) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const batch = await Batch.findById(existing.batchId).select('_id status').lean();
  if (!batch || batch.status !== 'active') {
    throw new AppError('Cannot modify classes on an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const now = getNow();

  if (data.action === 'reschedule') {
    if (existing.status === 'live') {
      throw new AppError('A live class cannot be rescheduled. End the class first.', {
        statusCode: 409,
        code: 'LECTURE_IS_LIVE',
      });
    }
    if (isLectureLockedByLogs(existing)) {
      throw new AppError('Classes with logged topics or marked attendance cannot be rescheduled.', {
        statusCode: 400,
        code: 'LOGGED_LECTURE_CANNOT_RESCHEDULE',
      });
    }
    if (existing.status === 'cancelled') {
      throw new AppError('Cancelled lectures cannot be rescheduled. Restore first if needed.', {
        statusCode: 400,
        code: 'LECTURE_CANCELLED',
      });
    }

    const newStartAt = istMinutesToUTC(data.date, data.startMin);
    const newEndAt = istMinutesToUTC(data.date, data.endMin);

    if (existing.coverageLogged && newStartAt > now) {
      throw new AppError('A logged lecture cannot be moved into the future.', {
        statusCode: 400,
        code: 'LOGGED_LECTURE_CANNOT_MOVE_TO_FUTURE',
      });
    }

    // Recheck substitute eligibility at the new time/date; clear if unavailable/on leave/clashing!
    let nextSubstituteId = existing.substituteTeacherId || null;
    const warnings = [];
    const clearedSubstituteId = nextSubstituteId ? String(nextSubstituteId) : null;
    let substituteWasCleared = false;

    const session = await mongoose.startSession();
    let resultDoc;
    try {
      await session.withTransaction(async () => {
        await lockTeachersForSchedule(
          [existing.teacherId, existing.substituteTeacherId],
          session
        );

        if (nextSubstituteId) {
          const subLeave = await findApprovedLeaveForTeacherOnDate(nextSubstituteId, data.date, { session });
          if (subLeave) {
            nextSubstituteId = null;
            substituteWasCleared = true;
            warnings.push({ code: 'SUBSTITUTE_CLEARED', message: 'Assigned substitute is on leave on the new date and was cleared.' });
          } else {
            try {
              await checkSpecificLectureClashes({
                batchId: existing.batchId,
                teacherId: nextSubstituteId,
                date: data.date,
                startMin: data.startMin,
                endMin: data.endMin,
                excludeLectureId: existing._id,
                excludeSlotId: existing.date === data.date ? existing.slotId : null,
                session,
              });
            } catch {
              nextSubstituteId = null;
              substituteWasCleared = true;
              warnings.push({ code: 'SUBSTITUTE_CLEARED', message: 'Assigned substitute has a clash on the new slot and was cleared.' });
            }
          }
        }

        // Check actual teacher (remaining substitute or primary teacher) for clashes.
        await checkSpecificLectureClashes({
          batchId: existing.batchId,
          teacherId: nextSubstituteId || existing.teacherId,
          date: data.date,
          startMin: data.startMin,
          endMin: data.endMin,
          excludeLectureId: existing._id,
          excludeSlotId: existing.date === data.date ? existing.slotId : null,
          session,
        });

        const teacher = await User.findById(nextSubstituteId || existing.teacherId)
          .select('_id name teacherProfile.availability')
          .session(session)
          .lean();
        const availWarning = checkTeacherAvailabilityWarning({
          teacher,
          day: getISTDayOfWeek(data.date),
          startMin: data.startMin,
          endMin: data.endMin,
        });
        if (availWarning) warnings.push(availWarning);

        if (existing.slotId) {
          const cancelled = await Lecture.findOneAndUpdate(
            {
              _id: existing._id,
              status: { $ne: 'cancelled' },
              coverageLogged: false,
              attendanceMarked: { $ne: true },
            },
            {
              $set: {
                status: 'cancelled',
                substituteTeacherId: null,
                cancelReason: data.reason ? `rescheduled: ${data.reason}` : 'rescheduled',
                cancelledByEventId: null,
                cancelledByLeaveId: null,
              },
              $inc: { coverVersion: 1 },
            },
            { returnDocument: 'after', session }
          ).lean();
          if (!cancelled) {
            throw new AppError('Lecture could not be rescheduled because its state changed.', {
              statusCode: 409,
              code: 'LECTURE_STATE_CONFLICT',
            });
          }

          const [createdExtra] = await Lecture.create(
            [
              {
                batchId: existing.batchId,
                subjectId: existing.subjectId,
                teacherId: existing.teacherId,
                substituteTeacherId: nextSubstituteId,
                rescheduledFromId: existing._id,
                isExtra: true,
                title: existing.title || 'Rescheduled Class',
                date: data.date,
                startMin: data.startMin,
                endMin: data.endMin,
                startAt: newStartAt,
                endAt: newEndAt,
                status: 'scheduled',
                coverVersion: nextSubstituteId ? 1 : 0,
              },
            ],
            { session }
          );
          resultDoc = createdExtra.toObject();
        } else {
          resultDoc = await Lecture.findByIdAndUpdate(
            existing._id,
            {
              $set: {
                date: data.date,
                startMin: data.startMin,
                endMin: data.endMin,
                startAt: newStartAt,
                endAt: newEndAt,
                substituteTeacherId: nextSubstituteId,
              },
              $inc: { coverVersion: 1 },
            },
            { returnDocument: 'after', session }
          ).lean();
        }

        await recordActivity({
          actorId,
          action: 'lecture.reschedule',
          entity: 'lectures',
          entityId: existing._id,
          before: { date: existing.date, startMin: existing.startMin, endMin: existing.endMin, substituteTeacherId: clearedSubstituteId },
          after: {
            newLectureId: String(resultDoc._id),
            date: data.date,
            startMin: data.startMin,
            endMin: data.endMin,
            substituteCleared: substituteWasCleared,
          },
          session,
        });
      });
    } finally {
      await session.endSession();
    }

    if (substituteWasCleared && clearedSubstituteId) {
      await notifyUserWithPrefs({
        userId: clearedSubstituteId,
        type: 'cover_removed',
        title: 'Cover class rescheduled',
        body: `A substituted class on ${existing.date} was rescheduled and you were removed due to leave/clash.`,
        link: '/teacher/classes',
        dedupeKey: `resched_clear:${existing._id}:v${resultDoc.coverVersion || 1}:sub:${clearedSubstituteId}`,
      });
    }

    const maps = await hydrateLecturesMeta([resultDoc]);
    await handlePtmConflictOnLectureChange({
      teacherIds: [resultDoc.substituteTeacherId || resultDoc.teacherId],
      date: resultDoc.date,
      startMin: resultDoc.startMin,
      endMin: resultDoc.endMin,
      kind: 'class',
      refId: resultDoc._id,
      label: resultDoc.title || 'Rescheduled class',
      actorId,
    });
    return {
      lecture: serializeLecture(resultDoc, { ...maps, isStaff: true, now }),
      ...(existing.slotId ? { originalCancelledId: String(existing._id) } : {}),
      warnings,
    };
  }

  if (data.action === 'cancel') {
    if (existing.status === 'live') {
      throw new AppError('A live class cannot be cancelled. End the class first.', {
        statusCode: 409,
        code: 'LECTURE_IS_LIVE',
      });
    }
    if (isLectureLockedByLogs(existing) && !data.confirmSyllabusEffect) {
      throw new AppError(
        'This class has logged syllabus coverage or marked attendance. Confirm cancellation to recalculate progress, attendance percentages, and missed topics.',
        { statusCode: 409, code: 'CONFIRM_SYLLABUS_EFFECT_REQUIRED' }
      );
    }

    const prevSubId = existing.substituteTeacherId ? String(existing.substituteTeacherId) : null;
    const updated = await Lecture.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          status: 'cancelled',
          cancelReason: data.reason || 'Cancelled by admin',
          cancelledByEventId: null, // manual cancel — never auto-restored by holiday delete
          cancelledByLeaveId: null,
        },
        $inc: { coverVersion: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    await recordActivity({
      actorId,
      action: 'lecture.cancel',
      entity: 'lectures',
      entityId: existing._id,
      before: { status: existing.status, coverageLogged: Boolean(existing.coverageLogged) },
      after: { status: 'cancelled', reason: updated.cancelReason },
    });

    if (prevSubId) {
      await notifyUserWithPrefs({
        userId: prevSubId,
        type: 'class_cancelled',
        title: 'Cover class cancelled',
        body: `Your cover class on ${existing.date} has been cancelled.`,
        link: '/teacher/classes',
        dedupeKey: `lec_cancel:${existing._id}:v${updated.coverVersion}:sub:${prevSubId}`,
      });
    }
    await notifyStudentsAndParentsForLecture({
      lecture: updated,
      type: 'class_cancelled',
      title: 'Class cancelled',
      body: `The class on ${existing.date} has been cancelled.`,
      dedupePrefix: `lec_cancel:${existing._id}:v${updated.coverVersion}:sp`,
    });

    if (existing.attendanceMarked) {
      await recalculateLowAttendanceForLecture({ lectureId: existing._id });
    }

    const maps = await hydrateLecturesMeta([updated]);
    return {
      lecture: serializeLecture(updated, { ...maps, isStaff: true, now }),
      warnings: [],
    };
  }

  if (data.action === 'restore') {
    if (isLectureLockedByLogs(existing) && !data.confirmSyllabusEffect) {
      throw new AppError(
        'Restoring this logged class will re-include its topics and attendance in percentages, alerts, and missed topics. Please confirm.',
        { statusCode: 409, code: 'CONFIRM_SYLLABUS_EFFECT_REQUIRED' }
      );
    }

    const warnings = [];
    let nextSubId = existing.substituteTeacherId || null;
    const session = await mongoose.startSession();
    let updated;
    try {
      await session.withTransaction(async () => {
        await lockTeachersForSchedule([existing.teacherId, nextSubId], session);

        if (nextSubId) {
          const subLeave = await findApprovedLeaveForTeacherOnDate(nextSubId, existing.date, { session });
          const subUser = await User.findById(nextSubId).select('status teacherProfile.subjectIds').session(session).lean();
          const subQualified = subUser && subUser.status === 'active' && (subUser.teacherProfile?.subjectIds || []).map(String).includes(String(existing.subjectId));
          if (!subQualified || subLeave) {
            nextSubId = null;
            warnings.push({ code: 'SUBSTITUTE_CLEARED', message: 'Previous substitute is no longer eligible and was cleared on restore.' });
          } else {
            try {
              await checkSpecificLectureClashes({
                batchId: existing.batchId,
                teacherId: nextSubId,
                date: existing.date,
                startMin: existing.startMin,
                endMin: existing.endMin,
                excludeLectureId: existing._id,
                excludeSlotId: existing.slotId || null,
                session,
              });
            } catch {
              nextSubId = null;
              warnings.push({ code: 'SUBSTITUTE_CLEARED', message: 'Previous substitute now has a clash and was cleared on restore.' });
            }
          }
        }

        await checkSpecificLectureClashes({
          batchId: existing.batchId,
          teacherId: nextSubId || existing.teacherId,
          date: existing.date,
          startMin: existing.startMin,
          endMin: existing.endMin,
          excludeLectureId: existing._id,
          excludeSlotId: existing.slotId || null,
          session,
        });

        updated = await Lecture.findByIdAndUpdate(
          existing._id,
          {
            $set: {
              status: existing.coverageLogged || existing.attendanceMarked ? 'completed' : 'scheduled',
              substituteTeacherId: nextSubId,
              cancelReason: '',
              cancelledByEventId: null,
              cancelledByLeaveId: null,
            },
            $inc: { coverVersion: 1 },
          },
          { returnDocument: 'after', session }
        ).lean();

        await recordActivity({
          actorId,
          action: 'lecture.restore',
          entity: 'lectures',
          entityId: existing._id,
          before: { status: existing.status },
          after: { status: updated.status, substituteCleared: Boolean(existing.substituteTeacherId && !nextSubId) },
          session,
        });
      });
    } finally {
      await session.endSession();
    }

    const maps = await hydrateLecturesMeta([updated]);
    if (existing.attendanceMarked) {
      await recalculateLowAttendanceForLecture({ lectureId: existing._id });
    }
    return {
      lecture: serializeLecture(updated, { ...maps, isStaff: true, now }),
      warnings,
    };
  }

  throw new AppError('Unsupported lecture action.', { statusCode: 400, code: 'INVALID_ACTION' });
}

export async function logLectureCoverage({ actor, lectureId, data }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (actor.role === 'teacher') {
    // With a substitute assigned, ONLY the substitute or admin may log coverage!
    const effectiveTeacherId = lecture.substituteTeacherId || lecture.teacherId;
    if (String(effectiveTeacherId) !== String(actor._id)) {
      throw new AppError(
        lecture.substituteTeacherId
          ? 'Only the assigned substitute teacher or an admin can log coverage for this class.'
          : 'Only the assigned teacher or an admin can log coverage for this class.',
        { statusCode: 403, code: 'FORBIDDEN' }
      );
    }
  } else if (actor.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  if (lecture.status === 'cancelled') {
    throw new AppError('Cannot log coverage for a cancelled lecture.', {
      statusCode: 400,
      code: 'LECTURE_CANCELLED',
    });
  }

  const now = getNow();
  if (now < new Date(lecture.startAt)) {
    throw new AppError('Coverage can only be logged after the class start time.', {
      statusCode: 400,
      code: 'LECTURE_NOT_STARTED',
    });
  }

  const batch = await Batch.findById(lecture.batchId).select('status').lean();
  if (!batch || batch.status !== 'active') {
    throw new AppError('Cannot log coverage on an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  if (data.noNewTopic) {
    if (!data.noNewTopicKind) {
      throw new AppError('Select a reason (revision, test, doubt, or other) for "No new topic".', {
        statusCode: 400,
        code: 'NO_NEW_TOPIC_KIND_REQUIRED',
      });
    }
    if (!data.coverageNote || data.coverageNote.trim().length < 2) {
      throw new AppError('Please add a brief note when marking "No new topic".', {
        statusCode: 400,
        code: 'COVERAGE_NOTE_REQUIRED',
      });
    }
  } else {
    if (!data.topics || data.topics.length === 0) {
      throw new AppError('Select at least one topic, or mark "No new topic".', {
        statusCode: 400,
        code: 'TOPICS_REQUIRED',
      });
    }
    const seen = new Set();
    for (const t of data.topics) {
      if (seen.has(t.topicId)) {
        throw new AppError('Duplicate topic in coverage list.', {
          statusCode: 400,
          code: 'DUPLICATE_TOPIC_ID',
        });
      }
      seen.add(t.topicId);
    }

    const subject = await Subject.findById(lecture.subjectId).select('status units').lean();
    if (!subject) {
      throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    const existingTopicIds = new Set((lecture.topics || []).map((t) => String(t.topicId)));
    const topicMeta = new Map();
    for (const u of subject.units || []) {
      for (const t of u.topics || []) {
        topicMeta.set(String(t._id), {
          active: u.status !== 'retired' && t.status !== 'retired',
        });
      }
    }
    for (const item of data.topics) {
      const meta = topicMeta.get(item.topicId);
      if (!meta) {
        throw new AppError('One or more selected topics do not belong to this subject.', {
          statusCode: 400,
          code: 'INVALID_TOPIC_ID',
        });
      }
      if (!meta.active && !existingTopicIds.has(item.topicId)) {
        throw new AppError('Retired topics cannot be newly logged.', {
          statusCode: 400,
          code: 'TOPIC_RETIRED',
        });
      }
    }
  }

  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    {
      $set: {
        status: 'completed',
        coverageLogged: true,
        topics: data.noNewTopic
          ? []
          : data.topics.map((t) => ({
              topicId: new mongoose.Types.ObjectId(t.topicId),
              status: t.status,
            })),
        noNewTopic: Boolean(data.noNewTopic),
        noNewTopicKind: data.noNewTopic ? data.noNewTopicKind : null,
        coverageNote: data.coverageNote || '',
        // Preserve first-logged timestamp & logger on later edits so on-time entries never turn late (FE4 Addition #9).
        ...(lecture.coverageLogged && lecture.loggedAt
          ? {
              coverageEditedBy: actor._id,
              coverageEditedAt: now,
            }
          : {
              loggedBy: actor._id,
              loggedAt: now,
            }),
        // Clear any pending cancellation request once logged.
        ...(lecture.cancelRequest?.status === 'pending' ? { cancelRequest: null } : {}),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.log_coverage',
    entity: 'lectures',
    entityId: lecture._id,
    after: {
      noNewTopic: updated.noNewTopic,
      noNewTopicKind: updated.noNewTopicKind,
      topicCount: (updated.topics || []).length,
    },
  });

  const maps = await hydrateLecturesMeta([updated]);
  return serializeLecture(updated, { ...maps, isStaff: true, now });
}

export async function reportLectureCancelled({ actor, lectureId, reason }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const effectiveTeacherId = lecture.substituteTeacherId || lecture.teacherId;
  if (String(effectiveTeacherId) !== String(actor._id)) {
    throw new AppError(
      lecture.substituteTeacherId
        ? 'Only the assigned substitute teacher can report this class.'
        : 'Only the assigned teacher can report this class.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }
  if (lecture.status === 'cancelled') {
    throw new AppError('This lecture is already cancelled.', {
      statusCode: 400,
      code: 'LECTURE_CANCELLED',
    });
  }
  if (isLectureLockedByLogs(lecture)) {
    throw new AppError('Classes with logged topics or marked attendance cannot be reported as not held.', {
      statusCode: 400,
      code: 'LECTURE_ALREADY_LOGGED',
    });
  }
  if (lecture.status === 'live') {
    throw new AppError('A live class cannot be reported as not held.', {
      statusCode: 409,
      code: 'LECTURE_IS_LIVE',
    });
  }
  if (new Date(lecture.endAt) >= getNow()) {
    throw new AppError('Only past unlogged classes can be reported as not held.', {
      statusCode: 400,
      code: 'LECTURE_NOT_PAST',
    });
  }

  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    {
      $set: {
        cancelRequest: {
          requestedBy: actor._id,
          requestedAt: getNow(),
          reason,
          status: 'pending',
          decidedBy: null,
          decidedAt: null,
        },
      },
    },
    { returnDocument: 'after' }
  ).lean();

  await recordActivity({
    actorId: actor._id,
    action: 'lecture.report_cancelled',
    entity: 'lectures',
    entityId: lecture._id,
    after: { reason },
  });

  const maps = await hydrateLecturesMeta([updated]);
  return serializeLecture(updated, { ...maps, isStaff: true, now: getNow() });
}

export async function confirmCancelRequest({ actorId, lectureId, decision }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!lecture.cancelRequest || lecture.cancelRequest.status !== 'pending') {
    throw new AppError('No pending cancellation report exists for this lecture.', {
      statusCode: 409,
      code: 'NO_PENDING_CANCEL_REQUEST',
    });
  }

  const now = getNow();
  const update =
    decision === 'approve'
      ? {
          status: 'cancelled',
          cancelReason: lecture.cancelRequest.reason,
          cancelledByEventId: null,
          'cancelRequest.status': 'approved',
          'cancelRequest.decidedBy': actorId,
          'cancelRequest.decidedAt': now,
        }
      : {
          'cancelRequest.status': 'rejected',
          'cancelRequest.decidedBy': actorId,
          'cancelRequest.decidedAt': now,
        };

  const updated = await Lecture.findByIdAndUpdate(
    lecture._id,
    { $set: update },
    { returnDocument: 'after' }
  ).lean();

  await recordActivity({
    actorId,
    action: `lecture.cancel_request_${decision}`,
    entity: 'lectures',
    entityId: lecture._id,
    after: { decision, status: updated.status },
  });

  const maps = await hydrateLecturesMeta([updated]);
  return serializeLecture(updated, { ...maps, isStaff: true, now });
}

/**
 * Returns students taking THIS lecture's subject only (empty subjectIds means all).
 * Substitute teacher access expires once logged OR 48 hours after class ends (whichever is later).
 */
export async function getLectureStudents({ lectureId, user }) {
  const lecture = await Lecture.findById(lectureId).lean();
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (user.role === 'teacher') {
    const isPrimary = String(lecture.teacherId) === String(user._id);
    const isSub =
      lecture.substituteTeacherId &&
      String(lecture.substituteTeacherId) === String(user._id);
    if (!isPrimary && !isSub) {
      throw new AppError('You do not have access to this class roster.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    if (isSub && !isPrimary) {
      const graceEnd = new Date(new Date(lecture.endAt).getTime() + 48 * 60 * 60 * 1000);
      if (lecture.coverageLogged && getNow() > graceEnd) {
        throw new AppError('Substitute roster access has expired.', {
          statusCode: 403,
          code: 'SUBSTITUTE_ACCESS_EXPIRED',
        });
      }
    }
  } else if (user.role !== 'admin') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const enrollments = await Enrollment.find({
    batchId: lecture.batchId,
    status: 'active',
    $or: [{ subjectIds: { $size: 0 } }, { subjectIds: lecture.subjectId }],
  })
    .select('studentId')
    .lean();
  const sIds = enrollments.map((e) => e.studentId);
  const students = sIds.length
    ? await User.find({ _id: { $in: sIds }, status: 'active' })
        .select('name username studentProfile.admissionNo')
        .sort({ name: 1 })
        .lean()
    : [];

  return {
    lectureId: String(lecture._id),
    students: students.map((s) => ({
      studentId: String(s._id),
      name: s.name,
      username: s.username,
      admissionNo: s.studentProfile?.admissionNo || '',
    })),
  };
}
