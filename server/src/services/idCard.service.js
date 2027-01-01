import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { Enrollment } from '../models/Enrollment.js';
import { StudentIdCard } from '../models/StudentIdCard.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getEnv } from '../config/env.js';
import { getNow } from '../utils/clock.js';
import { recordActivity } from './activityLog.service.js';
import { buildStudentIdCardPdfBuffer } from './idCardPdf.service.js';
import { getInstituteSettings } from './settings.service.js';

function generateOpaqueCardToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function serializeCardMeta(card) {
  return {
    id: String(card._id),
    studentId: String(card.studentId),
    status: card.status,
    courseId: card.courseId ? String(card.courseId) : null,
    batchId: card.batchId ? String(card.batchId) : null,
    academicYear: card.academicYear || '',
    issuedAt: card.issuedAt,
    revokedAt: card.revokedAt || null,
    revokeReason: card.revokeReason || '',
  };
}

async function getStudentEnrollmentContext(studentId) {
  const [student, activeEnr] = await Promise.all([
    User.findOne({ _id: studentId, role: 'student' })
      .select('_id name status avatar studentProfile.admissionNo')
      .lean(),
    Enrollment.findOne({ studentId, status: 'active' })
      .select('batchId academicYear')
      .lean(),
  ]);

  if (!student) throw new AppError('Student not found.', { statusCode: 404, code: 'NOT_FOUND' });

  let batch = null;
  let course = null;
  if (activeEnr?.batchId) {
    batch = await Batch.findById(activeEnr.batchId)
      .select('_id name courseId academicYear')
      .lean();
    if (batch?.courseId) {
      course = await Course.findById(batch.courseId)
        .select('_id name stream medium')
        .lean();
    }
  }

  return { student, activeEnr, batch, course };
}

function formatCourseLabel(course) {
  if (!course) return '';
  return `${course.name}${course.stream ? ` · ${course.stream}` : ''} (${course.medium})`;
}

async function createCardRecord({ studentId, activeEnr, batch, course, actorId, session = null }) {
  const doc = {
    studentId,
    token: generateOpaqueCardToken(),
    status: 'active',
    courseId: course?._id || batch?.courseId || null,
    batchId: batch?._id || null,
    academicYear: activeEnr?.academicYear || batch?.academicYear || '',
    issuedAt: getNow(),
    issuedBy: actorId,
  };
  if (session) {
    const [created] = await StudentIdCard.create([doc], { session });
    return created.toObject();
  }
  const created = await StudentIdCard.create(doc);
  return created.toObject();
}

export async function getStudentCardHistoryForAdmin({ studentId }) {
  const { student, activeEnr, course, batch } = await getStudentEnrollmentContext(studentId);
  const cards = await StudentIdCard.find({ studentId }).sort({ issuedAt: -1 }).lean();
  const active = cards.find((c) => c.status === 'active') || null;
  const expired = Boolean(
    active &&
      activeEnr &&
      active.academicYear &&
      activeEnr.academicYear &&
      active.academicYear !== activeEnr.academicYear
  );

  return {
    student: {
      id: String(student._id),
      name: student.name,
      status: student.status,
      admissionNo: student.studentProfile?.admissionNo || '',
      courseLabel: formatCourseLabel(course),
      batchName: batch?.name || '',
      currentAcademicYear: activeEnr?.academicYear || '',
    },
    activeCard: active ? { ...serializeCardMeta(active), expired } : null,
    history: cards.map(serializeCardMeta),
  };
}

