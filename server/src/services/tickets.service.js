import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { Enrollment } from '../models/Enrollment.js';
import { Subject } from '../models/Subject.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, getTodayIST } from '../utils/clock.js';
import { escapeHtml } from '../utils/email.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import { generateStudentAdmissionNo, nextSequence } from './counter.service.js';
import { reservePublicAckEmailSlot, sendCentralEmail } from './email.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  findDuplicateStudents,
  findMatchingParents,
  generateTempPassword,
  sendWelcomeEmailAsync,
} from '../modules/users/users.service.js';

const BCRYPT_ROUNDS = 12;

const KIND_PREFIX = {
  inquiry: 'INQ',
  admission: 'ADM',
  complaint: 'CMP',
  feedback: 'FDB',
};

async function generateTicketRefNo(kind) {
  const year = getTodayIST().slice(0, 4);
  const seq = await nextSequence(`ticket_ref:${kind}:${year}`);
  const prefix = KIND_PREFIX[kind] || 'TKT';
  return `LN-${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

function makeFakeHoneypotRefNo(kind) {
  const year = getTodayIST().slice(0, 4);
  const prefix = KIND_PREFIX[kind] || 'TKT';
  return `LN-${prefix}-${year}-0000`;
}

/**
 * Addition #1: Public acknowledgement email — max 1 per address per IST day,
 * NEVER containing the visitor's typed message! Form succeeds even if email is skipped/fails.
 */
async function maybeSendPublicAckEmail({ email, refNo, kind }) {
  if (!email) return { sent: false, skipped: true, reason: 'no_email' };
  const cleanEmail = String(email).trim().toLowerCase();
  const allowed = await reservePublicAckEmailSlot(cleanEmail);
  if (!allowed) {
    return { sent: false, skipped: true, reason: 'daily_ack_limit' };
  }
  const label = kind === 'admission' ? 'admission request' : 'inquiry';
  const subject = `LearnNest received your ${label} (${refNo})`;
  const text = [
    'Hello,',
    '',
    `Thank you for contacting LearnNest. We have received your ${label}.`,
    `Reference number: ${refNo}`,
    '',
    'Our team will review it and reach out soon.',
  ].join('\n');
  const safeRef = escapeHtml(refNo);
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1F2A30;max-width:520px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 12px;color:#0F766E;">Thank you for contacting LearnNest</h2>
      <p>We have received your ${escapeHtml(label)}.</p>
      <p><strong>Reference number:</strong> ${safeRef}</p>
      <p style="font-size:13px;color:#5B6770;">Our team will review it and get back to you soon.</p>
    </div>
  `;
  return sendCentralEmail({
    to: cleanEmail,
    subject,
    text,
    html,
    category: 'announcements',
  });
}

function serializeTicket(t, { courseMap, userMap, isAdmin = false, duplicateInfo = null } = {}) {
  const base = {
    id: String(t._id),
    refNo: t.refNo,
    kind: t.kind,
    userId: t.userId ? String(t.userId) : null,
    name: t.name,
    email: t.email || '',
    phone: t.phone || '',
    subject: t.subject || '',
    message: t.message,
    status: t.status,
    decisionReason: t.decisionReason || '',
    decidedAt: t.decidedAt || null,
    createdUserId: t.createdUserId ? String(t.createdUserId) : null,
    createdParentId: t.createdParentId ? String(t.createdParentId) : null,
    createdEnrollmentId: t.createdEnrollmentId ? String(t.createdEnrollmentId) : null,
    replies: (t.replies || []).map((r) => ({
      id: String(r._id),
      userId: String(r.userId),
      authorName: r.authorName,
      authorRole: r.authorRole,
      text: r.text,
      at: r.at,
    })),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };

  if (isAdmin) {
    base.aboutCategory = t.aboutCategory || '';
    if (t.userId && userMap?.get(String(t.userId))) {
      const u = userMap.get(String(t.userId));
      base.senderRole = u.role;
      base.senderUsername = u.username;
    }
  }

  if (t.kind === 'admission' && t.admissionData) {
    const ad = t.admissionData;
    const course = courseMap?.get(String(ad.courseId));
    base.admissionData = {
      student: { ...ad.student },
      parent: { ...ad.parent },
      courseId: String(ad.courseId),
      courseName: course ? `${course.name}${course.stream ? ` (${course.stream})` : ''}` : 'Course',
      courseStatus: course?.status || 'unknown',
      consentGiven: Boolean(ad.consentGiven),
      consentAt: ad.consentAt,
    };
    if (isAdmin && duplicateInfo) {
      base.duplicatePending = duplicateInfo.duplicatePending || [];
      base.isDuplicatePending = (duplicateInfo.duplicatePending || []).length > 0;
      base.existingStudentMatches = duplicateInfo.existingStudentMatches || [];
      base.existingParentMatches = duplicateInfo.existingParentMatches || [];
    }
  }

  return base;
}

