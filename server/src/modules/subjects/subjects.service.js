import mongoose from 'mongoose';
import { Subject } from '../../models/Subject.js';
import { Course } from '../../models/Course.js';
import { Batch } from '../../models/Batch.js';
import { Enrollment } from '../../models/Enrollment.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { escapeRegex } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';

function serializeSubject(subject) {
  const course =
    subject.courseId && typeof subject.courseId === 'object' && subject.courseId.name
      ? {
          id: String(subject.courseId._id),
          name: subject.courseId.name,
          stream: subject.courseId.stream || '',
          status: subject.courseId.status,
        }
      : null;

  return {
    id: String(subject._id),
    courseId: course ? course.id : String(subject.courseId),
    course,
    name: subject.name,
    topics: (subject.topics || [])
      .map((t) => ({
        _id: String(t._id),
        name: t.name,
        order: t.order ?? 0,
      }))
      .sort((a, b) => a.order - b.order),
    status: subject.status,
    createdAt: subject.createdAt,
    updatedAt: subject.updatedAt,
  };
}

function mergeTopicsKeepingIds(existingTopics = [], incomingTopics = []) {
  const existingById = new Map(existingTopics.map((t) => [String(t._id), t]));
  const seenIds = new Set();

  return incomingTopics.map((topic, idx) => {
    const order = topic.order ?? idx;
    if (topic._id) {
      const idStr = String(topic._id);
      if (seenIds.has(idStr)) {
        throw new AppError('Duplicate topic ID in topics list.', {
          statusCode: 400,
          code: 'DUPLICATE_TOPIC_ID',
        });
      }
      const existing = existingById.get(idStr);
      if (!existing) {
        throw new AppError('Topic ID does not belong to this subject.', {
          statusCode: 400,
          code: 'INVALID_TOPIC_ID',
        });
      }
      seenIds.add(idStr);
      return {
        _id: existing._id,
        name: topic.name,
        order,
      };
    }

    return {
      _id: new mongoose.Types.ObjectId(),
      name: topic.name,
      order,
    };
  });
}

export async function listSubjects({ query, user }) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.courseId) filter.courseId = new mongoose.Types.ObjectId(query.courseId);
  if (user.role === 'admin') {
    if (query.status) filter.status = query.status;
  } else {
    filter.status = 'active';
  }
  if (query.search) {
    filter.name = new RegExp(escapeRegex(query.search), 'i');
  }

  const [subjects, total] = await Promise.all([
    Subject.find(filter)
      .populate('courseId', 'name stream status')
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Subject.countDocuments(filter),
  ]);

  return {
    subjects: subjects.map(serializeSubject),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function createSubject({ actorId, data }) {
  const course = await Course.findById(data.courseId).lean();
  if (!course) {
    throw new AppError('Course not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (course.status !== 'active') {
    throw new AppError('Cannot add a subject to an archived course.', {
      statusCode: 400,
      code: 'COURSE_ARCHIVED',
    });
  }

  const topics = (data.topics || []).map((t, idx) => ({
    _id: new mongoose.Types.ObjectId(),
    name: t.name,
    order: t.order ?? idx,
  }));

  const created = await Subject.create({
    courseId: course._id,
    name: data.name,
    topics,
    status: 'active',
  });

  await recordActivity({
    actorId,
    action: 'subject.create',
    entity: 'subjects',
    entityId: created._id,
    after: {
      courseId: String(course._id),
      name: created.name,
      topicCount: created.topics.length,
      status: created.status,
    },
  });

  const populated = await Subject.findById(created._id)
    .populate('courseId', 'name stream status')
    .lean();
  return serializeSubject(populated);
}

export async function updateSubject({ actorId, subjectId, data }) {
  const existing = await Subject.findById(subjectId).lean();
  if (!existing) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (data.status === 'archived' && existing.status !== 'archived') {
    const [inBatchCount, inEnrollmentCount] = await Promise.all([
      Batch.countDocuments({
        status: 'active',
        'teaching.subjectId': existing._id,
      }),
      Enrollment.countDocuments({
        status: 'active',
        subjectIds: existing._id,
      }),
    ]);

    if (inBatchCount > 0 || inEnrollmentCount > 0) {
      throw new AppError(
        'Cannot archive this subject while it is used in active batches or enrollments.',
        { statusCode: 409, code: 'SUBJECT_IN_USE' }
      );
    }
  }

  if (data.status === 'active' && existing.status === 'archived') {
    const course = await Course.findById(existing.courseId).select('status').lean();
    if (!course || course.status !== 'active') {
      throw new AppError('Restore the parent course before restoring this subject.', {
        statusCode: 400,
        code: 'COURSE_ARCHIVED',
      });
    }
  }

  const updates = {};
  if (data.name !== undefined) updates.name = data.name;
  if (data.status !== undefined) updates.status = data.status;
  if (data.topics !== undefined) {
    updates.topics = mergeTopicsKeepingIds(existing.topics || [], data.topics);
  }

  if (!Object.keys(updates).length) {
    const populated = await Subject.findById(existing._id)
      .populate('courseId', 'name stream status')
      .lean();
    return serializeSubject(populated);
  }

  const updated = await Subject.findByIdAndUpdate(
    subjectId,
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  )
    .populate('courseId', 'name stream status')
    .lean();

  const action =
    data.status === 'archived' && existing.status !== 'archived'
      ? 'subject.archive'
      : data.status === 'active' && existing.status !== 'active'
        ? 'subject.restore'
        : 'subject.update';

  await recordActivity({
    actorId,
    action,
    entity: 'subjects',
    entityId: existing._id,
    before: {
      name: existing.name,
      status: existing.status,
      topics: (existing.topics || []).map((t) => ({
        _id: String(t._id),
        name: t.name,
        order: t.order ?? 0,
      })),
    },
    after: {
      name: updated.name,
      status: updated.status,
      topics: (updated.topics || []).map((t) => ({
        _id: String(t._id),
        name: t.name,
        order: t.order ?? 0,
      })),
    },
    requireDiff: true,
  });

  return serializeSubject(updated);
}
