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
    teaching,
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
      ? Course.find({ _id: { $in: courseIds } }).select('name stream status').lean()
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
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.courseId) filter.courseId = new mongoose.Types.ObjectId(query.courseId);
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

  const nextCourseId = data.courseId || existing.courseId;
  const updates = {};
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