async function notifyAdminsOfTicket({ refNo, kind, ticketId }) {
  const admins = await User.find({ role: 'admin', status: 'active' })
    .select('_id name email notificationPrefs')
    .lean();
  const labels = {
    inquiry: 'New inquiry',
    admission: 'New online admission request',
    complaint: 'New complaint',
    feedback: 'New feedback',
  };
  for (const admin of admins) {
    try {
      await notifyUserWithPrefs({
        user: admin,
        type: 'ticket_new',
        title: `${labels[kind] || 'New ticket'} (${refNo})`,
        body: 'Open Tickets to review.',
        link: `/admin/tickets?id=${ticketId}`,
        dedupeKey: `ticket_new:${ticketId}:u:${admin._id}`,
        sendEmail: false,
      });
    } catch {
      // Never block ticket submission for notification errors.
    }
  }
}

/**
 * Public inquiry or admission submission (no auth).
 * - Honeypot (`website` non-empty) silently returns fake success without saving.
 * - Never reveals whether an account already exists.
 * - Public acknowledgement email capped at 1/address/day and never echoes visitor message.
 */
export async function submitPublicTicket({ data }) {
  // Spam honeypot: return benign fake-success response so bots cannot probe.
  if (data.website && String(data.website).trim().length > 0) {
    return {
      refNo: makeFakeHoneypotRefNo(data.kind),
      kind: data.kind,
      status: 'open',
      message: 'Your request has been received. Keep your reference number for follow-up.',
      ackEmailSkipped: true,
    };
  }

  const now = getNow();
  if (data.kind === 'admission') {
    const ad = data.admissionData;
    if (!ad || !ad.consentGiven) {
      throw new AppError('Guardian consent is required to submit an admission request.', {
        statusCode: 400,
        code: 'CONSENT_REQUIRED',
      });
    }
    const course = await Course.findOne({ _id: ad.courseId, status: 'active' })
      .select('_id')
      .lean();
    if (!course) {
      throw new AppError('Please choose a valid active course.', {
        statusCode: 400,
        code: 'INVALID_COURSE',
      });
    }

    const refNo = await generateTicketRefNo('admission');
    const created = await Ticket.create({
      refNo,
      kind: 'admission',
      userId: null,
      name: ad.student.name,
      email: ad.student.email || ad.parent.email || undefined,
      phone: ad.parent.phone,
      subject: 'Online Admission Request',
      message: data.message || `Online admission request for ${ad.student.name}.`,
      admissionData: {
        student: {
          name: ad.student.name,
          dob: ad.student.dob || undefined,
          gender: ad.student.gender || undefined,
          phone: ad.student.phone || undefined,
          email: ad.student.email ? ad.student.email.toLowerCase() : undefined,
          address: ad.student.address || undefined,
        },
        parent: {
          name: ad.parent.name,
          phone: ad.parent.phone,
          email: ad.parent.email ? ad.parent.email.toLowerCase() : undefined,
          relation: ad.parent.relation || undefined,
        },
        courseId: course._id,
        consentGiven: true,
        consentAt: now,
      },
      status: 'open',
    });

    await notifyAdminsOfTicket({ refNo, kind: 'admission', ticketId: created._id });
    const ackEmail = ad.parent.email || ad.student.email || '';
    const ackRes = await maybeSendPublicAckEmail({ email: ackEmail, refNo, kind: 'admission' });

    return {
      refNo,
      kind: 'admission',
      status: 'open',
      message: 'Your admission request has been received. Keep your reference number for follow-up.',
      ackEmailSent: Boolean(ackRes?.sent),
      ackEmailSkipped: Boolean(ackRes?.skipped),
    };
  }

  // Public inquiry
  const refNo = await generateTicketRefNo('inquiry');
  const created = await Ticket.create({
    refNo,
    kind: 'inquiry',
    userId: null,
    name: data.name,
    email: data.email ? data.email.toLowerCase() : undefined,
    phone: data.phone || undefined,
    subject: data.subject || 'General Inquiry',
    message: data.message,
    status: 'open',
  });

  await notifyAdminsOfTicket({ refNo, kind: 'inquiry', ticketId: created._id });
  const ackRes = await maybeSendPublicAckEmail({ email: data.email, refNo, kind: 'inquiry' });

  return {
    refNo,
    kind: 'inquiry',
    status: 'open',
    message: 'Your inquiry has been received. Keep your reference number for follow-up.',
    ackEmailSent: Boolean(ackRes?.sent),
    ackEmailSkipped: Boolean(ackRes?.skipped),
  };
}

