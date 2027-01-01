import mongoose from 'mongoose';
import { Enrollment } from '../../models/Enrollment.js';
import { Batch } from '../../models/Batch.js';
import { Course } from '../../models/Course.js';
import { Subject } from '../../models/Subject.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getTodayIST } from '../../utils/clock.js';
import { getAcademicStartYear } from '../../utils/academics.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  applyEnrollmentFeeTransition,
  lockStudentForFee,
  previewEnrollmentFeeImpact,
} from '../../services/fee.service.js';
import { cancelBookedPtmsOnStudentBatchChange } from '../../services/ptm.service.js';

function serializeEnrollment(e) {
  const student =
    e.studentId && typeof e.studentId === 'object' && e.studentId.name
      ? {
          id: String(e.studentId._id),
          name: e.studentId.name,
          username: e.studentId.username,
          admissionNo: e.studentId.studentProfile?.admissionNo || '',
          status: e.studentId.status,
        }
      : null;

  const batch =
    e.batchId && typeof e.batchId === 'object' && e.batchId.name
      ? {
          id: String(e.batchId._id),
          name: e.batchId.name,
          academicYear: e.batchId.academicYear,
          courseId: String(e.batchId.courseId),
          status: e.batchId.status,
        }
      : null;

  return {
    id: String(e._id),
    studentId: student ? student.id : String(e.studentId),
    student,
    batchId: batch ? batch.id : String(e.batchId),
    batch,
    academicYear: e.academicYear,
    status: e.status,
    from: e.from,
    to: e.to || '',
    reason: e.reason || '',
    concessionPercent: e.concessionPercent ?? 0,
    subjectIds: (e.subjectIds || []).map(String),
    feePlanId: e.feePlanId ? String(e.feePlanId) : null,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

async function validateCourseSubjects(courseId, subjectIds = [], { session } = {}) {
  const uniqueIds = [...new Set(subjectIds.map(String))];
  if (!uniqueIds.length) return [];

  const query = Subject.find({ _id: { $in: uniqueIds } })
    .select('_id courseId name status')
    .lean();
  if (session) query.session(session);
  const subjects = await query;

  if (subjects.length !== uniqueIds.length) {
    throw new AppError('One or more selected subjects do not exist.', {
      statusCode: 400,
      code: 'INVALID_SUBJECT',
    });
  }

  for (const subj of subjects) {
    if (String(subj.courseId) !== String(courseId)) {
      throw new AppError(
        `Subject "${subj.name}" does not belong to the batch's course.`,
        { statusCode: 400, code: 'SUBJECT_COURSE_MISMATCH' }
      );
    }
    if (subj.status !== 'active') {
      throw new AppError(`Subject "${subj.name}" is archived and cannot be selected.`, {
        statusCode: 400,
        code: 'SUBJECT_ARCHIVED',
      });
    }
  }

  return uniqueIds.map((id) => new mongoose.Types.ObjectId(id));
}

export async function listEnrollments(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);
  if (query.studentId) filter.studentId = new mongoose.Types.ObjectId(query.studentId);
  if (query.academicYear) filter.academicYear = query.academicYear;
  if (query.status) filter.status = query.status;

  const [rows, total] = await Promise.all([
    Enrollment.find(filter)
      .populate('studentId', 'name username status studentProfile.admissionNo')
      .populate('batchId', 'name academicYear courseId status')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Enrollment.countDocuments(filter),
  ]);

  return {
    enrollments: rows.map(serializeEnrollment),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getEnrollmentFeeImpact({ enrollmentId, date }) {
  const enrollment = await Enrollment.findById(enrollmentId)
    .select('_id studentId batchId status')
    .lean();
  if (!enrollment) {
    throw new AppError('Enrollment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const effectiveDate = date || getTodayIST();
  return previewEnrollmentFeeImpact({ enrollmentId: enrollment._id, effectiveDate });
}

export async function createEnrollment({ actorId, data }) {
  const fromDate = data.from || getTodayIST();
  const session = await mongoose.startSession();
  let createdId = null;

  try {
    await session.withTransaction(async () => {
      const student = await User.findById(data.studentId)
        .select('_id name role status studentProfile.leftOn studentProfile.leftReason')
        .session(session)
        .lean();
      if (!student || student.role !== 'student') {
        throw new AppError('Student account not found.', {
          statusCode: 404,
          code: 'NOT_FOUND',
        });
      }
      if (student.status !== 'active') {
        throw new AppError('Cannot enroll an inactive student.', {
          statusCode: 400,
          code: 'STUDENT_INACTIVE',
        });
      }

      const batch = await Batch.findById(data.batchId).session(session).lean();
      if (!batch) {
        throw new AppError('Batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (batch.status !== 'active') {
        throw new AppError('Cannot enroll into an archived batch.', {
          statusCode: 400,
          code: 'BATCH_ARCHIVED',
        });
      }

      const course = await Course.findById(batch.courseId)
        .select('status')
        .session(session)
        .lean();
      if (!course || course.status !== 'active') {
        throw new AppError('Cannot enroll into a batch whose course is archived.', {
          statusCode: 400,
          code: 'COURSE_ARCHIVED',
        });
      }

      const validatedSubjectIds = await validateCourseSubjects(
        batch.courseId,
        data.subjectIds || [],
        { session }
      );

      // Atomic conditional capacity check.
      const reserved = await Batch.findOneAndUpdate(
        {
          _id: batch._id,
          status: 'active',
          $expr: { $lt: ['$activeCount', '$capacity'] },
        },
        { $inc: { activeCount: 1 } },
        { returnDocument: 'after', session }
      ).lean();

      if (!reserved) {
        throw new AppError('This batch is already at full capacity.', {
          statusCode: 409,
          code: 'BATCH_FULL',
        });
      }

      const existingActive = await Enrollment.findOne({
        studentId: student._id,
        academicYear: batch.academicYear,
        status: 'active',
      })
        .select('_id')
        .session(session)
        .lean();

      if (existingActive) {
        throw new AppError(
          `Student already has an active enrollment for ${batch.academicYear}.`,
          { statusCode: 409, code: 'ALREADY_ENROLLED' }
        );
      }

      const [created] = await Enrollment.create(
        [
          {
            studentId: student._id,
            batchId: batch._id,
            academicYear: batch.academicYear,
            status: 'active',
            from: fromDate,
            concessionPercent: data.concessionPercent ?? 0,
            subjectIds: validatedSubjectIds,
          },
        ],
        { session }
      );
      createdId = created._id;

      // Re-enrolling a withdrawn student clears leftOn and leftReason (old enrollments stay in history).
      if (student.studentProfile?.leftOn || student.studentProfile?.leftReason) {
        await User.updateOne(
          { _id: student._id },
          {
            $unset: {
              'studentProfile.leftOn': 1,
              'studentProfile.leftReason': 1,
            },
          },
          { session }
        );
      }

      await recordActivity({
        actorId,
        action: 'enrollment.create',
        entity: 'enrollments',
        entityId: created._id,
        after: {
          studentId: String(student._id),
          batchId: String(batch._id),
          academicYear: batch.academicYear,
          from: fromDate,
          concessionPercent: data.concessionPercent ?? 0,
          subjectIds: validatedSubjectIds.map(String),
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const populated = await Enrollment.findById(createdId)
    .populate('studentId', 'name username status studentProfile.admissionNo')
    .populate('batchId', 'name academicYear courseId status')
    .lean();

  return serializeEnrollment(populated);
}

export async function moveEnrollment({ actorId, enrollmentId, data }) {
  const moveDate = data.date || getTodayIST();
  const session = await mongoose.startSession();
  let newEnrollmentId = null;

  try {
    await session.withTransaction(async () => {
      const oldEnrollment = await Enrollment.findById(enrollmentId)
        .session(session)
        .lean();
      if (!oldEnrollment) {
        throw new AppError('Enrollment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      // Addition #5: serialize transfer/promotion with payments/reversals using the same feeLockSeq!
      await lockStudentForFee(oldEnrollment.studentId, session);
      const lockedEnrollment = await Enrollment.findById(enrollmentId)
        .session(session)
        .lean();
      if (!lockedEnrollment || lockedEnrollment.status !== 'active') {
        throw new AppError('Only an active enrollment can be transferred or promoted.', {
          statusCode: 409,
          code: 'ENROLLMENT_NOT_ACTIVE',
        });
      }

      if (String(data.targetBatchId) === String(oldEnrollment.batchId)) {
        throw new AppError('Target batch must be different from the current batch.', {
          statusCode: 400,
          code: 'SAME_BATCH',
        });
      }

      const targetBatch = await Batch.findById(data.targetBatchId)
        .session(session)
        .lean();
      if (!targetBatch) {
        throw new AppError('Target batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      if (targetBatch.status !== 'active') {
        throw new AppError('Cannot move student into an archived batch.', {
          statusCode: 400,
          code: 'BATCH_ARCHIVED',
        });
      }

      const targetCourse = await Course.findById(targetBatch.courseId)
        .select('status')
        .session(session)
        .lean();
      if (!targetCourse || targetCourse.status !== 'active') {
        throw new AppError('Cannot move student into a batch whose course is archived.', {
          statusCode: 400,
          code: 'COURSE_ARCHIVED',
        });
      }

      // Enforce transfer (same year) vs promote (later year).
      if (data.mode === 'transfer') {
        if (targetBatch.academicYear !== oldEnrollment.academicYear) {
          throw new AppError(
            'Transfer must be to a different batch in the same academic year. Use Promote for a later year.',
            { statusCode: 400, code: 'INVALID_TRANSFER_YEAR' }
          );
        }
      } else {
        const oldStart = getAcademicStartYear(oldEnrollment.academicYear);
        const targetStart = getAcademicStartYear(targetBatch.academicYear);
        if (!Number.isFinite(targetStart) || targetStart <= oldStart) {
          throw new AppError(
            'Promotion must be to a batch in a later academic year. Use Transfer for the same year.',
            { statusCode: 400, code: 'INVALID_PROMOTE_YEAR' }
          );
        }
      }

      // Validate subject selection for target course.
      let targetSubjectIds = [];
      if (data.subjectIds !== undefined) {
        targetSubjectIds = await validateCourseSubjects(
          targetBatch.courseId,
          data.subjectIds,
          { session }
        );
      } else if ((oldEnrollment.subjectIds || []).length > 0) {
        // Carry over only if every previously selected subject is valid & active in target course.
        const oldSubIds = oldEnrollment.subjectIds.map(String);
        const validSubjects = await Subject.find({
          _id: { $in: oldSubIds },
          courseId: targetBatch.courseId,
          status: 'active',
        })
          .select('_id')
          .session(session)
          .lean();
        if (validSubjects.length !== oldSubIds.length) {
          throw new AppError(
            'Previous subjects are not all valid for the target course. Please choose subjects again.',
            { statusCode: 409, code: 'SUBJECTS_REQUIRED_FOR_TARGET' }
          );
        }
        targetSubjectIds = validSubjects.map((s) => s._id);
      }

      // Ask before carrying over a non-zero concession.
      let nextConcession = 0;
      const oldConcession = oldEnrollment.concessionPercent ?? 0;
      if (data.concessionPercent !== undefined) {
        nextConcession = data.concessionPercent;
      } else if (oldConcession > 0) {
        if (!data.confirmConcession) {
          throw new AppError(
            `Student has a ${oldConcession}% concession. Confirm whether to carry it over or set a new concession.`,
            {
              statusCode: 409,
              code: 'CONCESSION_DECISION_REQUIRED',
              fields: { currentConcessionPercent: oldConcession },
            }
          );
        }
        nextConcession = oldConcession;
      }

      // Check target-year clash before writing so transactions abort cleanly with fewer write conflicts.
      if (data.mode === 'promote') {
        const clash = await Enrollment.findOne({
          studentId: oldEnrollment.studentId,
          academicYear: targetBatch.academicYear,
          status: 'active',
        })
          .select('_id')
          .session(session)
          .lean();
        if (clash) {
          throw new AppError(
            `Student already has an active enrollment for ${targetBatch.academicYear}.`,
            { statusCode: 409, code: 'ALREADY_ENROLLED' }
          );
        }
      }

      const nextStatus = data.mode === 'transfer' ? 'transferred' : 'promoted';

      // Atomic conditional transition guarantees double-clicks or racing admins cannot double-decrement.
      const closed = await Enrollment.findOneAndUpdate(
        { _id: oldEnrollment._id, status: 'active' },
        {
          $set: {
            status: nextStatus,
            to: moveDate,
            reason: data.reason || undefined,
          },
        },
        { returnDocument: 'after', session }
      ).lean();

      if (!closed) {
        throw new AppError('This enrollment has already been moved or closed.', {
          statusCode: 409,
          code: 'ENROLLMENT_NOT_ACTIVE',
        });
      }

      // Cancel future unpaid invoices, close future part-paid at paidAmount, keep overdue.
      await applyEnrollmentFeeTransition({
        actorId,
        enrollmentId: oldEnrollment._id,
        effectiveDate: moveDate,
        reason: data.mode === 'transfer' ? 'Transferred to another batch' : 'Promoted to next year',
        session,
      });

      // Decrement old batch count.
      await Batch.updateOne(
        { _id: oldEnrollment.batchId },
        { $inc: { activeCount: -1 } },
        { session }
      );

      // Atomic capacity check on target batch (rollback if full).
      const targetReserved = await Batch.findOneAndUpdate(
        {
          _id: targetBatch._id,
          status: 'active',
          $expr: { $lt: ['$activeCount', '$capacity'] },
        },
        { $inc: { activeCount: 1 } },
        { returnDocument: 'after', session }
      ).lean();

      if (!targetReserved) {
        throw new AppError('Target batch is already at full capacity.', {
          statusCode: 409,
          code: 'BATCH_FULL',
        });
      }

      const [newEnrollment] = await Enrollment.create(
        [
          {
            studentId: oldEnrollment.studentId,
            batchId: targetBatch._id,
            academicYear: targetBatch.academicYear,
            status: 'active',
            from: moveDate,
            concessionPercent: nextConcession,
            subjectIds: targetSubjectIds,
          },
        ],
        { session }
      );
      newEnrollmentId = newEnrollment._id;

      await recordActivity({
        actorId,
        action: `enrollment.${data.mode}`,
        entity: 'enrollments',
        entityId: oldEnrollment._id,
        before: {
          batchId: String(oldEnrollment.batchId),
          academicYear: oldEnrollment.academicYear,
          status: 'active',
          concessionPercent: oldConcession,
        },
        after: {
          batchId: String(targetBatch._id),
          academicYear: targetBatch.academicYear,
          status: nextStatus,
          newEnrollmentId: String(newEnrollment._id),
          concessionPercent: nextConcession,
          reason: data.reason || '',
        },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const populated = await Enrollment.findById(newEnrollmentId)
    .populate('studentId', 'name username status studentProfile.admissionNo')
    .populate('batchId', 'name academicYear courseId status')
    .lean();

  // PTM lifecycle hook: cancel meetings with teachers who no longer teach this student.
  const targetBatchDoc = await Batch.findById(populated.batchId?._id || populated.batchId)
    .select('teaching')
    .lean();
  await cancelBookedPtmsOnStudentBatchChange({
    studentId: populated.studentId?._id || populated.studentId,
    newTeacherIds: (targetBatchDoc?.teaching || []).map((t) => t.teacherId),
    reason: `Student ${data.mode === 'promote' ? 'promoted' : 'transferred'}`,
    actorId,
  });

  return serializeEnrollment(populated);
}

export async function closeEnrollment({ actorId, enrollmentId, data }) {
  const closeDate = data.date || getTodayIST();
  const session = await mongoose.startSession();
  let updated = null;

  try {
    await session.withTransaction(async () => {
      const pre = await Enrollment.findById(enrollmentId).select('_id studentId').session(session).lean();
      if (!pre) {
        throw new AppError('Enrollment not found.', { statusCode: 404, code: 'NOT_FOUND' });
      }
      // Addition #5: serialize withdrawal with payments/reversals using the same feeLockSeq!
      await lockStudentForFee(pre.studentId, session);

      // Atomic conditional transition prevents double-closing counts twice.
      updated = await Enrollment.findOneAndUpdate(
        { _id: enrollmentId, status: 'active' },
        {
          $set: {
            status: 'left',
            to: closeDate,
            reason: data.reason,
          },
        },
        { returnDocument: 'after', session }
      ).lean();

      if (!updated) {
        throw new AppError('Only an active enrollment can be closed.', {
          statusCode: 409,
          code: 'ENROLLMENT_NOT_ACTIVE',
        });
      }

      // Cancel future unpaid invoices, close future part-paid at paidAmount, keep overdue.
      await applyEnrollmentFeeTransition({
        actorId,
        enrollmentId: updated._id,
        effectiveDate: closeDate,
        reason: `Withdrawn: ${data.reason}`,
        session,
      });

      await Batch.updateOne(
        { _id: updated.batchId },
        { $inc: { activeCount: -1 } },
        { session }
      );

      await User.updateOne(
        { _id: updated.studentId },
        {
          $set: {
            'studentProfile.leftOn': closeDate,
            'studentProfile.leftReason': data.reason,
          },
        },
        { session }
      );

      await recordActivity({
        actorId,
        action: 'enrollment.withdraw',
        entity: 'enrollments',
        entityId: updated._id,
        before: { status: 'active' },
        after: { status: 'left', to: closeDate, reason: data.reason },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  const populated = await Enrollment.findById(updated._id)
    .populate('studentId', 'name username status studentProfile.admissionNo')
    .populate('batchId', 'name academicYear courseId status')
    .lean();

  await cancelBookedPtmsOnStudentBatchChange({
    studentId: updated.studentId,
    newTeacherIds: [],
    reason: 'Student withdrawn from batch',
    actorId,
  });

  return serializeEnrollment(populated);
}
