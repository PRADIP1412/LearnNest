import mongoose from 'mongoose';
import { Batch } from '../../models/Batch.js';
import { Course } from '../../models/Course.js';
import { Subject } from '../../models/Subject.js';
import { Enrollment } from '../../models/Enrollment.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { escapeRegex } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';
import { Lecture } from '../../models/Lecture.js';
import {
  addDaysIST,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../../utils/clock.js';
import {
  checkRecurringSlotsClashes,
  checkSpecificLectureClashes,
  ensureLecturesForBatch,
  lockTeachersForSchedule,
} from '../../services/schedule.service.js';
import { notifyUserWithPrefs } from '../../services/notification.service.js';
import { reassignDoubtsOnTeacherChange } from '../../services/doubts.service.js';
import {
  cancelBookedPtmsForBatchTeacherRemoved,
  handlePtmConflictOnTimetableSave,
} from '../../services/ptm.service.js';
import { computeBatchProgress } from '../../services/progress.service.js';

async function validateTeachingAssignments({ courseId, teaching = [], existingTeaching = [] }) {
  if (!teaching.length) return [];

  const seenSubjects = new Set();
  const subjectIds = [];
  const teacherIds = [];

  for (const item of teaching) {
    const sId = String(item.subjectId);
    const tId = String(item.teacherId);
    if (seenSubjects.has(sId)) {
      throw new AppError('Only one teacher can be assigned per subject in a batch.', {
        statusCode: 400,
        code: 'DUPLICATE_TEACHING_SUBJECT',
        fields: { teaching: 'Each subject can only have one assigned teacher' },
      });
    }
    seenSubjects.add(sId);
    subjectIds.push(sId);
    teacherIds.push(tId);
  }

  const existingPairs = new Set(
    existingTeaching.map((item) => `${String(item.subjectId)}:${String(item.teacherId)}`)
  );

  const uniqueTeacherIds = [...new Set(teacherIds)];
  const [subjects, teachers] = await Promise.all([
    Subject.find({ _id: { $in: subjectIds } })
      .select('_id courseId name status')
      .lean(),
    User.find({ _id: { $in: uniqueTeacherIds } })
      .select('_id name role status teacherProfile.subjectIds')
      .lean(),
  ]);

  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));

  const validated = [];
  for (const item of teaching) {
    const sId = String(item.subjectId);
    const tId = String(item.teacherId);
    const subject = subjectMap.get(sId);
    if (!subject) {
      throw new AppError('Assigned subject not found.', {
        statusCode: 400,
        code: 'INVALID_SUBJECT',
      });
    }
    if (String(subject.courseId) !== String(courseId)) {
      throw new AppError(
        `Subject "${subject.name}" does not belong to the batch's course.`,
        { statusCode: 400, code: 'SUBJECT_COURSE_MISMATCH' }
      );
    }
    const wasAlreadyAssigned = existingPairs.has(`${sId}:${tId}`);
    if (subject.status !== 'active' && !wasAlreadyAssigned) {
      throw new AppError(`Subject "${subject.name}" is archived and cannot be assigned.`, {
        statusCode: 400,
        code: 'SUBJECT_ARCHIVED',
      });
    }

    const teacher = teacherMap.get(tId);
    if (!teacher || teacher.role !== 'teacher') {
      throw new AppError('Assigned user must be a teacher account.', {
        statusCode: 400,
        code: 'INVALID_TEACHER',
      });
    }
    if (teacher.status !== 'active') {
      throw new AppError(`Teacher "${teacher.name}" is inactive and cannot be assigned.`, {
        statusCode: 400,
        code: 'TEACHER_INACTIVE',
      });
    }
    const qualifiedIds = (teacher.teacherProfile?.subjectIds || []).map(String);
    if (!qualifiedIds.includes(sId)) {
      throw new AppError(
        `Teacher "${teacher.name}" is not qualified for "${subject.name}". Add the subject to the teacher profile first.`,
        { statusCode: 400, code: 'TEACHER_NOT_QUALIFIED' }
      );
    }

    validated.push({
      subjectId: subject._id,
      teacherId: teacher._id,
    });
  }

  return validated;
}

function serializeBatchSummary(batch, { courseMap, subjectMap, teacherMap }) {
  const course = courseMap?.get(String(batch.courseId)) || null;
  const teaching = (batch.teaching || []).map((t) => {
    const subj = subjectMap?.get(String(t.subjectId));
    const teacher = teacherMap?.get(String(t.teacherId));
    return {
      subjectId: String(t.subjectId),
      subjectName: subj?.name || '',
      subjectStatus: subj?.status || 'active',
      teacherId: String(t.teacherId),
      teacherName: teacher?.name || '',
      teacherUsername: teacher?.username || '',
    };
  });

  return {
    id: String(batch._id),
    courseId: String(batch.courseId),
    course: course
      ? {
          id: String(course._id),
          name: course.name,
          stream: course.stream || '',
          medium: course.medium || 'English',
          status: course.status,
        }
      : null,
    name: batch.name,
    academicYear: batch.academicYear,
    capacity: batch.capacity,
    activeCount: batch.activeCount ?? 0,
    startDate: batch.startDate || '',
    endDate: batch.endDate || '',
    status: batch.status,
    revision: batch.revision ?? 0,
    generatedThrough: batch.generatedThrough || null,
    teaching,
    slots: (batch.slots || []).map((s) => ({
      _id: String(s._id),
      day: s.day,
      startMin: s.startMin,
      endMin: s.endMin,
      subjectId: String(s.subjectId),
      subjectName: subjectMap?.get(String(s.subjectId))?.name || '',
      validFrom: s.validFrom,
      validTo: s.validTo || null,
    })),
    subjectTargets: (batch.subjectTargets || []).map((st) => ({
      subjectId: String(st.subjectId),
      targetDate: st.targetDate,
    })),
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
  };
}