export async function getMyIdCardMeta({ actor }) {
  if (actor.role !== 'student') {
    throw new AppError('Only students can access /id-cards/me.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const { student, activeEnr, course, batch } = await getStudentEnrollmentContext(actor._id);
  const cards = await StudentIdCard.find({ studentId: actor._id }).sort({ issuedAt: -1 }).lean();
  const active = cards.find((c) => c.status === 'active') || null;
  const hasAnyCard = cards.length > 0;
  const expired = Boolean(
    active &&
      activeEnr &&
      active.academicYear &&
      activeEnr.academicYear &&
      active.academicYear !== activeEnr.academicYear
  );

  return {
    student: {
      name: student.name,
      admissionNo: student.studentProfile?.admissionNo || '',
      courseLabel: formatCourseLabel(course),
      batchName: batch?.name || '',
      currentAcademicYear: activeEnr?.academicYear || '',
      hasPhoto: Boolean(student.avatar?.url),
    },
    activeCard: active ? { ...serializeCardMeta(active), expired } : null,
    wasRevoked: !active && hasAnyCard,
    canAutoIssue: !hasAnyCard && student.status === 'active' && Boolean(activeEnr),
  };
}

export async function issueIdCardForStudent({ actor, studentId }) {
  const { student, activeEnr, batch, course } = await getStudentEnrollmentContext(studentId);
  if (student.status !== 'active') {
    throw new AppError('Cannot issue an ID card for an inactive student.', {
      statusCode: 400,
      code: 'STUDENT_INACTIVE',
    });
  }
  if (!activeEnr) {
    throw new AppError('Student must have an active batch enrollment to issue an ID card.', {
      statusCode: 400,
      code: 'NO_ACTIVE_ENROLLMENT',
    });
  }

  const existing = await StudentIdCard.findOne({ studentId, status: 'active' }).lean();
  if (existing) return serializeCardMeta(existing);

  const created = await createCardRecord({
    studentId,
    activeEnr,
    batch,
    course,
    actorId: actor._id,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'id_card.issue',
    entity: 'studentIdCard',
    entityId: created._id,
    after: { studentId: String(studentId), academicYear: created.academicYear },
  });

  return serializeCardMeta(created);
}

export async function reissueIdCardForStudent({ actor, studentId, reason = 'Reissued by admin' }) {
  const { student, activeEnr, batch, course } = await getStudentEnrollmentContext(studentId);
  if (student.status !== 'active') {
    throw new AppError('Cannot reissue an ID card for an inactive student.', {
      statusCode: 400,
      code: 'STUDENT_INACTIVE',
    });
  }
  if (!activeEnr) {
    throw new AppError('Student must have an active batch enrollment to reissue an ID card.', {
      statusCode: 400,
      code: 'NO_ACTIVE_ENROLLMENT',
    });
  }

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      await StudentIdCard.updateMany(
        { studentId, status: 'active' },
        {
          $set: {
            status: 'revoked',
            revokedAt: getNow(),
            revokedBy: actor._id,
            revokeReason: String(reason || 'Reissued by admin').trim(),
          },
        },
        { session }
      );
      created = await createCardRecord({
        studentId,
        activeEnr,
        batch,
        course,
        actorId: actor._id,
        session,
      });
      await recordActivity({
        actorId: actor._id,
        action: 'id_card.reissue',
        entity: 'studentIdCard',
        entityId: created._id,
        after: { studentId: String(studentId), academicYear: created.academicYear },
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  return serializeCardMeta(created);
}

export async function revokeIdCard({ actor, cardId, reason = 'Revoked by admin' }) {
  const updated = await StudentIdCard.findOneAndUpdate(
    { _id: cardId, status: 'active' },
    {
      $set: {
        status: 'revoked',
        revokedAt: getNow(),
        revokedBy: actor._id,
        revokeReason: String(reason || 'Revoked by admin').trim(),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const existing = await StudentIdCard.findById(cardId).select('status').lean();
    if (!existing) throw new AppError('ID card not found.', { statusCode: 404, code: 'NOT_FOUND' });
    throw new AppError('This ID card is already revoked.', { statusCode: 409, code: 'ALREADY_REVOKED' });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'id_card.revoke',
    entity: 'studentIdCard',
    entityId: updated._id,
    before: { status: 'active' },
    after: { status: 'revoked', revokeReason: updated.revokeReason },
  });

  return serializeCardMeta(updated);
}

export async function generateIdCardPdfForStudent({ actor, studentId, allowAutoIssue = false }) {
  const { student, activeEnr, batch, course } = await getStudentEnrollmentContext(studentId);
  let card = await StudentIdCard.findOne({ studentId, status: 'active' }).lean();

  if (!card) {
    if (!allowAutoIssue) {
      throw new AppError('No active ID card exists for this student. Issue one first.', {
        statusCode: 404,
        code: 'NO_ACTIVE_CARD',
      });
    }
    // Answer #2: student auto-issues ONLY if they have NEVER had any card;
    // after a revocation, ONLY admin can issue!
    const priorCount = await StudentIdCard.countDocuments({ studentId });
    if (priorCount > 0) {
      throw new AppError('Your ID card was revoked. Please ask an admin to issue a new card.', {
        statusCode: 409,
        code: 'ID_CARD_REVOKED',
      });
    }
    if (student.status !== 'active' || !activeEnr) {
      throw new AppError('An active enrollment is required to download an ID card.', {
        statusCode: 400,
        code: 'NO_ACTIVE_ENROLLMENT',
      });
    }
    try {
      card = await createCardRecord({
        studentId,
        activeEnr,
        batch,
        course,
        actorId: actor._id,
      });
    } catch {
      card = await StudentIdCard.findOne({ studentId, status: 'active' }).lean();
      if (!card) throw new AppError('Could not generate ID card.', { statusCode: 500, code: 'CARD_ERROR' });
    }
  }

  const institute = await getInstituteSettings();
  const clientUrl = String(getEnv().CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const verifyUrl = `${clientUrl}/verify-id/${card.token}`;

  const buffer = await buildStudentIdCardPdfBuffer({
    card,
    student,
    courseLabel: formatCourseLabel(course),
    batchName: batch?.name || '',
    institute,
    verifyUrl,
  });

  const safeAdm = String(student.studentProfile?.admissionNo || 'student').replace(/[^a-zA-Z0-9_-]/g, '_');
  return { buffer, filename: `id-card-${safeAdm}.pdf` };
}

/**
 * Staff-only verification (admin/teacher). Checks live card status, student status,
 * active enrollment, and academicYear match (ID card #6: mismatch => Expired).
 */
export async function verifyIdCardByToken({ token }) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { valid: false, status: 'invalid', reason: 'not_found', message: 'Invalid or unknown ID card.' };
  }

  const card = await StudentIdCard.findOne({ token: cleanToken }).lean();
  if (!card) {
    return { valid: false, status: 'invalid', reason: 'not_found', message: 'No matching ID card found.' };
  }

  const { student, activeEnr, batch, course } = await getStudentEnrollmentContext(card.studentId);
  const details = {
    studentName: student.name,
    admissionNo: student.studentProfile?.admissionNo || '',
    photoUrl: student.avatar?.url || '',
    courseLabel: formatCourseLabel(course),
    batchName: batch?.name || '',
    cardAcademicYear: card.academicYear || '',
    currentAcademicYear: activeEnr?.academicYear || '',
    issuedAt: card.issuedAt,
  };

  if (card.status !== 'active') {
    return {
      valid: false,
      status: 'revoked',
      reason: 'revoked',
      message: 'This ID card has been revoked.',
      card: details,
    };
  }
  if (student.status !== 'active') {
    return {
      valid: false,
      status: 'inactive',
      reason: 'student_inactive',
      message: 'This student account is inactive.',
      card: details,
    };
  }
  if (!activeEnr) {
    return {
      valid: false,
      status: 'not_enrolled',
      reason: 'student_left',
      message: 'This student has no active batch enrollment.',
      card: details,
    };
  }
  // ID card #6: academic year must match current active enrollment!
  if (card.academicYear && activeEnr.academicYear && card.academicYear !== activeEnr.academicYear) {
    return {
      valid: false,
      status: 'expired',
      reason: 'expired',
      message: `This ID card expired (issued for ${card.academicYear}, student is currently in ${activeEnr.academicYear}).`,
      card: details,
    };
  }

  return {
    valid: true,
    status: 'valid',
    reason: null,
    message: 'Valid student ID card.',
    card: details,
  };
}
