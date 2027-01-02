import mongoose from 'mongoose';
import { Assignment } from '../models/Assignment.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Material } from '../models/Material.js';
import { Question } from '../models/Question.js';
import { Doubt } from '../models/Doubt.js';
import { Message } from '../models/Message.js';
import { Setting } from '../models/Setting.js';
import { Backup } from '../models/Backup.js';
import { Subject } from '../models/Subject.js';
import { Submission } from '../models/Submission.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { hasAtMostTwoDecimals } from '../utils/zipCheck.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  cleanupOrphanedStudyUploads,
  deleteStudyFilesAfterSave,
  getExpiringStudyDownloadUrl,
  verifyStudyFileList,
} from './studyFiles.service.js';

const HOURS_24_MS = 24 * 60 * 60 * 1000;

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

/**
 * Dynamically checks the CURRENT subject teacher from `batch.teaching` (Addition #4):
 * - When a subject teacher changes, the NEW teacher manages/grades; OLD teacher loses access.
 * - Substitutes get NO assignment access (403).
 */
async function isCurrentSubjectTeacher(user, batchId, subjectId) {
  if (user.role !== 'teacher') return false;
  const ok = await Batch.exists({
    _id: batchId,
    teaching: { $elemMatch: { teacherId: user._id, subjectId } },
  });
  return Boolean(ok);
}

