import { Course } from '../../models/Course.js';
import { Batch } from '../../models/Batch.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { escapeRegex } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';

function serializeCourse(course) {
  return {
    id: String(course._id),
    name: course.name,
    stream: course.stream || '',
    medium: course.medium || 'English',
    status: course.status,
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
  };
}

export async function listCourses({ query, user }) {
  const { page, limit, skip } = parsePagination(query, { maxLimit: 500 });
  const filter = {};

  if (user.role === 'admin') {
    if (query.status) filter.status = query.status;
  } else {
    filter.status = 'active';
  }
  if (query.medium) filter.medium = query.medium;

  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: rx }, { stream: rx }, { medium: rx }];
  }

  const [courses, total] = await Promise.all([
    Course.find(filter)
      .sort({ medium: 1, name: 1, stream: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Course.countDocuments(filter),
  ]);

  return {
    courses: courses.map(serializeCourse),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function createCourse({ actorId, data }) {
  const course = await Course.create({
    name: data.name,
    stream: data.stream || '',
    medium: data.medium || 'English',
    status: 'active',
  });

  await recordActivity({
    actorId,
    action: 'course.create',
    entity: 'courses',
    entityId: course._id,
    after: { name: course.name, stream: course.stream, medium: course.medium, status: course.status },
  });

  return serializeCourse(course);
}

export async function updateCourse({ actorId, courseId, data }) {
  const existing = await Course.findById(courseId).lean();
  if (!existing) {
    throw new AppError('Course not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (data.status === 'archived' && existing.status !== 'archived') {
    const activeBatchCount = await Batch.countDocuments({
      courseId: existing._id,
      status: 'active',
    });
    if (activeBatchCount > 0) {
      throw new AppError(
        'Cannot archive this course while active batches belong to it.',
        { statusCode: 409, code: 'COURSE_IN_USE' }
      );
    }
  }

  const updates = {};
  if (data.name !== undefined) updates.name = data.name;
  if (data.stream !== undefined) updates.stream = data.stream;
  if (data.medium !== undefined) updates.medium = data.medium;
  if (data.status !== undefined) updates.status = data.status;

  if (!Object.keys(updates).length) {
    return serializeCourse(existing);
  }

  const updated = await Course.findByIdAndUpdate(
    courseId,
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  const action =
    data.status === 'archived' && existing.status !== 'archived'
      ? 'course.archive'
      : data.status === 'active' && existing.status !== 'active'
        ? 'course.restore'
        : 'course.update';

  await recordActivity({
    actorId,
    action,
    entity: 'courses',
    entityId: existing._id,
    before: { name: existing.name, stream: existing.stream || '', medium: existing.medium || 'English', status: existing.status },
    after: { name: updated.name, stream: updated.stream || '', medium: updated.medium || 'English', status: updated.status },
    requireDiff: true,
  });

  return serializeCourse(updated);
}