/**
 * Logged-in complaint or feedback submission.
 */
export async function submitLoggedInTicket({ actor, data }) {
  const refNo = await generateTicketRefNo(data.kind);
  const created = await Ticket.create({
    refNo,
    kind: data.kind,
    userId: actor._id,
    name: actor.name,
    email: actor.email || undefined,
    phone: actor.phone || undefined,
    subject: data.subject || (data.kind === 'complaint' ? 'Complaint' : 'Feedback'),
    message: data.message,
    aboutCategory: data.aboutCategory || undefined,
    status: 'open',
  });

  await notifyAdminsOfTicket({ refNo, kind: data.kind, ticketId: created._id });
  return serializeTicket(created.toObject(), { isAdmin: actor.role === 'admin' });
}

async function computeAdmissionDuplicateInfo(ticket, allOpenAdmissions) {
  if (ticket.kind !== 'admission' || !ticket.admissionData) return null;
  const st = ticket.admissionData.student || {};
  const pt = ticket.admissionData.parent || {};
  const normName = String(st.name || '').trim().toLowerCase();
  const normDob = String(st.dob || '').trim();
  const normPhone = String(pt.phone || '').trim();
  const normEmail = String(pt.email || '').trim().toLowerCase();

  const duplicatePending = [];
  for (const other of allOpenAdmissions) {
    if (String(other._id) === String(ticket._id)) continue;
    const os = other.admissionData?.student || {};
    const op = other.admissionData?.parent || {};
    const sameStudent =
      normName &&
      String(os.name || '').trim().toLowerCase() === normName &&
      ((normDob && String(os.dob || '').trim() === normDob) ||
        (normPhone && String(op.phone || '').trim() === normPhone));
    const sameParent =
      (normPhone && String(op.phone || '').trim() === normPhone) ||
      (normEmail && String(op.email || '').trim().toLowerCase() === normEmail);
    if (sameStudent || sameParent) {
      duplicatePending.push({ id: String(other._id), refNo: other.refNo, studentName: os.name || '' });
    }
  }

  const [existingStudentMatches, existingParentMatches] = await Promise.all([
    findDuplicateStudents({ name: st.name, dob: st.dob }),
    findMatchingParents({ email: pt.email, phone: pt.phone }),
  ]);

  return { duplicatePending, existingStudentMatches, existingParentMatches };
}

export async function listTickets({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 50 });
  const isAdmin = actor.role === 'admin';
  const filter = {};

  if (!isAdmin) {
    // Complaints & feedback are strictly private to sender & admin (including ones about teachers!).
    filter.userId = actor._id;
    filter.kind = { $in: ['complaint', 'feedback'] };
  }
  if (query.kind) filter.kind = query.kind;
  if (query.status) filter.status = query.status;
  if (query.search) {
    const rx = new RegExp(String(query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ refNo: rx }, { name: rx }, { email: rx }, { phone: rx }, { subject: rx }];
  }

  const [items, total, openAdmissions] = await Promise.all([
    Ticket.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Ticket.countDocuments(filter),
    isAdmin
      ? Ticket.find({ kind: 'admission', status: { $in: ['open', 'in_progress'] } })
          .select('_id refNo admissionData.student.name admissionData.student.dob admissionData.parent.phone admissionData.parent.email')
          .lean()
      : [],
  ]);

  const courseIds = [
    ...new Set(items.filter((t) => t.admissionData?.courseId).map((t) => String(t.admissionData.courseId))),
  ];
  const userIds = [...new Set(items.filter((t) => t.userId).map((t) => String(t.userId)))];
  const [courses, users] = await Promise.all([
    courseIds.length ? Course.find({ _id: { $in: courseIds } }).select('name stream status').lean() : [],
    userIds.length ? User.find({ _id: { $in: userIds } }).select('role username name').lean() : [],
  ]);
  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const serialized = [];
  for (const t of items) {
    const duplicateInfo = isAdmin && t.kind === 'admission'
      ? await computeAdmissionDuplicateInfo(t, openAdmissions)
      : null;
    serialized.push(serializeTicket(t, { courseMap, userMap, isAdmin, duplicateInfo }));
  }

  const filtered = query.duplicateOnly === 'true' && isAdmin
    ? serialized.filter((t) => t.isDuplicatePending)
    : serialized;

  return {
    items: filtered,
    meta: buildPaginationMeta({ page, limit, total: query.duplicateOnly === 'true' ? filtered.length : total }),
  };
}