async function assertStaffAssignmentAccess(assignment, user) {
  if (!assignment) {
    throw new AppError('Assignment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (user.role === 'admin') return true;
  if (await isCurrentSubjectTeacher(user, assignment.batchId, assignment.subjectId)) {
    return true;
  }
  throw new AppError('Only the assigned subject teacher or an admin can manage this assignment.', {
    statusCode: 403,
    code: 'FORBIDDEN',
  });
}

function serializeFiles(files = []) {
  return (files || []).map((f, index) => ({
    index,
    name: f.name,
    type: f.type,
    size: f.size,
  }));
}

function computeStudentAssignmentStatus({ assignment, enrollment, submission }) {
  const isLateJoiner = Boolean(enrollment && enrollment.from > assignment.createdDate);
  if (submission) {
    if (submission.gradedAt) return 'graded';
    if (submission.returnedAt) return 'returned';
    return submission.isLate ? 'late' : 'submitted';
  }
  if (isLateJoiner) return 'optional';
  return 'missing';
}

async function notifyStudentAndParents({ studentId, type, title, body, studentLink, parentLink, dedupeKey }) {
  const student = await User.findById(studentId)
    .select('_id email name notificationPrefs studentProfile.parentIds')
    .lean();
  if (!student) return;

  await notifyUserWithPrefs({
    user: student,
    type,
    title,
    body,
    link: studentLink,
    dedupeKey: dedupeKey ? `${dedupeKey}:s:${student._id}` : undefined,
  });

  const parentIds = (student.studentProfile?.parentIds || []).map(String);
  if (!parentIds.length) return;
  const parents = await User.find({ _id: { $in: parentIds }, role: 'parent', status: 'active' })
    .select('_id email name notificationPrefs')
    .lean();
  for (const p of parents) {
    await notifyUserWithPrefs({
      user: p,
      type,
      title,
      body,
      link: parentLink,
      dedupeKey: dedupeKey ? `${dedupeKey}:p:${p._id}` : undefined,
    });
  }
}

export async function createAssignmentsMultiBatch({ actor, data }) {
  const now = getNow();
  const batchIds = [...new Set((data.batchIds || []).map(String))];
  if (!batchIds.length) {
    throw new AppError('Select at least one batch.', { statusCode: 400, code: 'VALIDATION_ERROR' });
  }

  const dueAt = new Date(data.dueAt);
  if (Number.isNaN(dueAt.getTime()) || dueAt <= now) {
    throw new AppError('Deadline must be in the future.', {
      statusCode: 400,
      code: 'PAST_DEADLINE',
    });
  }

  const maxMarks = Number(data.maxMarks);
  if (!Number.isFinite(maxMarks) || maxMarks <= 0 || !hasAtMostTwoDecimals(maxMarks)) {
    throw new AppError('Maximum marks must be above 0 with at most 2 decimal places.', {
      statusCode: 400,
      code: 'INVALID_MARKS',
    });
  }

  const subject = await Subject.findById(data.subjectId).select('_id name status').lean();
  if (!subject || subject.status !== 'active') {
    throw new AppError('Subject not found or archived.', { statusCode: 400, code: 'SUBJECT_INVALID' });
  }

  const { verifiedFiles } = await verifyStudyFileList({
    files: data.files || [],
    existingFiles: [],
    userId: actor._id,
    scope: 'study',
  });

  const createdDate = getTodayIST();
  const createdDocs = [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // ALL OR NOTHING across all requested batches!
      const batches = await Batch.find({ _id: { $in: batchIds }, status: 'active' })
        .select('_id name teaching')
        .session(session)
        .lean();
      if (batches.length !== batchIds.length) {
        throw new AppError('One or more selected batches are invalid or archived.', {
          statusCode: 400,
          code: 'BATCH_INVALID',
        });
      }

      for (const b of batches) {
        const teachingEntry = (b.teaching || []).find(
          (t) => String(t.subjectId) === String(data.subjectId)
        );
        if (!teachingEntry) {
          throw new AppError(`Subject is not assigned to batch ${b.name}.`, {
            statusCode: 400,
            code: 'SUBJECT_NOT_IN_BATCH',
          });
        }
        if (actor.role === 'teacher' && String(teachingEntry.teacherId) !== String(actor._id)) {
          throw new AppError(`You are not the assigned teacher for this subject in ${b.name}.`, {
            statusCode: 403,
            code: 'FORBIDDEN',
          });
        }

        const [doc] = await Assignment.create(
          [
            {
              batchId: b._id,
              subjectId: data.subjectId,
              topicId: data.topicId || null,
              teacherId: teachingEntry.teacherId,
              title: data.title.trim(),
              instructions: String(data.instructions || '').trim(),
              files: verifiedFiles,
              dueAt,
              maxMarks,
              status: 'active',
              createdDate,
            },
          ],
          { session }
        );
        createdDocs.push(doc.toObject());
      }

      await recordActivity({
        actorId: actor._id,
        action: 'assignment.create',
        entity: 'assignments',
        entityId: createdDocs[0]._id,
        after: { title: data.title.trim(), batchIds, maxMarks, dueAt, count: createdDocs.length },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  return createdDocs.map((d) => ({
    id: String(d._id),
    batchId: String(d.batchId),
    subjectId: String(d.subjectId),
    title: d.title,
    dueAt: d.dueAt,
    maxMarks: d.maxMarks,
    status: d.status,
  }));
}

export async function listAssignments({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.subjectId) filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.batchId) filter.batchId = new mongoose.Types.ObjectId(query.batchId);

  let targetStudentId = null;
  let studentEnrollments = [];

  if (actor.role === 'teacher') {
    const batches = await Batch.find({ 'teaching.teacherId': actor._id })
      .select('_id teaching')
      .lean();
    const orPairs = [];
    for (const b of batches) {
      for (const t of b.teaching || []) {
        if (String(t.teacherId) === String(actor._id)) {
          orPairs.push({ batchId: b._id, subjectId: t.subjectId });
        }
      }
    }
    if (!orPairs.length) {
      return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    filter.$or = orPairs;
  } else if (actor.role === 'student' || actor.role === 'parent') {
    if (actor.role === 'student') {
      targetStudentId = String(actor._id);
    } else {
      const requested = query.studentId;
      const children = await User.find({
        role: 'student',
        'studentProfile.parentIds': actor._id,
      })
        .select('_id')
        .lean();
      const childIds = children.map((c) => String(c._id));
      if (!childIds.length) {
        return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
      }
      if (requested && !childIds.includes(String(requested))) {
        throw new AppError('You do not have access to this student.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
      targetStudentId = requested ? String(requested) : childIds[0];
    }

    studentEnrollments = await Enrollment.find({ studentId: targetStudentId })
      .select('batchId status from to subjectIds')
      .lean();
    const enrBatchIds = [...new Set(studentEnrollments.map((e) => e.batchId))];
    const submittedIds = await Submission.find({ studentId: targetStudentId }).distinct('assignmentId');
    if (!enrBatchIds.length && !submittedIds.length) {
      return { items: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }
    filter.$or = [
      ...(enrBatchIds.length ? [{ batchId: { $in: enrBatchIds } }] : []),
      ...(submittedIds.length ? [{ _id: { $in: submittedIds } }] : []),
    ];
  }

  let docs = await Assignment.find(filter).sort({ dueAt: 1, createdAt: -1 }).lean();

  let subByAsgn = new Map();
  if (targetStudentId) {
    const subs = await Submission.find({
      studentId: targetStudentId,
      assignmentId: { $in: docs.map((d) => d._id) },
    }).lean();
    subByAsgn = new Map(subs.map((s) => [String(s.assignmentId), s]));

    // Keep assignments where student takes the subject in that batch OR already submitted!
    docs = docs.filter((a) => {
      if (subByAsgn.has(String(a._id))) return true;
      return studentEnrollments.some((enr) => {
        if (String(enr.batchId) !== String(a.batchId)) return false;
        if (!enrollmentTakesSubject(enr, a.subjectId)) return false;
        if (enr.status === 'active') return true;
        // Transferred/withdrawn: old work stays visible only for assignments from [from, to)
        return a.createdDate >= enr.from && (!enr.to || a.createdDate < enr.to);
      });
    });
  }

  const total = docs.length;
  const pageDocs = docs.slice(skip, skip + limit);

  const batchIds = [...new Set(pageDocs.map((d) => String(d.batchId)))];
  const subjectIds = [...new Set(pageDocs.map((d) => String(d.subjectId)))];
  const [batches, subjects] = await Promise.all([
    batchIds.length ? Batch.find({ _id: { $in: batchIds } }).select('name status').lean() : [],
    subjectIds.length ? Subject.find({ _id: { $in: subjectIds } }).select('name status').lean() : [],
  ]);
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));

  // Staff counts (single aggregate, zero N+1!)
  let countsByAsgn = new Map();
  if (actor.role === 'admin' || actor.role === 'teacher') {
    const agg = pageDocs.length
      ? await Submission.aggregate([
          { $match: { assignmentId: { $in: pageDocs.map((d) => d._id) } } },
          {
            $group: {
              _id: '$assignmentId',
              total: { $sum: 1 },
              graded: { $sum: { $cond: [{ $ne: ['$gradedAt', null] }, 1, 0] } },
              late: { $sum: { $cond: ['$isLate', 1, 0] } },
            },
          },
        ])
      : [];
    countsByAsgn = new Map(agg.map((g) => [String(g._id), g]));
  }

  const items = pageDocs.map((a) => {
    const base = {
      id: String(a._id),
      batchId: String(a.batchId),
      batchName: batchMap.get(String(a.batchId))?.name || '',
      subjectId: String(a.subjectId),
      subjectName: subjectMap.get(String(a.subjectId))?.name || '',
      title: a.title,
      instructions: a.instructions || '',
      dueAt: a.dueAt,
      maxMarks: a.maxMarks,
      status: a.status,
      createdDate: a.createdDate,
      files: serializeFiles(a.files),
    };

    if (targetStudentId) {
      const sub = subByAsgn.get(String(a._id)) || null;
      const enr = studentEnrollments.find((e) => String(e.batchId) === String(a.batchId)) || null;
      const canSubmit = Boolean(
        a.status === 'active' &&
          enr &&
          enr.status === 'active' &&
          enrollmentTakesSubject(enr, a.subjectId) &&
          (!sub || !sub.gradedAt)
      );
      base.studentStatus = computeStudentAssignmentStatus({ assignment: a, enrollment: enr, submission: sub });
      base.canSubmit = actor.role === 'student' && canSubmit;
      base.submission = sub
        ? {
            id: String(sub._id),
            submittedAt: sub.submittedAt,
            isLate: Boolean(sub.isLate),
            marks: sub.marks,
            feedback: sub.feedback || '',
            gradedAt: sub.gradedAt || null,
            returnedAt: sub.returnedAt || null,
            returnedNote: sub.returnedNote || '',
            revision: sub.revision ?? 0,
            files: serializeFiles(sub.files),
          }
        : null;
    } else {
      const c = countsByAsgn.get(String(a._id)) || { total: 0, graded: 0, late: 0 };
      base.submissionsCount = c.total;
      base.gradedCount = c.graded;
      base.lateCount = c.late;
    }

    return base;
  });

  return { items, meta: buildPaginationMeta({ page, limit, total }) };
}

export async function getAssignmentById({ assignmentId, actor, studentIdQuery = null }) {
  const assignment = await Assignment.findById(assignmentId).lean();
  if (!assignment) {
    throw new AppError('Assignment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const [batch, subject] = await Promise.all([
    Batch.findById(assignment.batchId).select('name status').lean(),
    Subject.findById(assignment.subjectId).select('name status').lean(),
  ]);

  if (actor.role === 'admin' || actor.role === 'teacher') {
    await assertStaffAssignmentAccess(assignment, actor);
    const subCount = await Submission.countDocuments({ assignmentId: assignment._id });
    return {
      id: String(assignment._id),
      batchId: String(assignment.batchId),
      batchName: batch?.name || '',
      subjectId: String(assignment.subjectId),
      subjectName: subject?.name || '',
      title: assignment.title,
      instructions: assignment.instructions || '',
      dueAt: assignment.dueAt,
      maxMarks: assignment.maxMarks,
      status: assignment.status,
      createdDate: assignment.createdDate,
      submissionsCount: subCount,
      files: serializeFiles(assignment.files),
    };
  }

  // Student or Parent
  let targetStudentId = String(actor._id);
  if (actor.role === 'parent') {
    const children = await User.find({ role: 'student', 'studentProfile.parentIds': actor._id })
      .select('_id')
      .lean();
    const cids = children.map((c) => String(c._id));
    if (studentIdQuery && cids.includes(String(studentIdQuery))) {
      targetStudentId = String(studentIdQuery);
    } else if (cids.length) {
      targetStudentId = cids[0];
    } else {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  }

  const enr = await Enrollment.findOne({
    studentId: targetStudentId,
    batchId: assignment.batchId,
  })
    .select('status from to subjectIds')
    .sort({ status: 1, from: -1 })
    .lean();
  const sub = await Submission.findOne({
    assignmentId: assignment._id,
    studentId: targetStudentId,
  }).lean();

  const allowed =
    Boolean(sub) ||
    Boolean(
      enr &&
        enrollmentTakesSubject(enr, assignment.subjectId) &&
        (enr.status === 'active' ||
          (assignment.createdDate >= enr.from && (!enr.to || assignment.createdDate < enr.to)))
    );
  if (!allowed) {
    throw new AppError('You do not have access to this assignment.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  return {
    id: String(assignment._id),
    batchId: String(assignment.batchId),
    batchName: batch?.name || '',
    subjectId: String(assignment.subjectId),
    subjectName: subject?.name || '',
    title: assignment.title,
    instructions: assignment.instructions || '',
    dueAt: assignment.dueAt,
    maxMarks: assignment.maxMarks,
    status: assignment.status,
    createdDate: assignment.createdDate,
    files: serializeFiles(assignment.files),
    studentStatus: computeStudentAssignmentStatus({ assignment, enrollment: enr, submission: sub }),
    canSubmit: Boolean(
      actor.role === 'student' &&
        assignment.status === 'active' &&
        enr &&
        enr.status === 'active' &&
        enrollmentTakesSubject(enr, assignment.subjectId) &&
        (!sub || !sub.gradedAt)
    ),
    submission: sub
      ? {
          id: String(sub._id),
          submittedAt: sub.submittedAt,
          isLate: Boolean(sub.isLate),
          marks: sub.marks,
          feedback: sub.feedback || '',
          gradedAt: sub.gradedAt || null,
          returnedAt: sub.returnedAt || null,
          returnedNote: sub.returnedNote || '',
          revision: sub.revision ?? 0,
          files: serializeFiles(sub.files),
        }
      : null,
  };
}

export async function updateAssignment({ assignmentId, actor, data }) {
  const existing = await Assignment.findById(assignmentId).lean();
  await assertStaffAssignmentAccess(existing, actor);

  const now = getNow();
  const setFields = {};
  let deadlineExtended = false;

  if (data.title !== undefined) setFields.title = data.title.trim();
  if (data.instructions !== undefined) setFields.instructions = String(data.instructions || '').trim();
  if (data.status !== undefined) setFields.status = data.status;

  if (data.dueAt !== undefined) {
    const nextDue = new Date(data.dueAt);
    if (Number.isNaN(nextDue.getTime())) {
      throw new AppError('Invalid deadline.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    const unchanged = Math.abs(nextDue.getTime() - new Date(existing.dueAt).getTime()) < 1000;
    if (!unchanged && nextDue <= now) {
      throw new AppError('Deadline cannot be moved into the past.', {
        statusCode: 400,
        code: 'PAST_DEADLINE',
      });
    }
    if (nextDue.getTime() > new Date(existing.dueAt).getTime()) {
      deadlineExtended = true;
      setFields.reminderSentAt = null; // Addition #3: allow 24h reminder again!
    }
    setFields.dueAt = nextDue;
  }

  if (data.maxMarks !== undefined) {
    const mm = Number(data.maxMarks);
    if (!Number.isFinite(mm) || mm <= 0 || !hasAtMostTwoDecimals(mm)) {
      throw new AppError('Maximum marks must be above 0 with at most 2 decimal places.', {
        statusCode: 400,
        code: 'INVALID_MARKS',
      });
    }
    const highest = await Submission.findOne({ assignmentId: existing._id, marks: { $ne: null } })
      .sort({ marks: -1 })
      .select('marks')
      .lean();
    if (highest && mm < highest.marks) {
      throw new AppError(
        `Maximum marks cannot be lowered below already graded score (${highest.marks}).`,
        { statusCode: 409, code: 'MAX_MARKS_BELOW_GRADED' }
      );
    }
    setFields.maxMarks = mm;
  }

  let removedFiles = [];
  if (data.files) {
    const { verifiedFiles } = await verifyStudyFileList({
      files: data.files,
      existingFiles: existing.files || [],
      userId: actor._id,
      scope: 'study',
    });
    const kept = new Set(verifiedFiles.map((f) => f.publicId));
    removedFiles = (existing.files || []).filter((f) => !kept.has(f.publicId));
    setFields.files = verifiedFiles;
  }

  const updated = await Assignment.findByIdAndUpdate(
    existing._id,
    { $set: setFields },
    { returnDocument: 'after' }
  ).lean();

  if (removedFiles.length > 0) {
    await deleteStudyFilesAfterSave(removedFiles);
  }

  // Addition #3: recalculate isLate across all existing submissions when deadline extends!
  if (deadlineExtended) {
    const newDue = new Date(updated.dueAt);
    await Submission.updateMany(
      { assignmentId: updated._id, submittedAt: { $lte: newDue } },
      { $set: { isLate: false } }
    );
    await Submission.updateMany(
      { assignmentId: updated._id, submittedAt: { $gt: newDue } },
      { $set: { isLate: true } }
    );
  }

  await recordActivity({
    actorId: actor._id,
    action: 'assignment.update',
    entity: 'assignments',
    entityId: existing._id,
    after: { ...setFields, deadlineExtended },
  });

  return { id: String(updated._id), dueAt: updated.dueAt, maxMarks: updated.maxMarks, status: updated.status };
}

export async function deleteAssignment({ assignmentId, actor }) {
  const existing = await Assignment.findById(assignmentId).lean();
  await assertStaffAssignmentAccess(existing, actor);

  const subCount = await Submission.countDocuments({ assignmentId: existing._id });
  if (subCount > 0) {
    throw new AppError(
      'Cannot delete an assignment with submissions. Archive it instead to keep student history.',
      { statusCode: 409, code: 'HAS_SUBMISSIONS_ARCHIVE_INSTEAD' }
    );
  }

  await Assignment.deleteOne({ _id: existing._id });
  await deleteStudyFilesAfterSave(existing.files || []);
  await recordActivity({
    actorId: actor._id,
    action: 'assignment.delete',
    entity: 'assignments',
    entityId: existing._id,
    after: { deleted: true },
  });
  return { id: String(existing._id), deleted: true };
}

export async function upsertStudentSubmission({ assignmentId, actor, files }) {
  const assignment = await Assignment.findById(assignmentId).lean();
  if (!assignment) {
    throw new AppError('Assignment not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (assignment.status !== 'active') {
    throw new AppError('This assignment is archived and no longer accepts submissions.', {
      statusCode: 400,
      code: 'ASSIGNMENT_ARCHIVED',
    });
  }

  // Addition #2: student who left/transferred CANNOT submit or replace!
  const activeEnr = await Enrollment.findOne({
    studentId: actor._id,
    batchId: assignment.batchId,
    status: 'active',
  })
    .select('subjectIds')
    .lean();
  if (!activeEnr || !enrollmentTakesSubject(activeEnr, assignment.subjectId)) {
    throw new AppError('Only students currently enrolled in this batch and subject can submit.', {
      statusCode: 403,
      code: 'NOT_ENROLLED_IN_BATCH',
    });
  }

  const existing = await Submission.findOne({
    assignmentId: assignment._id,
    studentId: actor._id,
  }).lean();
  if (existing && existing.gradedAt) {
    throw new AppError('This submission has already been graded and cannot be replaced.', {
      statusCode: 400,
      code: 'SUBMISSION_ALREADY_GRADED',
    });
  }

  const { verifiedFiles } = await verifyStudyFileList({
    files: files || [],
    existingFiles: existing?.files || [],
    userId: actor._id,
    scope: 'submission',
  });
  if (!verifiedFiles.length) {
    throw new AppError('Attach at least one file to submit.', {
      statusCode: 400,
      code: 'FILES_REQUIRED',
    });
  }

  const keptIds = new Set(verifiedFiles.map((f) => f.publicId));
  const removedFiles = (existing?.files || []).filter((f) => !keptIds.has(f.publicId));

  const now = getNow();
  const isLate = now > new Date(assignment.dueAt);

  // Addition #1: replacing a submission increments revision so grading the old version returns 409!
  const saved = existing
    ? await Submission.findOneAndUpdate(
        { _id: existing._id, gradedAt: null },
        {
          $set: {
            files: verifiedFiles,
            submittedAt: now,
            isLate,
            returnedAt: null,
            returnedNote: '',
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after' }
      ).lean()
    : await Submission.create({
        assignmentId: assignment._id,
        studentId: actor._id,
        files: verifiedFiles,
        submittedAt: now,
        isLate,
        revision: 0,
      });

  if (!saved) {
    throw new AppError('This submission was just graded and can no longer be replaced.', {
      statusCode: 409,
      code: 'SUBMISSION_ALREADY_GRADED',
    });
  }

  if (removedFiles.length > 0) {
    await deleteStudyFilesAfterSave(removedFiles);
  }

  return {
    id: String(saved._id),
    submittedAt: saved.submittedAt,
    isLate: Boolean(saved.isLate),
    revision: saved.revision ?? 0,
    files: serializeFiles(saved.files),
  };
}

export async function listAssignmentSubmissions({ assignmentId, actor, statusFilter = '' }) {
  const assignment = await Assignment.findById(assignmentId).lean();
  await assertStaffAssignmentAccess(assignment, actor);

  const [enrollments, subs] = await Promise.all([
    Enrollment.find({
      batchId: assignment.batchId,
      from: { $lte: getTodayIST() },
    })
      .select('studentId from to status subjectIds')
      .lean(),
    Submission.find({ assignmentId: assignment._id }).lean(),
  ]);

  const subByStudent = new Map(subs.map((s) => [String(s.studentId), s]));
  const rosterIds = new Set([...subByStudent.keys()]);
  const enrByStudent = new Map();

  for (const enr of enrollments) {
    if (!enrollmentTakesSubject(enr, assignment.subjectId)) continue;
    const sid = String(enr.studentId);
    const active = enr.status === 'active';
    const wasInDuringCreation =
      assignment.createdDate >= enr.from && (!enr.to || assignment.createdDate < enr.to);
    if (active || wasInDuringCreation || subByStudent.has(sid)) {
      rosterIds.add(sid);
      if (!enrByStudent.has(sid) || active) enrByStudent.set(sid, enr);
    }
  }

  const users = rosterIds.size
    ? await User.find({ _id: { $in: [...rosterIds] } })
        .select('name username status studentProfile.admissionNo')
        .sort({ name: 1 })
        .lean()
    : [];

  let rows = users.map((u) => {
    const sid = String(u._id);
    const sub = subByStudent.get(sid) || null;
    const enr = enrByStudent.get(sid) || null;
    const status = computeStudentAssignmentStatus({ assignment, enrollment: enr, submission: sub });
    return {
      studentId: sid,
      studentName: u.name,
      admissionNo: u.studentProfile?.admissionNo || u.username,
      status,
      submission: sub
        ? {
            id: String(sub._id),
            submittedAt: sub.submittedAt,
            isLate: Boolean(sub.isLate),
            marks: sub.marks,
            feedback: sub.feedback || '',
            gradedAt: sub.gradedAt || null,
            returnedAt: sub.returnedAt || null,
            returnedNote: sub.returnedNote || '',
            revision: sub.revision ?? 0,
            files: serializeFiles(sub.files),
          }
        : null,
    };
  });

  if (statusFilter) {
    rows = rows.filter((r) => r.status === statusFilter);
  }

  return {
    assignment: {
      id: String(assignment._id),
      title: assignment.title,
      dueAt: assignment.dueAt,
      maxMarks: assignment.maxMarks,
      status: assignment.status,
    },
    rows,
  };
}

export async function gradeSubmission({ submissionId, actor, data }) {
  const existing = await Submission.findById(submissionId).lean();
  if (!existing) {
    throw new AppError('Submission not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const assignment = await Assignment.findById(existing.assignmentId).lean();
  await assertStaffAssignmentAccess(assignment, actor);

  const marks = Number(data.marks);
  if (
    !Number.isFinite(marks) ||
    marks < 0 ||
    marks > assignment.maxMarks ||
    !hasAtMostTwoDecimals(marks)
  ) {
    throw new AppError(
      `Marks must be between 0 and ${assignment.maxMarks} with at most 2 decimal places.`,
      { statusCode: 400, code: 'INVALID_MARKS' }
    );
  }

  const isGradeChange = Boolean(existing.gradedAt);
  const now = getNow();

  // Optimistic concurrency guard: two graders at once OR grading old replaced submission -> 409!
  const updated = await Submission.findOneAndUpdate(
    { _id: existing._id, revision: data.expectedRevision },
    {
      $set: {
        marks,
        feedback: String(data.feedback || '').trim(),
        gradedBy: actor._id,
        gradedAt: now,
        returnedAt: null,
        returnedNote: '',
      },
      $inc: { revision: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError(
      'This submission was updated or graded by someone else. Refresh and review the latest version.',
      { statusCode: 409, code: 'REVISION_CONFLICT' }
    );
  }

  await notifyStudentAndParents({
    studentId: updated.studentId,
    type: isGradeChange ? 'assignment_grade_changed' : 'assignment_graded',
    title: isGradeChange ? `Grade updated: ${assignment.title}` : `Assignment graded: ${assignment.title}`,
    body: `Score: ${marks}/${assignment.maxMarks}.${updated.feedback ? ` Feedback: ${updated.feedback}` : ''}`,
    studentLink: '/student/assignments',
    parentLink: '/parent/assignments',
    dedupeKey: `asgn_grade:${updated._id}:r${updated.revision}`,
  });

  await recordActivity({
    actorId: actor._id,
    action: isGradeChange ? 'submission.grade_update' : 'submission.grade',
    entity: 'submissions',
    entityId: updated._id,
    after: { marks, maxMarks: assignment.maxMarks, revision: updated.revision },
  });

  return {
    id: String(updated._id),
    marks: updated.marks,
    feedback: updated.feedback,
    gradedAt: updated.gradedAt,
    revision: updated.revision,
  };
}

export async function returnSubmissionForResubmission({ submissionId, actor, note, expectedRevision }) {
  const existing = await Submission.findById(submissionId).lean();
  if (!existing) {
    throw new AppError('Submission not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const assignment = await Assignment.findById(existing.assignmentId).lean();
  await assertStaffAssignmentAccess(assignment, actor);

  const filter = { _id: existing._id };
  if (typeof expectedRevision === 'number') filter.revision = expectedRevision;

  const updated = await Submission.findOneAndUpdate(
    filter,
    {
      $set: {
        gradedAt: null,
        gradedBy: null,
        marks: null,
        returnedAt: getNow(),
        returnedNote: String(note || 'Please revise and resubmit.').trim(),
      },
      $inc: { revision: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Submission changed in another session. Refresh and try again.', {
      statusCode: 409,
      code: 'REVISION_CONFLICT',
    });
  }

  await notifyStudentAndParents({
    studentId: updated.studentId,
    type: 'assignment_returned',
    title: `Resubmission requested: ${assignment.title}`,
    body: updated.returnedNote,
    studentLink: '/student/assignments',
    parentLink: '/parent/assignments',
    dedupeKey: `asgn_return:${updated._id}:r${updated.revision}`,
  });

  return {
    id: String(updated._id),
    returnedAt: updated.returnedAt,
    returnedNote: updated.returnedNote,
    revision: updated.revision,
  };
}

export async function getAssignmentFileLink({ assignmentId, fileIndex, actor }) {
  const detail = await getAssignmentById({ assignmentId, actor });
  const assignment = await Assignment.findById(detail.id).select('files').lean();
  const f = (assignment?.files || [])[fileIndex];
  if (!f) throw new AppError('File not found.', { statusCode: 404, code: 'NOT_FOUND' });
  return getExpiringStudyDownloadUrl(f, { attachment: true });
}

export async function getSubmissionFileLink({ submissionId, fileIndex, actor }) {
  const sub = await Submission.findById(submissionId).lean();
  if (!sub) throw new AppError('Submission not found.', { statusCode: 404, code: 'NOT_FOUND' });
  const assignment = await Assignment.findById(sub.assignmentId).lean();

  let allowed = false;
  if (actor.role === 'admin') allowed = true;
  else if (actor.role === 'teacher') {
    allowed = await isCurrentSubjectTeacher(actor, assignment.batchId, assignment.subjectId);
  } else if (actor.role === 'student') {
    allowed = String(sub.studentId) === String(actor._id);
  } else if (actor.role === 'parent') {
    allowed = Boolean(
      await User.exists({ _id: sub.studentId, role: 'student', 'studentProfile.parentIds': actor._id })
    );
  }
  if (!allowed) throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });

  const f = (sub.files || [])[fileIndex];
  if (!f) throw new AppError('File not found.', { statusCode: 404, code: 'NOT_FOUND' });
  return getExpiringStudyDownloadUrl(f, { attachment: true });
}

/**
 * Sends ONE reminder 24 hours before deadline to eligible REQUIRED students who haven't submitted.
 */
export async function runAssignmentReminderSweep(now = getNow()) {
  const horizon = new Date(now.getTime() + HOURS_24_MS);
  const due = await Assignment.find({
    status: 'active',
    reminderSentAt: null,
    dueAt: { $gt: now, $lte: horizon },
  }).lean();

  let sent = 0;
  for (const asgn of due) {
    const claimed = await Assignment.findOneAndUpdate(
      { _id: asgn._id, reminderSentAt: null },
      { $set: { reminderSentAt: now } },
      { returnDocument: 'after' }
    ).lean();
    if (!claimed) continue;

    const [enrollments, submittedIds] = await Promise.all([
      Enrollment.find({ batchId: asgn.batchId, status: 'active' }).select('studentId from subjectIds').lean(),
      Submission.find({ assignmentId: asgn._id }).distinct('studentId'),
    ]);
    const submittedSet = new Set(submittedIds.map(String));
    const pendingStudentIds = enrollments
      .filter(
        (e) =>
          enrollmentTakesSubject(e, asgn.subjectId) &&
          e.from <= asgn.createdDate && // Late joiners see older assignments as optional — no reminder!
          !submittedSet.has(String(e.studentId))
      )
      .map((e) => String(e.studentId));

    for (const sid of pendingStudentIds) {
      await notifyUserWithPrefs({
        userId: sid,
        type: 'assignment_due_reminder',
        title: `Due soon: ${asgn.title}`,
        body: `Your assignment is due within 24 hours.`,
        link: '/student/assignments',
        dedupeKey: `asgn_remind:${asgn._id}:${sid}:${new Date(asgn.dueAt).getTime()}`,
      });
      sent += 1;
    }
  }
  return { assignmentsChecked: due.length, sent };
}

/**
 * Cleans up orphaned private study/submission uploads older than 24 hours.
 */
export async function runOrphanUploadCleanupSweep(nowMs = Date.now()) {
  const [mats, asgns, subs, questions, doubts, messages, subjects, settingsDocs, backups] = await Promise.all([
    Material.find({}).select('files.publicId').lean(),
    Assignment.find({}).select('files.publicId').lean(),
    Submission.find({}).select('files.publicId').lean(),
    Question.find({ 'image.publicId': { $exists: true } }).select('image.publicId').lean(),
    Doubt.find({}).select('images.publicId replies.file.publicId').lean(),
    Message.find({}).select('+deletedFileBackup file.publicId').lean(),
    Subject.find({}).select('+draft syllabus.file.publicId units.file.publicId books.file.publicId').lean(),
    Setting.find({}).select('logo.publicId').lean(),
    Backup.find({ status: { $ne: 'pruned' } }).select('chunks.publicId manifestPublicId').lean(),
  ]);
  const referenced = new Set();
  for (const doc of [...mats, ...asgns, ...subs]) {
    for (const f of doc.files || []) {
      if (f?.publicId) referenced.add(f.publicId);
    }
  }
  for (const q of questions) {
    if (q?.image?.publicId) referenced.add(q.image.publicId);
  }
  for (const d of doubts) {
    for (const img of d.images || []) {
      if (img?.publicId) referenced.add(img.publicId);
    }
    for (const r of d.replies || []) {
      if (r?.file?.publicId) referenced.add(r.file.publicId);
    }
  }
  for (const m of messages) {
    if (m?.file?.publicId) referenced.add(m.file.publicId);
    if (m?.deletedFileBackup?.publicId) referenced.add(m.deletedFileBackup.publicId);
  }
  // Addition #2: ALWAYS treat syllabus files, unit files, draft unit files, draft sourceFile, and subject books as referenced!
  for (const s of subjects) {
    if (s?.syllabus?.file?.publicId) referenced.add(s.syllabus.file.publicId);
    if (s?.draft?.sourceFile?.publicId) referenced.add(s.draft.sourceFile.publicId);
    for (const u of s.units || []) {
      if (u?.file?.publicId) referenced.add(u.file.publicId);
    }
    for (const du of s.draft?.units || []) {
      if (du?.file?.publicId) referenced.add(du.file.publicId);
    }
    for (const b of s.books || []) {
      if (b?.file?.publicId) referenced.add(b.file.publicId);
    }
  }
  // Correction #4: ALWAYS treat institute logo as referenced!
  for (const st of settingsDocs) {
    if (st?.logo?.publicId) referenced.add(st.logo.publicId);
  }
  // Prompt 9.7 FE10: ALWAYS treat non-pruned backup chunks & manifests as referenced!
  for (const bk of backups) {
    if (bk?.manifestPublicId) referenced.add(bk.manifestPublicId);
    for (const c of bk.chunks || []) {
      if (c?.publicId) referenced.add(c.publicId);
    }
  }
  return cleanupOrphanedStudyUploads({ referencedPublicIds: referenced, nowMs });
}