async function hydrateBatchesMeta(batches = []) {
  const courseIds = [...new Set(batches.map((b) => String(b.courseId)))];
  const subjectIds = [
    ...new Set(batches.flatMap((b) => (b.teaching || []).map((t) => String(t.subjectId)))),
  ];
  const teacherIds = [
    ...new Set(batches.flatMap((b) => (b.teaching || []).map((t) => String(t.teacherId)))),
  ];

  const [courses, subjects, teachers] = await Promise.all([
    courseIds.length
      ? Course.find({ _id: { $in: courseIds } }).select('name stream medium status').lean()
      : [],
    subjectIds.length
      ? Subject.find({ _id: { $in: subjectIds } }).select('name status courseId').lean()
      : [],
    teacherIds.length
      ? User.find({ _id: { $in: teacherIds } }).select('name username status').lean()
      : [],
  ]);

  return {
    courseMap: new Map(courses.map((c) => [String(c._id), c])),
    subjectMap: new Map(subjects.map((s) => [String(s._id), s])),
    teacherMap: new Map(teachers.map((t) => [String(t._id), t])),
  };
}

export async function listBatches({ query, user }) {
  const { page, limit, skip } = parsePagination(query, { maxLimit: 500 });
  const filter = {};

  if (query.courseId) {
    filter.courseId = new mongoose.Types.ObjectId(query.courseId);
  } else if (query.medium || query.standard) {
    const cf = {};
    if (query.medium) cf.medium = query.medium;
    if (query.standard) cf.name = new RegExp(`^${escapeRegex(query.standard)}$`, 'i');
    const cIds = (await Course.find(cf).select('_id').lean()).map((c) => c._id);
    filter.courseId = { $in: cIds };
  }
  if (query.academicYear) filter.academicYear = query.academicYear;
  if (query.search) {
    filter.name = new RegExp(escapeRegex(query.search), 'i');
  }

  if (user.role === 'admin') {
    if (query.status) filter.status = query.status;
  } else if (user.role === 'teacher') {
    filter.status = 'active';
    filter['teaching.teacherId'] = user._id;
  } else if (user.role === 'student') {
    const activeEnrollments = await Enrollment.find({
      studentId: user._id,
      status: 'active',
    })
      .select('batchId')
      .lean();
    const batchIds = activeEnrollments.map((e) => e.batchId);
    if (!batchIds.length) {
      return { batches: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    filter._id = { $in: batchIds };
    filter.status = 'active';
  } else if (user.role === 'parent') {
    const childFilter = {
      role: 'student',
      'studentProfile.parentIds': user._id,
    };
    if (query.studentId) {
      childFilter._id = new mongoose.Types.ObjectId(query.studentId);
    }
    const children = await User.find(childFilter).select('_id').lean();
    const childIds = children.map((c) => c._id);
    if (!childIds.length) {
      return { batches: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    const activeEnrollments = await Enrollment.find({
      studentId: { $in: childIds },
      status: 'active',
    })
      .select('batchId')
      .lean();
    const batchIds = [...new Set(activeEnrollments.map((e) => String(e.batchId)))].map(
      (id) => new mongoose.Types.ObjectId(id)
    );
    if (!batchIds.length) {
      return { batches: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    filter._id = { $in: batchIds };
    filter.status = 'active';
  }

  const [batches, total] = await Promise.all([
    Batch.find(filter)
      .sort({ academicYear: -1, name: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Batch.countDocuments(filter),
  ]);

  const maps = await hydrateBatchesMeta(batches);
  return {
    batches: batches.map((b) => serializeBatchSummary(b, maps)),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getBatchById({ batchId, user }) {
  const batch = await Batch.findById(batchId).lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  // Enforce ownership strictly per role.
  let myEnrollment = null;
  let linkedChildIds = [];

  if (user.role === 'teacher') {
    const isAssigned = (batch.teaching || []).some(
      (t) => String(t.teacherId) === String(user._id)
    );
    if (!isAssigned) {
      throw new AppError('You do not have access to this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (user.role === 'student') {
    myEnrollment = await Enrollment.findOne({
      batchId: batch._id,
      studentId: user._id,
      status: 'active',
    })
      .select('academicYear from status subjectIds')
      .lean();
    if (!myEnrollment) {
      throw new AppError('You are not enrolled in this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (user.role === 'parent') {
    const children = await User.find({
      role: 'student',
      'studentProfile.parentIds': user._id,
    })
      .select('_id')
      .lean();
    linkedChildIds = children.map((c) => c._id);
    if (!linkedChildIds.length) {
      throw new AppError('You do not have access to this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const childEnrollmentCount = await Enrollment.countDocuments({
      batchId: batch._id,
      studentId: { $in: linkedChildIds },
      status: 'active',
    });
    if (!childEnrollmentCount) {
      throw new AppError('None of your linked children are enrolled in this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }

  // Single batched hydration — zero per-student N+1 queries.
  const maps = await hydrateBatchesMeta([batch]);
  const courseSubjects = await Subject.find({
    courseId: batch.courseId,
    status: 'active',
  })
    .select('name status')
    .sort({ name: 1 })
    .lean();

  const summary = serializeBatchSummary(batch, maps);
  summary.courseSubjects = courseSubjects.map((s) => ({
    id: String(s._id),
    name: s.name,
  }));

  if (user.role === 'student') {
    // Students NEVER receive classmates list, classmates' private data, concession, or remarks.
    const subjectNameMap = new Map(courseSubjects.map((s) => [String(s._id), s.name]));
    const ownSubjectIds = (myEnrollment.subjectIds || []).map(String);
    const allowedSet = ownSubjectIds.length ? new Set(ownSubjectIds) : null;
    if (allowedSet) {
      summary.slots = (summary.slots || []).filter((s) => allowedSet.has(s.subjectId));
      summary.teaching = (summary.teaching || []).filter((t) => allowedSet.has(t.subjectId));
    }
    summary.myEnrollment = {
      id: String(myEnrollment._id),
      academicYear: myEnrollment.academicYear,
      from: myEnrollment.from,
      status: myEnrollment.status,
      subjectIds: ownSubjectIds,
      subjects: ownSubjectIds.length
        ? ownSubjectIds.map((sid) => ({ id: sid, name: subjectNameMap.get(sid) || '' }))
        : courseSubjects.map((s) => ({ id: String(s._id), name: s.name })),
    };
    return summary;
  }

  if (user.role === 'admin') {
    const [enrollments, historyCount] = await Promise.all([
      Enrollment.find({ batchId: batch._id, status: 'active' })
        .sort({ createdAt: -1 })
        .lean(),
      Enrollment.countDocuments({ batchId: batch._id, status: { $ne: 'active' } }),
    ]);

    const studentIds = enrollments.map((e) => e.studentId);
    const students = studentIds.length
      ? await User.find({ _id: { $in: studentIds } })
          .select('name username status studentProfile.admissionNo avatar')
          .lean()
      : [];
    const studentMap = new Map(students.map((s) => [String(s._id), s]));

    summary.students = enrollments.map((e) => {
      const s = studentMap.get(String(e.studentId));
      return {
        enrollmentId: String(e._id),
        studentId: String(e.studentId),
        name: s?.name || '',
        username: s?.username || '',
        admissionNo: s?.studentProfile?.admissionNo || '',
        status: s?.status || 'active',
        from: e.from,
        concessionPercent: e.concessionPercent ?? 0,
        subjectIds: (e.subjectIds || []).map(String),
      };
    });
    summary.hasEnrollmentHistory = historyCount > 0 || enrollments.length > 0;
    summary.previouslyCovered = (batch.previouslyCovered || []).map((pc) => ({
      subjectId: String(pc.subjectId),
      topicId: String(pc.topicId),
      coveredBefore: pc.coveredBefore || '',
      note: pc.note || '',
    }));
    return summary;
  }

  if (user.role === 'teacher') {
    // Teachers NEVER receive concessionPercent, feePlanId, documents, consent, or private contact fields.
    const enrollments = await Enrollment.find({ batchId: batch._id, status: 'active' })
      .select('studentId subjectIds from status')
      .sort({ createdAt: -1 })
      .lean();
    const studentIds = enrollments.map((e) => e.studentId);
    const students = studentIds.length
      ? await User.find({ _id: { $in: studentIds } })
          .select('name username status studentProfile.admissionNo')
          .lean()
      : [];
    const studentMap = new Map(students.map((s) => [String(s._id), s]));

    summary.students = enrollments.map((e) => {
      const s = studentMap.get(String(e.studentId));
      return {
        studentId: String(e.studentId),
        name: s?.name || '',
        username: s?.username || '',
        admissionNo: s?.studentProfile?.admissionNo || '',
        status: s?.status || 'active',
        subjectIds: (e.subjectIds || []).map(String),
      };
    });
    const teacherSubjectSet = new Set(
      (batch.teaching || [])
        .filter((t) => String(t.teacherId) === String(user._id))
        .map((t) => String(t.subjectId))
    );
    summary.slots = (summary.slots || []).filter((s) => teacherSubjectSet.has(s.subjectId));
    return summary;
  }

  if (user.role === 'parent') {
    const childEnrollments = await Enrollment.find({
      batchId: batch._id,
      studentId: { $in: linkedChildIds },
      status: 'active',
    })
      .select('studentId academicYear from subjectIds')
      .lean();
    const childIds = childEnrollments.map((e) => e.studentId);
    const children = childIds.length
      ? await User.find({ _id: { $in: childIds } })
          .select('name username studentProfile.admissionNo')
          .lean()
      : [];
    const childMap = new Map(children.map((c) => [String(c._id), c]));

    summary.children = childEnrollments.map((e) => {
      const c = childMap.get(String(e.studentId));
      return {
        studentId: String(e.studentId),
        name: c?.name || '',
        username: c?.username || '',
        admissionNo: c?.studentProfile?.admissionNo || '',
        from: e.from,
        subjectIds: (e.subjectIds || []).map(String),
      };
    });
    if (!childEnrollments.some((e) => !e.subjectIds || e.subjectIds.length === 0)) {
      const allowedSet = new Set(childEnrollments.flatMap((e) => (e.subjectIds || []).map(String)));
      summary.slots = (summary.slots || []).filter((s) => allowedSet.has(s.subjectId));
      summary.teaching = (summary.teaching || []).filter((t) => allowedSet.has(t.subjectId));
    }
    return summary;
  }

  return summary;
}

export async function createBatch({ actorId, data }) {
  const course = await Course.findById(data.courseId).lean();
  if (!course) {
    throw new AppError('Course not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (course.status !== 'active') {
    throw new AppError('Cannot create a batch under an archived course.', {
      statusCode: 400,
      code: 'COURSE_ARCHIVED',
    });
  }

  if (data.startDate && data.endDate && data.endDate < data.startDate) {
    throw new AppError('End date cannot be before start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
      fields: { endDate: 'Must be on or after start date' },
    });
  }

  const teaching = await validateTeachingAssignments({
    courseId: course._id,
    teaching: data.teaching || [],
  });

  const created = await Batch.create({
    courseId: course._id,
    name: data.name,
    academicYear: data.academicYear,
    capacity: data.capacity,
    activeCount: 0,
    startDate: data.startDate || undefined,
    endDate: data.endDate || undefined,
    status: 'active',
    teaching,
    slots: [],
  });

  await recordActivity({
    actorId,
    action: 'batch.create',
    entity: 'batches',
    entityId: created._id,
    after: {
      courseId: String(course._id),
      name: created.name,
      academicYear: created.academicYear,
      capacity: created.capacity,
      status: created.status,
      teaching: teaching.map((t) => ({
        subjectId: String(t.subjectId),
        teacherId: String(t.teacherId),
      })),
    },
  });

  return getBatchById({ batchId: created._id, user: { role: 'admin', _id: actorId } });
}

export async function updateBatch({ actorId, batchId, data }) {
  const existing = await Batch.findById(batchId).lean();
  if (!existing) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const anyEnrollmentCount = await Enrollment.countDocuments({ batchId: existing._id });
  const hasStudentsEver = anyEnrollmentCount > 0;

  if (
    data.courseId !== undefined &&
    String(data.courseId) !== String(existing.courseId)
  ) {
    if (hasStudentsEver) {
      throw new AppError('Course cannot be changed once students have been enrolled in this batch.', {
        statusCode: 409,
        code: 'BATCH_LOCKED',
      });
    }
    const nextCourse = await Course.findById(data.courseId).select('status').lean();
    if (!nextCourse || nextCourse.status !== 'active') {
      throw new AppError('Target course must exist and be active.', {
        statusCode: 400,
        code: 'COURSE_ARCHIVED',
      });
    }
  }

  if (
    data.academicYear !== undefined &&
    data.academicYear !== existing.academicYear &&
    hasStudentsEver
  ) {
    throw new AppError(
      'Academic year cannot be changed once students have been enrolled in this batch.',
      { statusCode: 409, code: 'BATCH_LOCKED' }
    );
  }

  if (data.capacity !== undefined && data.capacity < (existing.activeCount ?? 0)) {
    throw new AppError(
      `Capacity cannot be less than current active student count (${existing.activeCount}).`,
      {
        statusCode: 400,
        code: 'CAPACITY_BELOW_ACTIVE',
        fields: { capacity: `Must be at least ${existing.activeCount}` },
      }
    );
  }

  if (data.status === 'archived' && existing.status !== 'archived') {
    if ((existing.activeCount ?? 0) > 0) {
      throw new AppError(
        'Cannot archive a batch that still has active enrolled students.',
        { statusCode: 409, code: 'BATCH_IN_USE' }
      );
    }
  }

  if (data.status === 'active' && existing.status === 'archived') {
    const course = await Course.findById(data.courseId || existing.courseId)
      .select('status')
      .lean();
    if (!course || course.status !== 'active') {
      throw new AppError('Restore the parent course before restoring this batch.', {
        statusCode: 400,
        code: 'COURSE_ARCHIVED',
      });
    }
  }

  const nextStart = data.startDate !== undefined ? data.startDate : existing.startDate;
  const nextEnd = data.endDate !== undefined ? data.endDate : existing.endDate;
  if (nextStart && nextEnd && nextEnd < nextStart) {
    throw new AppError('End date cannot be before start date.', {
      statusCode: 400,
      code: 'INVALID_DATE_RANGE',
      fields: { endDate: 'Must be on or after start date' },
    });
  }

  // Addition #1 + Step 0: handle batch startDate/endDate changes safely!
  const startMovedEarlier =
    data.startDate && existing.startDate && data.startDate < existing.startDate;
  const startMovedLater =
    data.startDate && (!existing.startDate || data.startDate > existing.startDate);
  const endMovedEarlier =
    data.endDate && (!existing.endDate || data.endDate < existing.endDate);

  if (startMovedLater || endMovedEarlier) {
    const outOr = [];
    if (startMovedLater) outOr.push({ date: { $lt: data.startDate } });
    if (endMovedEarlier) outOr.push({ date: { $gt: data.endDate } });

    const loggedOutside = await Lecture.countDocuments({
      batchId: existing._id,
      status: { $ne: 'cancelled' },
      $and: [
        { $or: [{ coverageLogged: true }, { attendanceMarked: true }] },
        { $or: outOr },
      ],
    });
    if (loggedOutside > 0) {
      throw new AppError(
        `Cannot shrink batch date range: ${loggedOutside} logged class(es) (topics or attendance) fall outside ${nextStart || 'start'} to ${nextEnd || 'end'}.`,
        { statusCode: 409, code: 'LOGGED_LECTURES_OUTSIDE_RANGE' }
      );
    }

    const liveOutside = await Lecture.countDocuments({
      batchId: existing._id,
      status: 'live',
      $or: outOr,
    });
    if (liveOutside > 0) {
      throw new AppError(
        `Cannot shrink batch date range while ${liveOutside} class(es) outside the new range are live.`,
        { statusCode: 409, code: 'LECTURE_IS_LIVE' }
      );
    }

    await Lecture.deleteMany({
      batchId: existing._id,
      coverageLogged: false,
      attendanceMarked: { $ne: true },
      status: { $nin: ['cancelled', 'live'] },
      $or: outOr,
    });
  }

  const nextCourseId = data.courseId || existing.courseId;
  const updates = {};

  if (startMovedEarlier) {
    // Step 0: rewind watermark so earlier days are generated on next read / immediately below.
    updates.generatedThrough =
      existing.generatedThrough && existing.generatedThrough < data.startDate
        ? existing.generatedThrough
        : addDaysIST(data.startDate, -1);
  }

  if (data.courseId !== undefined) updates.courseId = new mongoose.Types.ObjectId(data.courseId);
  if (data.name !== undefined) updates.name = data.name;
  if (data.academicYear !== undefined) updates.academicYear = data.academicYear;
  if (data.capacity !== undefined) updates.capacity = data.capacity;
  if (data.startDate !== undefined) updates.startDate = data.startDate;
  if (data.endDate !== undefined) updates.endDate = data.endDate;
  if (data.status !== undefined) updates.status = data.status;

  if (data.teaching !== undefined) {
    updates.teaching = await validateTeachingAssignments({
      courseId: nextCourseId,
      teaching: data.teaching,
      existingTeaching: existing.teaching || [],
    });
  } else if (String(nextCourseId) !== String(existing.courseId) && (existing.teaching || []).length) {
    throw new AppError('Clear or update teaching assignments when changing the batch course.', {
      statusCode: 400,
      code: 'SUBJECT_COURSE_MISMATCH',
    });
  }

  // Handle teacher reassignment & subject removal safely against future vs past lectures.
  const now = getNow();
  const todayIST = getTodayIST();
  const yesterdayIST = addDaysIST(todayIST, -1);

  if (data.teaching !== undefined && existing.status === 'active') {
    const oldTeachingMap = new Map(
      (existing.teaching || []).map((t) => [String(t.subjectId), String(t.teacherId)])
    );
    const newTeachingMap = new Map(
      updates.teaching.map((t) => [String(t.subjectId), String(t.teacherId)])
    );

    const reassignedSubjects = [];
    const removedSubjects = [];
    for (const [sid, oldTid] of oldTeachingMap.entries()) {
      const nextTid = newTeachingMap.get(sid);
      if (!nextTid) {
        removedSubjects.push(sid);
      } else if (nextTid !== oldTid) {
        reassignedSubjects.push({ subjectId: sid, oldTeacherId: oldTid, newTeacherId: nextTid });
      }
    }

    if (reassignedSubjects.length > 0 || removedSubjects.length > 0) {
      // Materialize all past lectures FIRST so past classes keep their original teacher & history!
      await ensureLecturesForBatch(existing._id, todayIST);

      // Addition #7: serialize on scheduleLockSeq across ALL old/new teachers inside a transaction!
      const lockIds = reassignedSubjects.flatMap((i) => [i.oldTeacherId, i.newTeacherId]);
      if (lockIds.length > 0) {
        const txSession = await mongoose.startSession();
        try {
          await txSession.withTransaction(async () => {
            await lockTeachersForSchedule(lockIds, txSession);
            for (const item of reassignedSubjects) {
              const futureClasses = await Lecture.find({
                batchId: existing._id,
                subjectId: item.subjectId,
                status: 'scheduled',
                coverageLogged: false,
                attendanceMarked: { $ne: true },
                startAt: { $gt: now },
              })
                .select('_id date startMin endMin slotId')
                .session(txSession)
                .lean();

              for (const fc of futureClasses) {
                await checkSpecificLectureClashes({
                  batchId: existing._id,
                  teacherId: item.newTeacherId,
                  date: fc.date,
                  startMin: fc.startMin,
                  endMin: fc.endMin,
                  excludeLectureId: fc._id,
                  excludeSlotId: fc.slotId || null,
                  session: txSession,
                });
              }
            }
          });
        } finally {
          await txSession.endSession();
        }
      }

      // Close active slots for removed subjects & remove strictly future unlogged lectures.
      if (removedSubjects.length > 0) {
        const removedSet = new Set(removedSubjects);
        const nextSlots = [];
        for (const s of existing.slots || []) {
          if (removedSet.has(String(s.subjectId)) && (!s.validTo || s.validTo >= todayIST)) {
            if (s.validFrom <= yesterdayIST) {
              nextSlots.push({ ...s, validTo: yesterdayIST });
            }
            // else created for today/future only -> drop cleanly
          } else {
            nextSlots.push(s);
          }
        }
        updates.slots = nextSlots;

        await Lecture.deleteMany({
          batchId: existing._id,
          subjectId: { $in: removedSubjects.map((id) => new mongoose.Types.ObjectId(id)) },
          status: 'scheduled',
          coverageLogged: false,
          attendanceMarked: { $ne: true },
          startAt: { $gt: now },
        });
        for (const removedSid of removedSubjects) {
          await reassignDoubtsOnTeacherChange({
            batchId: existing._id,
            subjectId: new mongoose.Types.ObjectId(removedSid),
            newTeacherId: null,
          });
        }
      }

      // Move strictly future unlogged lectures (startAt > nowUTC) to the new teacher.
      // Addition #9: clear substitutes on moved classes & notify cleared substitutes!
      for (const item of reassignedSubjects) {
        const subbedToClear = await Lecture.find({
          batchId: existing._id,
          subjectId: new mongoose.Types.ObjectId(item.subjectId),
          status: 'scheduled',
          coverageLogged: false,
          attendanceMarked: { $ne: true },
          startAt: { $gt: now },
          substituteTeacherId: { $ne: null },
        })
          .select('_id date substituteTeacherId coverVersion')
          .lean();

        await Lecture.updateMany(
          {
            batchId: existing._id,
            subjectId: new mongoose.Types.ObjectId(item.subjectId),
            status: 'scheduled',
            coverageLogged: false,
            attendanceMarked: { $ne: true },
            startAt: { $gt: now },
          },
          {
            $set: {
              teacherId: new mongoose.Types.ObjectId(item.newTeacherId),
              substituteTeacherId: null,
            },
            $inc: { coverVersion: 1 },
          }
        );

        for (const sl of subbedToClear) {
          await notifyUserWithPrefs({
            userId: sl.substituteTeacherId,
            type: 'cover_removed',
            title: 'Cover duty cleared (teacher reassigned)',
            body: `Your cover duty on ${sl.date} was cleared because the subject was reassigned.`,
            link: '/teacher/classes',
            dedupeKey: `reassign_clear:${sl._id}:v${(sl.coverVersion || 0) + 1}:sub:${sl.substituteTeacherId}`,
          });
        }
        // Correction #2: move pending, assigned, AND answered doubts to the new teacher!
        await reassignDoubtsOnTeacherChange({
          batchId: existing._id,
          subjectId: new mongoose.Types.ObjectId(item.subjectId),
          newTeacherId: new mongoose.Types.ObjectId(item.newTeacherId),
        });
        await cancelBookedPtmsForBatchTeacherRemoved({
          batchId: existing._id,
          teacherId: item.oldTeacherId,
          actorId,
        });
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    const updated = await Batch.findByIdAndUpdate(
      batchId,
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    ).lean();

    const action =
      data.status === 'archived' && existing.status !== 'archived'
        ? 'batch.archive'
        : data.status === 'active' && existing.status !== 'active'
          ? 'batch.restore'
          : 'batch.update';

    await recordActivity({
      actorId,
      action,
      entity: 'batches',
      entityId: existing._id,
      before: {
        courseId: String(existing.courseId),
        name: existing.name,
        academicYear: existing.academicYear,
        capacity: existing.capacity,
        startDate: existing.startDate || '',
        endDate: existing.endDate || '',
        status: existing.status,
        teaching: (existing.teaching || []).map((t) => ({
          subjectId: String(t.subjectId),
          teacherId: String(t.teacherId),
        })),
      },
      after: {
        courseId: String(updated.courseId),
        name: updated.name,
        academicYear: updated.academicYear,
        capacity: updated.capacity,
        startDate: updated.startDate || '',
        endDate: updated.endDate || '',
        status: updated.status,
        teaching: (updated.teaching || []).map((t) => ({
          subjectId: String(t.subjectId),
          teacherId: String(t.teacherId),
        })),
      },
      requireDiff: true,
    });
  }

  return getBatchById({ batchId, user: { role: 'admin', _id: actorId } });
}

/**
 * Effective-dated timetable save:
 * - effectiveFrom cannot be in the past (>= todayIST).
 * - Materializes lectures up through todayIST first so past & already-started classes today keep the old timetable.
 * - Closes changed/removed old slots (`validTo = effectiveFrom - 1 day`) and inserts new slots (`validFrom = effectiveFrom`).
 * - Requires every slot to have an assigned teacher in batch.teaching.
 * - Rejects overlapping slots inside the batch and for the teacher across ALL batches.
 * - Returns non-blocking availability warnings.
 * - Enforces optimistic concurrency via `expectedRevision` (409 REVISION_CONFLICT).
 */
export async function saveBatchSlots({ actorId, batchId, data }) {
  const todayIST = getTodayIST();
  const now = getNow();
  const effectiveFrom = data.effectiveFrom || todayIST;

  if (effectiveFrom < todayIST) {
    throw new AppError('Timetable effective date cannot be in the past.', {
      statusCode: 400,
      code: 'PAST_EFFECTIVE_DATE',
      fields: { effectiveFrom: `Must be on or after ${todayIST}` },
    });
  }

  const batch = await Batch.findById(batchId).lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (batch.status !== 'active') {
    throw new AppError('Cannot edit timetable of an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }
  if ((batch.revision ?? 0) !== data.expectedRevision) {
    throw new AppError(
      'This batch timetable was updated by someone else. Reload and try again.',
      { statusCode: 409, code: 'REVISION_CONFLICT' }
    );
  }

  const teachingMap = new Map(
    (batch.teaching || []).map((t) => [String(t.subjectId), t.teacherId])
  );

  // Verify every incoming slot has an assigned teacher AND active subject.
  const incomingSubjectIds = [...new Set(data.slots.map((s) => String(s.subjectId)))];
  if (incomingSubjectIds.length > 0) {
    const subjects = await Subject.find({ _id: { $in: incomingSubjectIds } })
      .select('_id name status courseId')
      .lean();
    const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));

    for (const s of data.slots) {
      const subj = subjectMap.get(String(s.subjectId));
      if (!subj) {
        throw new AppError('Subject not found for slot.', {
          statusCode: 400,
          code: 'INVALID_SUBJECT',
        });
      }
      if (subj.status !== 'active') {
        throw new AppError(`Subject "${subj.name}" is archived and cannot be scheduled.`, {
          statusCode: 400,
          code: 'SUBJECT_ARCHIVED',
        });
      }
      if (!teachingMap.has(String(s.subjectId))) {
        throw new AppError(
          `Assign a teacher to "${subj.name}" in this batch before adding a timetable slot.`,
          { statusCode: 400, code: 'SUBJECT_NOT_ASSIGNED' }
        );
      }
    }
  }

  // Materialize all lectures through `effectiveFrom - 1` (and today's already-started ones if effectiveFrom === today)
  // BEFORE modifying slots so past & already-started classes never change!
  await ensureLecturesForBatch(batch._id, todayIST);

  const dayBeforeEffective = addDaysIST(effectiveFrom, -1);
  const existingOpenSlots = (batch.slots || []).filter(
    (s) => !s.validTo || s.validTo >= effectiveFrom
  );
  const existingClosedSlots = (batch.slots || []).filter(
    (s) => s.validTo && s.validTo < effectiveFrom
  );

  const existingOpenById = new Map(existingOpenSlots.map((s) => [String(s._id), s]));
  const keptUnchangedIds = new Set();
  const nextOpenSlots = [];
  const closedOldSlots = [];

  for (const incoming of data.slots) {
    const existing = incoming._id ? existingOpenById.get(String(incoming._id)) : null;
    const isUnchanged =
      existing &&
      existing.day === incoming.day &&
      existing.startMin === incoming.startMin &&
      existing.endMin === incoming.endMin &&
      String(existing.subjectId) === String(incoming.subjectId);

    if (isUnchanged) {
      keptUnchangedIds.add(String(existing._id));
      nextOpenSlots.push(existing);
    } else {
      nextOpenSlots.push({
        _id: new mongoose.Types.ObjectId(),
        day: incoming.day,
        startMin: incoming.startMin,
        endMin: incoming.endMin,
        subjectId: new mongoose.Types.ObjectId(incoming.subjectId),
        validFrom: effectiveFrom,
        validTo: null,
      });
    }
  }

  const closedSlotIdsForCleanup = [];
  for (const oldSlot of existingOpenSlots) {
    if (keptUnchangedIds.has(String(oldSlot._id))) continue;
    closedSlotIdsForCleanup.push(oldSlot._id);
    if (oldSlot.validFrom <= dayBeforeEffective) {
      closedOldSlots.push({ ...oldSlot, validTo: dayBeforeEffective });
    } else if (effectiveFrom === todayIST && istMinutesToUTC(todayIST, oldSlot.startMin) <= now) {
      // Class already started today — keep old slot closed at todayIST so its record stays valid!
      closedOldSlots.push({ ...oldSlot, validTo: todayIST });
    }
  }

  const teacherIds = [...new Set([...teachingMap.values()].map(String))];
  const teachers = teacherIds.length
    ? await User.find({ _id: { $in: teacherIds } })
        .select('_id name teacherProfile.availability')
        .lean()
    : [];
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));

  const warnings = await checkRecurringSlotsClashes({
    batch,
    candidateSlots: nextOpenSlots,
    teachingMap,
    teacherMap,
  });

  const allNextSlots = [...existingClosedSlots, ...closedOldSlots, ...nextOpenSlots];

  // Step 0: If new slots are added effective <= generatedThrough (e.g. effective today after today
  // was already generated), rewind watermark to dayBefore(effectiveFrom) and regenerate!
  const hasNewSlots = nextOpenSlots.some(
    (ns) => !keptUnchangedIds.has(String(ns._id))
  );
  let nextGeneratedThrough = batch.generatedThrough || null;
  if (hasNewSlots && batch.generatedThrough && effectiveFrom <= batch.generatedThrough) {
    nextGeneratedThrough = dayBeforeEffective;
  }

  // Delete check: capture substituted future classes before removing them so we notify substitutes (Addition #8)!
  let deletedSubbedLectures = [];
  if (closedSlotIdsForCleanup.length > 0) {
    deletedSubbedLectures = await Lecture.find({
      batchId: batch._id,
      slotId: { $in: closedSlotIdsForCleanup },
      status: 'scheduled',
      coverageLogged: false,
      attendanceMarked: { $ne: true },
      date: { $gte: effectiveFrom },
      startAt: { $gt: now },
      substituteTeacherId: { $ne: null },
    })
      .select('_id date substituteTeacherId coverVersion')
      .lean();
  }

  const txSession = await mongoose.startSession();
  let updated;
  try {
    await txSession.withTransaction(async () => {
      await lockTeachersForSchedule(teacherIds, txSession);

      updated = await Batch.findOneAndUpdate(
        { _id: batch._id, revision: data.expectedRevision },
        {
          $set: {
            slots: allNextSlots,
            generatedThrough: nextGeneratedThrough,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', session: txSession }
      ).lean();

      if (!updated) {
        throw new AppError(
          'This batch timetable was updated by someone else. Reload and try again.',
          { statusCode: 409, code: 'REVISION_CONFLICT' }
        );
      }

      if (closedSlotIdsForCleanup.length > 0) {
        await Lecture.deleteMany(
          {
            batchId: batch._id,
            slotId: { $in: closedSlotIdsForCleanup },
            status: 'scheduled',
            coverageLogged: false,
            attendanceMarked: { $ne: true },
            date: { $gte: effectiveFrom },
            startAt: { $gt: now },
          },
          { session: txSession }
        );
      }
    });
  } finally {
    await txSession.endSession();
  }

  for (const sl of deletedSubbedLectures) {
    await notifyUserWithPrefs({
      userId: sl.substituteTeacherId,
      type: 'cover_removed',
      title: 'Cover class removed by timetable change',
      body: `A cover class on ${sl.date} was removed due to a timetable update.`,
      link: '/teacher/classes',
      dedupeKey: `tt_rm:${sl._id}:v${(sl.coverVersion || 0) + 1}:sub:${sl.substituteTeacherId}`,
    });
  }

  // Immediately generate today's newly added slot(s) if effectiveFrom <= todayIST!
  if (hasNewSlots && effectiveFrom <= todayIST) {
    await ensureLecturesForBatch(batch._id, todayIST);
  }

  // Meetings #2: re-check future PTM slots against updated timetable!
  await handlePtmConflictOnTimetableSave({ teacherIds, actorId });

  await recordActivity({
    actorId,
    action: 'batch.timetable_update',
    entity: 'batches',
    entityId: batch._id,
    after: {
      effectiveFrom,
      openSlotCount: nextOpenSlots.length,
      closedCount: closedSlotIdsForCleanup.length,
    },
  });

  const freshBatch = await getBatchById({ batchId: batch._id, user: { role: 'admin', _id: actorId } });
  return { batch: freshBatch, warnings };
}

export async function getBatchProgress({ batchId, subjectId, user }) {
  const batch = await Batch.findById(batchId).select('_id courseId teaching status').lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  let allowedSubjectIds = null;
  let isStaff = false;

  if (user.role === 'admin') {
    isStaff = true;
  } else if (user.role === 'teacher') {
    const own = (batch.teaching || [])
      .filter((t) => String(t.teacherId) === String(user._id))
      .map((t) => String(t.subjectId));
    // Also allow substitute teachers strictly for subject(s) where they have an active substitute lecture!
    const subLectures = await Lecture.find({
      batchId: batch._id,
      substituteTeacherId: user._id,
      status: { $ne: 'cancelled' },
    })
      .select('subjectId')
      .lean();
    const subSubjects = subLectures.map((l) => String(l.subjectId));
    const combined = [...new Set([...own, ...subSubjects])];
    if (!combined.length) {
      throw new AppError('You do not have access to this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    allowedSubjectIds = new Set(combined);
    isStaff = true;
  } else if (user.role === 'student') {
    const enr = await Enrollment.findOne({
      batchId: batch._id,
      studentId: user._id,
      status: 'active',
    })
      .select('subjectIds')
      .lean();
    if (!enr) {
      throw new AppError('You are not enrolled in this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    if (enr.subjectIds?.length) {
      allowedSubjectIds = new Set(enr.subjectIds.map(String));
    }
  } else if (user.role === 'parent') {
    const children = await User.find({
      role: 'student',
      'studentProfile.parentIds': user._id,
    })
      .select('_id')
      .lean();
    if (!children.length) {
      throw new AppError('You do not have access to this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const enrs = await Enrollment.find({
      batchId: batch._id,
      studentId: { $in: children.map((c) => c._id) },
      status: 'active',
    })
      .select('subjectIds')
      .lean();
    if (!enrs.length) {
      throw new AppError('None of your linked children are enrolled in this batch.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    if (enrs.some((e) => !e.subjectIds || e.subjectIds.length === 0)) {
      allowedSubjectIds = null;
    } else {
      allowedSubjectIds = new Set(enrs.flatMap((e) => e.subjectIds.map(String)));
    }
  } else {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  if (subjectId) {
    if (allowedSubjectIds && !allowedSubjectIds.has(String(subjectId))) {
      throw new AppError('You do not have access to this subject progress.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    allowedSubjectIds = new Set([String(subjectId)]);
  }

  return computeBatchProgress({
    batchId: batch._id,
    allowedSubjectIds,
    isStaff,
  });
}

export async function saveBatchPreviouslyCovered({ actorId, batchId, items }) {
  const batch = await Batch.findById(batchId).lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (batch.status !== 'active') {
    throw new AppError('Cannot edit previously covered topics on an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const uniqueSubjectIds = [...new Set(items.map((i) => String(i.subjectId)))];
  const subjects = uniqueSubjectIds.length
    ? await Subject.find({ _id: { $in: uniqueSubjectIds } })
        .select('_id courseId units')
        .lean()
    : [];
  const topicSetBySubject = new Map();
  for (const s of subjects) {
    const tset = new Set();
    for (const u of s.units || []) {
      for (const t of u.topics || []) tset.add(String(t._id));
    }
    topicSetBySubject.set(String(s._id), tset);
  }

  const seen = new Set();
  const normalized = [];
  for (const item of items) {
    const key = `${item.subjectId}:${item.topicId}`;
    if (seen.has(key)) continue;
    const validTopics = topicSetBySubject.get(String(item.subjectId));
    if (!validTopics || !validTopics.has(String(item.topicId))) {
      throw new AppError('One or more selected topics do not belong to their subject.', {
        statusCode: 400,
        code: 'INVALID_TOPIC_ID',
      });
    }
    seen.add(key);
    normalized.push({
      subjectId: new mongoose.Types.ObjectId(item.subjectId),
      topicId: new mongoose.Types.ObjectId(item.topicId),
      coveredBefore: item.coveredBefore || '',
      note: item.note || '',
      recordedBy: actorId,
      recordedAt: getNow(),
    });
  }

  await Batch.updateOne(
    { _id: batch._id },
    { $set: { previouslyCovered: normalized } }
  );

  await recordActivity({
    actorId,
    action: 'batch.previously_covered_update',
    entity: 'batches',
    entityId: batch._id,
    after: { count: normalized.length },
  });

  return getBatchById({ batchId: batch._id, user: { role: 'admin', _id: actorId } });
}

export async function saveBatchSubjectTargets({ actorId, batchId, targets }) {
  const batch = await Batch.findById(batchId).lean();
  if (!batch) {
    throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (batch.status !== 'active') {
    throw new AppError('Cannot update target dates on an archived batch.', {
      statusCode: 400,
      code: 'BATCH_ARCHIVED',
    });
  }

  const assignedSet = new Set((batch.teaching || []).map((t) => String(t.subjectId)));
  const cleaned = [];
  const seen = new Set();
  for (const t of targets) {
    if (!t.targetDate) continue;
    const sid = String(t.subjectId);
    if (!assignedSet.has(sid)) {
      throw new AppError('Target date can only be set for subjects assigned to this batch.', {
        statusCode: 400,
        code: 'SUBJECT_NOT_ASSIGNED',
      });
    }
    if (seen.has(sid)) continue;
    seen.add(sid);
    cleaned.push({
      subjectId: new mongoose.Types.ObjectId(sid),
      targetDate: t.targetDate,
    });
  }

  await Batch.updateOne(
    { _id: batch._id },
    { $set: { subjectTargets: cleaned } }
  );

  await recordActivity({
    actorId,
    action: 'batch.subject_targets_update',
    entity: 'batches',
    entityId: batch._id,
    after: { count: cleaned.length },
  });

  return getBatchById({ batchId: batch._id, user: { role: 'admin', _id: actorId } });
}