export async function getTicketById({ actor, id }) {
  const t = await Ticket.findById(id).lean();
  if (!t) throw new AppError('Ticket not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const isAdmin = actor.role === 'admin';
  const isOwner = t.userId && String(t.userId) === String(actor._id);
  if (!isAdmin && !isOwner) {
    throw new AppError('You do not have permission to view this ticket.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const [course, owner, openAdmissions] = await Promise.all([
    t.admissionData?.courseId
      ? Course.findById(t.admissionData.courseId).select('name stream status').lean()
      : null,
    t.userId ? User.findById(t.userId).select('role username name').lean() : null,
    isAdmin && t.kind === 'admission'
      ? Ticket.find({ kind: 'admission', status: { $in: ['open', 'in_progress'] } })
          .select('_id refNo admissionData.student.name admissionData.student.dob admissionData.parent.phone admissionData.parent.email')
          .lean()
      : [],
  ]);

  const courseMap = new Map(course ? [[String(course._id), course]] : []);
  const userMap = new Map(owner ? [[String(owner._id), owner]] : []);
  const duplicateInfo = isAdmin && t.kind === 'admission'
    ? await computeAdmissionDuplicateInfo(t, openAdmissions)
    : null;

  return serializeTicket(t, { courseMap, userMap, isAdmin, duplicateInfo });
}

export async function replyToTicket({ actor, id, text }) {
  const t = await Ticket.findById(id).lean();
  if (!t) throw new AppError('Ticket not found.', { statusCode: 404, code: 'NOT_FOUND' });

  const isAdmin = actor.role === 'admin';
  const isOwner = t.userId && String(t.userId) === String(actor._id);
  if (!isAdmin && !isOwner) {
    throw new AppError('You do not have permission to reply to this ticket.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const now = getNow();
  const reply = {
    _id: new mongoose.Types.ObjectId(),
    userId: actor._id,
    authorName: actor.name,
    authorRole: actor.role,
    text,
    at: now,
  };
  const nextStatus = isAdmin && t.status === 'open' ? 'in_progress' : t.status;
  const updated = await Ticket.findByIdAndUpdate(
    t._id,
    { $push: { replies: reply }, $set: { status: nextStatus } },
    { returnDocument: 'after' }
  ).lean();

  if (isAdmin && t.userId) {
    await notifyUserWithPrefs({
      userId: t.userId,
      type: 'ticket_reply',
      title: `Reply on ${t.refNo}`,
      body: text.slice(0, 180),
      link: `/tickets?id=${t._id}`,
      dedupeKey: `ticket_reply:${reply._id}:u:${t.userId}`,
      emailCategory: 'announcements',
    });
  } else if (!isAdmin) {
    await notifyAdminsOfTicket({ refNo: t.refNo, kind: t.kind, ticketId: t._id });
  }

  return serializeTicket(updated, { isAdmin });
}

export async function updateTicketStatus({ actor, id, status, decisionReason }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can update ticket status.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const t = await Ticket.findById(id).lean();
  if (!t) throw new AppError('Ticket not found.', { statusCode: 404, code: 'NOT_FOUND' });

  if (t.kind === 'admission' && status === 'resolved') {
    throw new AppError('Use the admission approval endpoint to approve online admissions.', {
      statusCode: 400,
      code: 'USE_APPROVE_ENDPOINT',
    });
  }
  if (status === 'rejected' && !String(decisionReason || '').trim()) {
    throw new AppError('A reason is required when rejecting.', {
      statusCode: 400,
      code: 'REASON_REQUIRED',
    });
  }

  const now = getNow();
  const updated = await Ticket.findByIdAndUpdate(
    t._id,
    {
      $set: {
        status,
        ...(decisionReason !== undefined ? { decisionReason } : {}),
        ...(status === 'resolved' || status === 'rejected'
          ? { decidedBy: actor._id, decidedAt: now }
          : {}),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (t.userId) {
    await notifyUserWithPrefs({
      userId: t.userId,
      type: 'ticket_status',
      title: `Ticket ${t.refNo} marked ${status.replace('_', ' ')}`,
      body: decisionReason || 'Open Tickets to view details.',
      link: `/tickets?id=${t._id}`,
      dedupeKey: `ticket_status:${t._id}:${status}:${now.getTime()}`,
      emailCategory: 'announcements',
    });
  } else if (t.email && status === 'rejected') {
    await sendCentralEmail({
      to: t.email,
      subject: `Update on your LearnNest request (${t.refNo})`,
      text: `Your request (${t.refNo}) could not be accepted.\nReason: ${decisionReason}`,
      category: 'announcements',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'ticket.status',
    entity: 'tickets',
    entityId: t._id,
    before: { status: t.status },
    after: { status },
  });

  return serializeTicket(updated, { isAdmin: true });
}

/**
 * Online Admission Rejection (requires reason, conditional status check against races).
 */
export async function rejectAdmission({ actor, id, reason }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can reject admissions.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const now = getNow();
  const updated = await Ticket.findOneAndUpdate(
    { _id: id, kind: 'admission', status: { $in: ['open', 'in_progress'] } },
    {
      $set: {
        status: 'rejected',
        decisionReason: reason,
        decidedBy: actor._id,
        decidedAt: now,
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    const exists = await Ticket.findById(id).select('kind status').lean();
    if (!exists || exists.kind !== 'admission') {
      throw new AppError('Admission request not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    throw new AppError(`This admission request has already been ${exists.status}.`, {
      statusCode: 409,
      code: 'ALREADY_DECIDED',
    });
  }

  const applicantEmail = updated.admissionData?.parent?.email || updated.admissionData?.student?.email || updated.email;
  if (applicantEmail) {
    await sendCentralEmail({
      to: applicantEmail,
      subject: `Update on admission request (${updated.refNo})`,
      text: `Hello,\n\nYour online admission request (${updated.refNo}) could not be approved.\nReason: ${reason}\n\nThank you for contacting LearnNest.`,
      category: 'announcements',
    });
  }

  await recordActivity({
    actorId: actor._id,
    action: 'admission.reject',
    entity: 'tickets',
    entityId: updated._id,
    after: { status: 'rejected', reason },
  });

  return serializeTicket(updated, { isAdmin: true });
}

/**
 * Online Admission Approval — ALL OR NOTHING in a single MongoDB transaction!
 * - Double approval / concurrent admins blocked (`409 ALREADY_DECIDED`).
 * - Addition #5: Refuses approval if course is archived (`400 COURSE_ARCHIVED`).
 * - Reuses `findDuplicateStudents` & `findMatchingParents`.
 * - Records `guardianConsent` pointing to linked/created parent.
 * - Optionally enrolls into `batchId` with atomic capacity check (`activeCount < capacity`).
 * - Temporary passwords returned ONCE, never logged!
 * - Addition #5: Student without email sends student's credentials to parent's email.
 */
export async function approveAdmission({ actor, id, data = {} }) {
  if (actor.role !== 'admin') {
    throw new AppError('Only admins can approve admissions.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const studentTempPassword = generateTempPassword();
  const studentPasswordHash = await bcrypt.hash(studentTempPassword, BCRYPT_ROUNDS);
  let parentTempPassword = null;
  let parentPasswordHash = null;

  let result = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const ticket = await Ticket.findOneAndUpdate(
        { _id: id, kind: 'admission', status: { $in: ['open', 'in_progress'] } },
        { $set: { status: 'resolved', decidedBy: actor._id, decidedAt: getNow() } },
        { session, returnDocument: 'after' }
      ).lean();

      if (!ticket) {
        const exists = await Ticket.findById(id).select('kind status').session(session).lean();
        if (!exists || exists.kind !== 'admission') {
          throw new AppError('Admission request not found.', { statusCode: 404, code: 'NOT_FOUND' });
        }
        throw new AppError(`This admission request has already been ${exists.status}.`, {
          statusCode: 409,
          code: 'ALREADY_DECIDED',
        });
      }

      const ad = ticket.admissionData;
      // Addition #5: Refuse approval if course is archived!
      const course = await Course.findById(ad.courseId).session(session).lean();
      if (!course || course.status !== 'active') {
        throw new AppError('Cannot approve admission: the requested course is archived or unavailable.', {
          statusCode: 400,
          code: 'COURSE_ARCHIVED',
        });
      }

      // Reuse duplicate-student check
      if (!data.confirmDuplicate) {
        const dupStudents = await findDuplicateStudents({
          name: ad.student.name,
          dob: ad.student.dob,
          session,
        });
        if (dupStudents.length > 0) {
          throw new AppError(
            'A student with the same name and date of birth already exists. Confirm to approve anyway.',
            { statusCode: 409, code: 'DUPLICATE_STUDENT_WARNING', fields: { matches: dupStudents } }
          );
        }
      }

      // Link existing parent OR create new parent (with existing-parent match check!)
      let parentDoc = null;
      let createdNewParent = false;
      if (data.linkParentId) {
        parentDoc = await User.findOne({ _id: data.linkParentId, role: 'parent', status: 'active' })
          .session(session)
          .lean();
        if (!parentDoc) {
          throw new AppError('Selected existing parent account was not found or is inactive.', {
            statusCode: 400,
            code: 'INVALID_PARENT_LINK',
          });
        }
      } else {
        if (!data.confirmNewParent) {
          const parentMatches = await findMatchingParents({
            email: ad.parent.email,
            phone: ad.parent.phone,
            session,
          });
          if (parentMatches.length > 0) {
            throw new AppError(
              'An existing parent matches this phone or email. Link that parent instead, or confirm creating a new account.',
              { statusCode: 409, code: 'EXISTING_PARENT_MATCH', fields: { matches: parentMatches } }
            );
          }
        }
        const parentUsername = String(data.parentUsername || '').trim().toLowerCase();
        if (!parentUsername) {
          throw new AppError('Choose a username for the new parent account, or link an existing parent.', {
            statusCode: 400,
            code: 'PARENT_USERNAME_REQUIRED',
          });
        }
        if (/^ln\d{4}-\d{4}$/i.test(parentUsername)) {
          throw new AppError('Parent username cannot use the reserved student ID format.', {
            statusCode: 400,
            code: 'RESERVED_USERNAME',
          });
        }
        parentTempPassword = generateTempPassword();
        parentPasswordHash = await bcrypt.hash(parentTempPassword, BCRYPT_ROUNDS);
        const [pCreated] = await User.create(
          [
            {
              role: 'parent',
              username: parentUsername,
              name: ad.parent.name,
              email: ad.parent.email || undefined,
              phone: ad.parent.phone || undefined,
              status: 'active',
              passwordHash: parentPasswordHash,
              mustChangePassword: true,
              tokenVersion: 0,
              notificationPrefs: { email: true, inApp: true },
            },
          ],
          { session }
        );
        parentDoc = pCreated.toObject();
        createdNewParent = true;
      }

      // Generate atomic student admission ID inside? Note: nextSequence outside tx is fine (never reused).
      const admissionNo = await generateStudentAdmissionNo();
      const studentUsername = admissionNo.toLowerCase();

      const [studentDoc] = await User.create(
        [
          {
            role: 'student',
            username: studentUsername,
            name: ad.student.name,
            email: ad.student.email || undefined,
            phone: ad.student.phone || undefined,
            status: 'active',
            passwordHash: studentPasswordHash,
            mustChangePassword: true,
            tokenVersion: 0,
            notificationPrefs: { email: true, inApp: true },
            studentProfile: {
              admissionNo,
              dob: ad.student.dob || undefined,
              gender: ad.student.gender || undefined,
              address: ad.student.address || undefined,
              parentIds: [parentDoc._id],
              guardianConsent: {
                byId: parentDoc._id,
                at: ad.consentAt || ticket.createdAt,
              },
            },
          },
        ],
        { session }
      );

      // Optional enrollment with atomic capacity check inside the SAME transaction!
      let enrollmentDoc = null;
      if (data.batchId) {
        const batch = await Batch.findOne({ _id: data.batchId, status: 'active' }).session(session).lean();
        if (!batch) {
          throw new AppError('Selected batch does not exist or is archived.', {
            statusCode: 400,
            code: 'INVALID_BATCH',
          });
        }
        if (String(batch.courseId) !== String(course._id)) {
          throw new AppError('Selected batch does not belong to the requested course.', {
            statusCode: 400,
            code: 'BATCH_COURSE_MISMATCH',
          });
        }
        const subjectIds = [...new Set((data.subjectIds || []).map(String))];
        if (subjectIds.length) {
          const validSubs = await Subject.countDocuments({
            _id: { $in: subjectIds },
            courseId: course._id,
            status: 'active',
          }).session(session);
          if (validSubs !== subjectIds.length) {
            throw new AppError('One or more selected subjects are invalid for this course.', {
              statusCode: 400,
              code: 'INVALID_SUBJECT',
            });
          }
        }
        const reserved = await Batch.findOneAndUpdate(
          {
            _id: batch._id,
            status: 'active',
            $expr: { $lt: ['$activeCount', '$capacity'] },
          },
          { $inc: { activeCount: 1 } },
          { session, returnDocument: 'after' }
        ).lean();
        if (!reserved) {
          throw new AppError('Selected batch is full. Approval rolled back.', {
            statusCode: 409,
            code: 'BATCH_FULL',
          });
        }
        const [enr] = await Enrollment.create(
          [
            {
              studentId: studentDoc._id,
              batchId: batch._id,
              academicYear: batch.academicYear,
              status: 'active',
              from: data.from || getTodayIST(),
              concessionPercent: Number(data.concessionPercent || 0),
              subjectIds: subjectIds.map((sid) => new mongoose.Types.ObjectId(sid)),
              feePlanId: data.feePlanId || undefined,
            },
          ],
          { session }
        );
        enrollmentDoc = enr.toObject();
      }

      await Ticket.updateOne(
        { _id: ticket._id },
        {
          $set: {
            createdUserId: studentDoc._id,
            createdParentId: parentDoc._id,
            createdEnrollmentId: enrollmentDoc?._id || null,
            decisionReason: data.note || 'Approved',
          },
        },
        { session }
      );

      await recordActivity({
        actorId: actor._id,
        action: 'admission.approve',
        entity: 'tickets',
        entityId: ticket._id,
        after: {
          status: 'resolved',
          studentUsername,
          admissionNo,
          parentLinkedExisting: !createdNewParent,
          enrolledBatchId: enrollmentDoc ? String(enrollmentDoc.batchId) : null,
        },
        session,
      });

      result = {
        ticketId: String(ticket._id),
        refNo: ticket.refNo,
        student: {
          id: String(studentDoc._id),
          name: studentDoc.name,
          username: studentDoc.username,
          admissionNo,
          email: studentDoc.email || '',
          temporaryPassword: studentTempPassword,
        },
        parent: {
          id: String(parentDoc._id),
          name: parentDoc.name,
          username: parentDoc.username,
          email: parentDoc.email || '',
          isNew: createdNewParent,
          ...(createdNewParent ? { temporaryPassword: parentTempPassword } : {}),
        },
        enrollment: enrollmentDoc
          ? { id: String(enrollmentDoc._id), batchId: String(enrollmentDoc.batchId), from: enrollmentDoc.from }
          : null,
      };
    });
  } finally {
    await session.endSession();
  }

  // Send welcome emails AFTER commit!
  // Addition #5: If student has no email, send student credentials to parent's email (labelled for child).
  const studentRecipientEmail = result.student.email || result.parent.email;
  const sentToParentForStudent = !result.student.email && Boolean(result.parent.email);
  if (studentRecipientEmail) {
    sendWelcomeEmailAsync({
      to: studentRecipientEmail,
      name: result.student.name,
      username: result.student.username,
      role: 'student',
      temporaryPassword: result.student.temporaryPassword,
      isForChild: sentToParentForStudent,
    });
  }
  if (result.parent.isNew && result.parent.email) {
    sendWelcomeEmailAsync({
      to: result.parent.email,
      name: result.parent.name,
      username: result.parent.username,
      role: 'parent',
      temporaryPassword: result.parent.temporaryPassword,
    });
  }

  return {
    ...result,
    credentialsSentToParent: sentToParentForStudent,
  };
}
