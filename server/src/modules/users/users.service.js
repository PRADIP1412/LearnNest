import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Batch } from '../../models/Batch.js';
import { Enrollment } from '../../models/Enrollment.js';
import { Subject } from '../../models/Subject.js';
import { Lecture } from '../../models/Lecture.js';
import { TeacherLeave } from '../../models/TeacherLeave.js';
import { getNow, getTodayIST } from '../../utils/clock.js';
import { AppError } from '../../middlewares/errorHandler.js';
import {
  buildPaginationMeta,
  parsePagination,
} from '../../utils/pagination.js';
import { escapeHtml } from '../../utils/email.js';
import { sendCentralEmail } from '../../services/email.service.js';
import {
  deleteCloudinaryAsset,
  getExpiringDocumentUrl,
  verifyUploadedStudentDocument,
} from '../../utils/cloudinary.js';
import { generateStudentAdmissionNo } from '../../services/counter.service.js';
import { recordActivity } from '../../services/activityLog.service.js';
import {
  cancelBookedPtmsForParentUnlinked,
  cancelFuturePtmsForDeactivatedUser,
} from '../../services/ptm.service.js';

const BCRYPT_ROUNDS = 12;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function generateTempPassword(length = 12) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  for (let i = chars.length; i < length; i += 1) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function sendWelcomeEmailAsync({ to, name, username, role, temporaryPassword, isForChild = false }) {
  if (!to) return;
  const safeName = escapeHtml(name);
  const safeUser = escapeHtml(username);
  const safeRole = escapeHtml(role);
  const safeTemp = escapeHtml(temporaryPassword);

  const subject = isForChild
    ? `LearnNest student account ready for ${name} (@${username})`
    : `Your LearnNest ${role} account is ready`;
  const text = [
    isForChild ? `Hello,` : `Hello ${name},`,
    '',
    isForChild
      ? `The LearnNest student account for ${name} has been created (no student email was provided, so credentials are sent to the guardian email).`
      : `Your LearnNest ${role} account has been created.`,
    `Username: ${username}`,
    `Temporary password: ${temporaryPassword}`,
    '',
    'This temporary password must be changed on first login.',
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1F2A30;max-width:520px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 12px;color:#0F766E;">Welcome to LearnNest</h2>
      <p>${isForChild ? 'Hello,' : `Hello ${safeName},`}</p>
      <p>${
        isForChild
          ? `The LearnNest <strong>student</strong> account for <strong>${safeName}</strong> is ready. Since no student email was provided, these credentials are being sent to the parent/guardian.`
          : `Your LearnNest <strong>${safeRole}</strong> account has been created.`
      }</p>
      <p><strong>Username:</strong> ${safeUser}<br/><strong>Temporary password:</strong> ${safeTemp}</p>
      <p style="font-size:13px;color:#5B6770;">Please sign in and change this temporary password immediately.</p>
    </div>
  `;

  setImmediate(() => {
    sendCentralEmail({ to, subject, text, html, category: 'security' }).catch(() => {});
  });
}

function sendTempResetEmailAsync({ to, name, username, temporaryPassword }) {
  if (!to) return;
  const safeName = escapeHtml(name);
  const safeUser = escapeHtml(username);
  const safeTemp = escapeHtml(temporaryPassword);

  const subject = `Your LearnNest password was reset (@${username})`;
  const text = [
    `Hello ${name},`,
    '',
    `An administrator reset the password for your LearnNest account (@${username}).`,
    `Temporary password: ${temporaryPassword}`,
    '',
    'All previous sessions were signed out. You must change this password when you sign in.',
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1F2A30;max-width:520px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 12px;color:#0F766E;">Password Reset by Admin</h2>
      <p>Hello ${safeName},</p>
      <p>An administrator reset the password for your LearnNest account (<strong>${safeUser}</strong>).</p>
      <p><strong>Temporary password:</strong> ${safeTemp}</p>
      <p style="font-size:13px;color:#5B6770;">All previous sessions were signed out. You must set a new password on your next login.</p>
    </div>
  `;

  setImmediate(() => {
    sendCentralEmail({ to, subject, text, html, category: 'security' }).catch(() => {});
  });
}

export async function findDuplicateStudents({ name, dob, session }) {
  if (!name || !dob) return [];
  const nameRx = new RegExp(`^${escapeRegex(name)}$`, 'i');
  const q = User.find({
    role: 'student',
    name: nameRx,
    'studentProfile.dob': dob,
  })
    .select('name username status studentProfile.admissionNo studentProfile.dob')
    .limit(10)
    .lean();
  if (session) q.session(session);
  const matches = await q;
  return matches.map((m) => ({
    id: String(m._id),
    name: m.name,
    username: m.username,
    admissionNo: m.studentProfile?.admissionNo || '',
    dob: m.studentProfile?.dob || '',
    status: m.status,
  }));
}

export async function findMatchingParents({ email, phone, session }) {
  const orConditions = [];
  if (email) orConditions.push({ email: String(email).trim().toLowerCase() });
  if (phone) orConditions.push({ phone: String(phone).trim() });
  if (!orConditions.length) return [];
  const q = User.find({
    role: 'parent',
    $or: orConditions,
  })
    .select('name username email phone status')
    .limit(10)
    .lean();
  if (session) q.session(session);
  const matches = await q;
  return matches.map((p) => ({
    id: String(p._id),
    name: p.name,
    username: p.username,
    email: p.email || '',
    phone: p.phone || '',
    status: p.status,
  }));
}

function validateNoOverlappingAvailability(slots = []) {
  const byDay = new Map();
  for (const slot of slots) {
    const daySlots = byDay.get(slot.day) || [];
    daySlots.push(slot);
    byDay.set(slot.day, daySlots);
  }

  for (const [day, daySlots] of byDay.entries()) {
    const sorted = [...daySlots].sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].startMin < sorted[i - 1].endMin) {
        throw new AppError(
          `Availability slots overlap on day ${day}.`,
          {
            statusCode: 400,
            code: 'AVAILABILITY_OVERLAP',
            fields: { 'teacherProfile.availability': `Overlapping slots on day ${day}` },
          }
        );
      }
    }
  }
}

async function getTeacherAccessibleStudentIds(teacherId, { batchId } = {}) {
  const batchFilter = {
    status: 'active',
    'teaching.teacherId': teacherId,
  };
  if (batchId) {
    batchFilter._id = new mongoose.Types.ObjectId(batchId);
  }

  const batches = await Batch.find(batchFilter).select('_id').lean();
  const batchIds = batches.map((b) => b._id);
  if (!batchIds.length) return [];

  const enrollments = await Enrollment.find({
    batchId: { $in: batchIds },
    status: 'active',
  })
    .select('studentId')
    .lean();

  return [...new Set(enrollments.map((e) => String(e.studentId)))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );
}

async function hydrateRemarks(remarks = []) {
  if (!remarks.length) return [];
  const authorIds = [...new Set(remarks.map((r) => String(r.teacherId)))];
  const authors = await User.find({ _id: { $in: authorIds } })
    .select('name username role')
    .lean();
  const authorMap = new Map(authors.map((a) => [String(a._id), a]));

  return [...remarks]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .map((r) => {
      const author = authorMap.get(String(r.teacherId));
      return {
        teacherId: String(r.teacherId),
        teacherName: author?.name || '',
        teacherRole: author?.role || '',
        text: r.text,
        visibleToParent: Boolean(r.visibleToParent),
        at: r.at,
      };
    });
}

function serializeAdminUserListItem(user) {
  return {
    id: String(user._id),
    role: user.role,
    username: user.username,
    name: user.name,
    email: user.email || '',
    phone: user.phone || '',
    status: user.status,
    mustChangePassword: Boolean(user.mustChangePassword),
    avatar: user.avatar
      ? { url: user.avatar.url, publicId: user.avatar.publicId }
      : null,
    admissionNo: user.studentProfile?.admissionNo || '',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function serializeTeacherStudentListItem(user) {
  // Limited projection: NO email, phone, DOB, address, documents, consent, or fee/concession fields.
  return {
    id: String(user._id),
    role: user.role,
    username: user.username,
    name: user.name,
    status: user.status,
    admissionNo: user.studentProfile?.admissionNo || '',
  };
}

function serializeAdminUserDetail(user, { parents = [], children = [], remarks = [] } = {}) {
  const base = {
    id: String(user._id),
    role: user.role,
    username: user.username,
    name: user.name,
    email: user.email || '',
    phone: user.phone || '',
    avatar: user.avatar
      ? {
          url: user.avatar.url,
          publicId: user.avatar.publicId,
          type: user.avatar.type || '',
          name: user.avatar.name || '',
          size: user.avatar.size ?? 0,
        }
      : null,
    status: user.status,
    mustChangePassword: Boolean(user.mustChangePassword),
    notificationPrefs: {
      email: user.notificationPrefs?.email ?? true,
      inApp: user.notificationPrefs?.inApp ?? true,
    },
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };

  if (user.role === 'student') {
    const sp = user.studentProfile || {};
    const docs = (sp.documents || []).map((doc) => {
      const f = doc.file || {};
      let download = { url: '', expiresAt: null };
      if (f.publicId) {
        try {
          download = getExpiringDocumentUrl({
            publicId: f.publicId,
            mimeType: f.type,
            urlMarker: f.url || '',
          });
        } catch {
          download = { url: '', expiresAt: null };
        }
      }
      return {
        label: doc.label,
        publicId: f.publicId || '',
        type: f.type || '',
        name: f.name || '',
        size: f.size ?? 0,
        downloadUrl: download.url,
        expiresAt: download.expiresAt,
      };
    });

    base.studentProfile = {
      admissionNo: sp.admissionNo || '',
      dob: sp.dob || '',
      gender: sp.gender || '',
      address: sp.address || '',
      parentIds: (sp.parentIds || []).map(String),
      parents: parents.map((p) => ({
        id: String(p._id),
        name: p.name,
        username: p.username,
        email: p.email || '',
        phone: p.phone || '',
        status: p.status,
      })),
      documents: docs,
      guardianConsent: sp.guardianConsent?.byId
        ? {
            byId: String(sp.guardianConsent.byId),
            at: sp.guardianConsent.at,
          }
        : null,
      remarks,
      leftOn: sp.leftOn || '',
      leftReason: sp.leftReason || '',
    };
  }

  if (user.role === 'teacher') {
    const tp = user.teacherProfile || {};
    base.teacherProfile = {
      qualification: tp.qualification || '',
      experience: tp.experience || '',
      joinDate: tp.joinDate || '',
      subjectIds: (tp.subjectIds || []).map(String),
      availability: (tp.availability || []).map((a) => ({
        day: a.day,
        startMin: a.startMin,
        endMin: a.endMin,
      })),
    };
  }

  if (user.role === 'parent') {
    base.children = children.map((c) => ({
      id: String(c._id),
      name: c.name,
      username: c.username,
      admissionNo: c.studentProfile?.admissionNo || '',
      status: c.status,
    }));
  }

  return base;
}

function snapshotEditableFields(user) {
  const snap = {
    name: user.name,
    email: user.email || '',
    phone: user.phone || '',
    status: user.status,
  };
  if (user.role === 'student') {
    const sp = user.studentProfile || {};
    snap.dob = sp.dob || '';
    snap.gender = sp.gender || '';
    snap.address = sp.address || '';
    snap.parentIds = (sp.parentIds || []).map(String).sort();
    snap.guardianConsentById = sp.guardianConsent?.byId
      ? String(sp.guardianConsent.byId)
      : null;
    snap.documents = (sp.documents || []).map((d) => ({
      label: d.label,
      publicId: d.file?.publicId || '',
      type: d.file?.type || '',
      name: d.file?.name || '',
      size: d.file?.size ?? 0,
    }));
  }
  if (user.role === 'teacher') {
    const tp = user.teacherProfile || {};
    snap.qualification = tp.qualification || '';
    snap.experience = tp.experience || '';
    snap.joinDate = tp.joinDate || '';
    snap.subjectIds = (tp.subjectIds || []).map(String).sort();
    snap.availability = (tp.availability || []).map((a) => ({
      day: a.day,
      startMin: a.startMin,
      endMin: a.endMin,
    }));
  }
  return snap;
}

async function verifyParentIds(parentIds = [], { session } = {}) {
  const uniqueIds = [...new Set(parentIds.map(String))];
  if (!uniqueIds.length) return [];

  const query = User.find({ _id: { $in: uniqueIds }, role: 'parent' })
    .select('_id')
    .lean();
  if (session) query.session(session);
  const found = await query;

  if (found.length !== uniqueIds.length) {
    throw new AppError('Only existing parent accounts can be linked to a student.', {
      statusCode: 400,
      code: 'INVALID_PARENT_LINK',
      fields: { parentIds: 'One or more selected accounts are not valid parent accounts' },
    });
  }

  return uniqueIds.map((id) => new mongoose.Types.ObjectId(id));
}

export async function listUsers(query = {}, requester) {
  const { page, limit, skip } = parsePagination(query);

  if (requester?.role === 'teacher') {
    const accessibleIds = await getTeacherAccessibleStudentIds(requester._id, {
      batchId: query.batchId,
    });
    if (!accessibleIds.length) {
      return { users: [], meta: buildPaginationMeta({ page, limit, total: 0 }) };
    }

    const filter = {
      _id: { $in: accessibleIds },
      role: 'student',
    };
    if (query.status) filter.status = query.status;
    if (query.search) {
      const rx = new RegExp(escapeRegex(query.search), 'i');
      filter.$or = [
        { name: rx },
        { username: rx },
        { 'studentProfile.admissionNo': rx },
      ];
    }

    const [users, total] = await Promise.all([
      User.find(filter)
        .select('role username name status studentProfile.admissionNo')
        .sort({ name: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    return {
      users: users.map(serializeTeacherStudentListItem),
      meta: buildPaginationMeta({ page, limit, total }),
    };
  }

  const filter = {};
  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;
  if (query.batchId) {
    const batchEnrollments = await Enrollment.find({
      batchId: new mongoose.Types.ObjectId(query.batchId),
      status: 'active',
    })
      .select('studentId')
      .lean();
    const ids = batchEnrollments.map((e) => e.studentId);
    filter._id = { $in: ids };
  }
  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [
      { name: rx },
      { username: rx },
      { email: rx },
      { phone: rx },
      { 'studentProfile.admissionNo': rx },
    ];
  }

  const sortMap = {
    newest: { createdAt: -1 },
    oldest: { createdAt: 1 },
    name: { name: 1 },
    username: { username: 1 },
  };
  const sort = sortMap[query.sort] || sortMap.newest;

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('role username name email phone status mustChangePassword avatar studentProfile.admissionNo createdAt updatedAt')
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    users: users.map(serializeAdminUserListItem),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getUserById(userId, requester = { role: 'admin' }) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new AppError('User not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  // Teacher: limited view of actively enrolled students in their own batches only.
  if (requester.role === 'teacher') {
    if (user.role !== 'student') {
      throw new AppError('You do not have permission to view this account.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const accessibleIds = await getTeacherAccessibleStudentIds(requester._id);
    const allowed = accessibleIds.some((id) => String(id) === String(user._id));
    if (!allowed) {
      throw new AppError('You do not teach this student.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const remarks = await hydrateRemarks(user.studentProfile?.remarks || []);
    return {
      id: String(user._id),
      role: user.role,
      username: user.username,
      name: user.name,
      status: user.status,
      studentProfile: {
        admissionNo: user.studentProfile?.admissionNo || '',
        remarks,
      },
    };
  }

  // Parent: limited view of linked children ONLY, with visibleToParent remarks ONLY.
  if (requester.role === 'parent') {
    if (user.role !== 'student') {
      throw new AppError('You do not have permission to view this account.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const isParentOfChild = (user.studentProfile?.parentIds || []).some(
      (pid) => String(pid) === String(requester._id)
    );
    if (!isParentOfChild) {
      throw new AppError('You are not linked to this student.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const visibleRemarks = (user.studentProfile?.remarks || []).filter(
      (r) => r.visibleToParent === true
    );
    const remarks = await hydrateRemarks(visibleRemarks);
    return {
      id: String(user._id),
      role: user.role,
      username: user.username,
      name: user.name,
      status: user.status,
      studentProfile: {
        admissionNo: user.studentProfile?.admissionNo || '',
        remarks,
      },
    };
  }

  if (requester.role !== 'admin') {
    throw new AppError('You do not have permission to view this account.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  let parents = [];
  let children = [];
  let remarks = [];

  if (user.role === 'student') {
    const parentIds = user.studentProfile?.parentIds || [];
    const [loadedParents, loadedRemarks] = await Promise.all([
      parentIds.length
        ? User.find({ _id: { $in: parentIds }, role: 'parent' })
            .select('name username email phone status')
            .lean()
        : [],
      hydrateRemarks(user.studentProfile?.remarks || []),
    ]);
    parents = loadedParents;
    remarks = loadedRemarks;
  } else if (user.role === 'parent') {
    children = await User.find({
      role: 'student',
      'studentProfile.parentIds': user._id,
    })
      .select('name username status studentProfile.admissionNo')
      .lean();
  }

  return serializeAdminUserDetail(user, { parents, children, remarks });
}

export async function createUser({ actorId, data }) {
  const isStudent = data.role === 'student';

  if (isStudent && data.dob && !data.confirmDuplicate) {
    const nameRx = new RegExp(`^${escapeRegex(data.name)}$`, 'i');
    const matches = await User.find({
      role: 'student',
      name: nameRx,
      'studentProfile.dob': data.dob,
    })
      .select('name username status studentProfile.admissionNo studentProfile.dob')
      .limit(10)
      .lean();

    if (matches.length > 0) {
      throw new AppError(
        'A student with the same name and date of birth already exists. Confirm to create anyway.',
        {
          statusCode: 409,
          code: 'DUPLICATE_STUDENT_WARNING',
          fields: {
            matches: matches.map((m) => ({
              id: String(m._id),
              name: m.name,
              username: m.username,
              admissionNo: m.studentProfile?.admissionNo || '',
              dob: m.studentProfile?.dob || '',
              status: m.status,
            })),
          },
        }
      );
    }
  }

  if (isStudent && data.newParent && !data.confirmNewParent) {
    const orConditions = [];
    if (data.newParent.email) {
      orConditions.push({ email: data.newParent.email.toLowerCase() });
    }
    if (data.newParent.phone) {
      orConditions.push({ phone: data.newParent.phone.trim() });
    }

    if (orConditions.length > 0) {
      const parentMatches = await User.find({
        role: 'parent',
        $or: orConditions,
      })
        .select('name username email phone status')
        .limit(10)
        .lean();

      if (parentMatches.length > 0) {
        throw new AppError(
          'An existing parent matches this phone or email. Link the existing parent instead, or confirm creating a new account.',
          {
            statusCode: 409,
            code: 'EXISTING_PARENT_MATCH',
            fields: {
              matches: parentMatches.map((p) => ({
                id: String(p._id),
                name: p.name,
                username: p.username,
                email: p.email || '',
                phone: p.phone || '',
                status: p.status,
              })),
            },
          }
        );
      }
    }
  }

  let admissionNo = '';
  if (isStudent) {
    admissionNo = await generateStudentAdmissionNo();
  }

  const finalUsername = isStudent
    ? (data.username || admissionNo).toLowerCase()
    : data.username.toLowerCase();

  const tempPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(tempPassword, BCRYPT_ROUNDS);

  let createdUser = null;
  let createdParent = null;
  let parentTempPassword = null;

  if (data.role === 'teacher' && data.teacherProfile?.subjectIds?.length) {
    const uniqueSubIds = [...new Set(data.teacherProfile.subjectIds.map(String))];
    const activeSubs = await Subject.countDocuments({
      _id: { $in: uniqueSubIds },
      status: 'active',
    });
    if (activeSubs !== uniqueSubIds.length) {
      throw new AppError('One or more selected subjects do not exist or are archived.', {
        statusCode: 400,
        code: 'INVALID_SUBJECT',
      });
    }
  }

  if (data.role === 'teacher' && data.teacherProfile?.availability) {
    validateNoOverlappingAvailability(data.teacherProfile.availability);
  }

  if (isStudent && data.newParent) {
    parentTempPassword = generateTempPassword();
    const parentPasswordHash = await bcrypt.hash(parentTempPassword, BCRYPT_ROUNDS);

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const linkedIds = await verifyParentIds(data.parentIds || [], { session });

        const [parentDoc] = await User.create(
          [
            {
              role: 'parent',
              username: data.newParent.username.toLowerCase(),
              name: data.newParent.name,
              email: data.newParent.email ? data.newParent.email.toLowerCase() : undefined,
              phone: data.newParent.phone || undefined,
              status: 'active',
              passwordHash: parentPasswordHash,
              mustChangePassword: true,
              tokenVersion: 0,
              notificationPrefs: { email: true, inApp: true },
            },
          ],
          { session }
        );

        const allParentIds = [...linkedIds, parentDoc._id];

        const [studentDoc] = await User.create(
          [
            {
              role: 'student',
              username: finalUsername,
              name: data.name,
              email: data.email ? data.email.toLowerCase() : undefined,
              phone: data.phone || undefined,
              status: 'active',
              passwordHash,
              mustChangePassword: true,
              tokenVersion: 0,
              notificationPrefs: { email: true, inApp: true },
              studentProfile: {
                admissionNo,
                dob: data.dob || undefined,
                gender: data.gender || undefined,
                address: data.address || undefined,
                parentIds: allParentIds,
              },
            },
          ],
          { session }
        );

        await recordActivity({
          actorId,
          action: 'user.create',
          entity: 'users',
          entityId: parentDoc._id,
          after: {
            role: parentDoc.role,
            username: parentDoc.username,
            name: parentDoc.name,
            email: parentDoc.email || '',
            phone: parentDoc.phone || '',
          },
          session,
        });

        await recordActivity({
          actorId,
          action: 'user.create',
          entity: 'users',
          entityId: studentDoc._id,
          after: {
            role: studentDoc.role,
            username: studentDoc.username,
            name: studentDoc.name,
            admissionNo,
            parentIds: allParentIds.map(String),
          },
          session,
        });

        createdParent = parentDoc.toObject();
        createdUser = studentDoc.toObject();
      });
    } finally {
      await session.endSession();
    }
  } else {
    const doc = {
      role: data.role,
      username: finalUsername,
      name: data.name,
      email: data.email ? data.email.toLowerCase() : undefined,
      phone: data.phone || undefined,
      status: 'active',
      passwordHash,
      mustChangePassword: true,
      tokenVersion: 0,
      notificationPrefs: { email: true, inApp: true },
    };

    if (isStudent) {
      const linkedIds = await verifyParentIds(data.parentIds || []);
      doc.studentProfile = {
        admissionNo,
        dob: data.dob || undefined,
        gender: data.gender || undefined,
        address: data.address || undefined,
        parentIds: linkedIds,
      };
    }

    if (data.role === 'teacher') {
      doc.teacherProfile = {
        qualification: data.teacherProfile?.qualification || undefined,
        experience: data.teacherProfile?.experience || undefined,
        joinDate: data.teacherProfile?.joinDate || undefined,
        subjectIds: [...new Set(data.teacherProfile?.subjectIds || [])].map(
          (id) => new mongoose.Types.ObjectId(id)
        ),
        availability: data.teacherProfile?.availability || [],
      };
    }

    const created = await User.create(doc);
    createdUser = created.toObject();

    await recordActivity({
      actorId,
      action: 'user.create',
      entity: 'users',
      entityId: createdUser._id,
      after: {
        role: createdUser.role,
        username: createdUser.username,
        name: createdUser.name,
        ...(isStudent ? { admissionNo } : {}),
      },
    });
  }

  sendWelcomeEmailAsync({
    to: createdUser.email,
    name: createdUser.name,
    username: createdUser.username,
    role: createdUser.role,
    temporaryPassword: tempPassword,
  });

  if (createdParent && parentTempPassword) {
    sendWelcomeEmailAsync({
      to: createdParent.email,
      name: createdParent.name,
      username: createdParent.username,
      role: createdParent.role,
      temporaryPassword: parentTempPassword,
    });
  }

  const userDetail = await getUserById(createdUser._id, { role: 'admin' });

  return {
    user: userDetail,
    temporaryPassword: tempPassword,
    ...(createdParent
      ? {
          createdParent: {
            id: String(createdParent._id),
            username: createdParent.username,
            name: createdParent.name,
            temporaryPassword: parentTempPassword,
          },
        }
      : {}),
  };
}

export async function updateUser({ actorId, userId, data }) {
  const existing = await User.findById(userId).lean();
  if (!existing) {
    throw new AppError('User not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const beforeSnap = snapshotEditableFields(existing);
  const updates = {};
  const unsets = {};
  let docToDeleteAfterSave = null;
  let action = 'user.update';

  if (data.name !== undefined) updates.name = data.name;
  if (data.email !== undefined) {
    updates.email = data.email ? data.email.toLowerCase() : '';
  }
  if (data.phone !== undefined) updates.phone = data.phone;

  if (data.status !== undefined && data.status !== existing.status) {
    if (data.status === 'inactive') {
      if (String(actorId) === String(existing._id)) {
        throw new AppError('You cannot deactivate your own account.', {
          statusCode: 400,
          code: 'SELF_DEACTIVATE_FORBIDDEN',
        });
      }

      if (existing.role === 'admin') {
        const activeAdmins = await User.countDocuments({
          role: 'admin',
          status: 'active',
        });
        if (activeAdmins <= 1) {
          throw new AppError('Cannot deactivate the last active admin account.', {
            statusCode: 400,
            code: 'LAST_ADMIN_FORBIDDEN',
          });
        }
      }

      if (existing.role === 'student') {
        const activeEnrollment = await Enrollment.countDocuments({
          studentId: existing._id,
          status: 'active',
        });
        if (activeEnrollment > 0) {
          throw new AppError(
            'Cannot deactivate a student with an active enrollment. Withdraw the student from their batch first.',
            { statusCode: 409, code: 'STUDENT_ENROLLED' }
          );
        }
      }

      if (existing.role === 'teacher') {
        const assignedBatches = await Batch.countDocuments({
          status: 'active',
          'teaching.teacherId': existing._id,
        });
        if (assignedBatches > 0) {
          throw new AppError(
            'Cannot deactivate a teacher still assigned to active batches. Reassign their subjects first.',
            { statusCode: 409, code: 'TEACHER_ASSIGNED' }
          );
        }
        const hostingLive = await Lecture.exists({
          status: 'live',
          $or: [
            { teacherId: existing._id, substituteTeacherId: null },
            { substituteTeacherId: existing._id },
          ],
        });
        if (hostingLive) {
          throw new AppError(
            'Cannot deactivate a teacher while they are hosting a live class. End the class first.',
            { statusCode: 409, code: 'TEACHER_HOSTING_LIVE_CLASS' }
          );
        }
        // Addition #10: block deactivating a teacher with future substitute duties.
        const futureSubs = await Lecture.countDocuments({
          substituteTeacherId: existing._id,
          status: { $ne: 'cancelled' },
          startAt: { $gt: getNow() },
        });
        if (futureSubs > 0) {
          throw new AppError(
            'Cannot deactivate a teacher with future substitute duties. Reassign or remove those duties first.',
            { statusCode: 409, code: 'TEACHER_HAS_SUBSTITUTE_DUTIES' }
          );
        }
        // Cancel their pending leaves and future approved leaves.
        const todayIST = getTodayIST();
        await TeacherLeave.updateMany(
          {
            teacherId: existing._id,
            $or: [
              { status: 'pending' },
              { status: 'approved', fromDate: { $gt: todayIST } },
            ],
          },
          { $set: { status: 'cancelled', decidedBy: actorId, decidedAt: getNow() } }
        );
      }

      updates.status = 'inactive';
      updates.tokenVersion = (existing.tokenVersion ?? 0) + 1;
      action = 'user.deactivate';
    } else {
      updates.status = 'active';
      action = 'user.activate';
    }
  }

  if (existing.role === 'student') {
    const sp = existing.studentProfile || {};
    let nextParentIds = (sp.parentIds || []).map(String);

    if (data.dob !== undefined) updates['studentProfile.dob'] = data.dob;
    if (data.gender !== undefined) updates['studentProfile.gender'] = data.gender;
    if (data.address !== undefined) updates['studentProfile.address'] = data.address;

    if (data.parentIds !== undefined) {
      const verified = await verifyParentIds(data.parentIds);
      nextParentIds = verified.map(String);
      updates['studentProfile.parentIds'] = verified;

      const consentById = sp.guardianConsent?.byId
        ? String(sp.guardianConsent.byId)
        : null;
      if (consentById && !nextParentIds.includes(consentById)) {
        if (!data.clearConsentOnParentRemoval) {
          throw new AppError(
            'This parent gave guardian consent. Confirm removal to clear the consent record.',
            {
              statusCode: 409,
              code: 'CONSENT_PARENT_REMOVAL_CONFIRM',
            }
          );
        }
        unsets['studentProfile.guardianConsent'] = 1;
      }
    }

    if (data.guardianConsent !== undefined) {
      if (data.guardianConsent === null) {
        unsets['studentProfile.guardianConsent'] = 1;
      } else {
        const consentId = String(data.guardianConsent.byId);
        if (!nextParentIds.includes(consentId)) {
          throw new AppError(
            'Guardian consent can only be recorded against a linked parent.',
            {
              statusCode: 400,
              code: 'CONSENT_PARENT_NOT_LINKED',
              fields: { guardianConsent: 'Select a parent linked to this student' },
            }
          );
        }
        updates['studentProfile.guardianConsent'] = {
          byId: new mongoose.Types.ObjectId(consentId),
          at: new Date(),
        };
      }
    }

    if (data.addDocument) {
      const verifiedDoc = await verifyUploadedStudentDocument({
        publicId: data.addDocument.publicId,
        studentId: existing._id,
        originalName: data.addDocument.name || data.addDocument.label,
      });

      const currentDocs = Array.isArray(sp.documents) ? sp.documents : [];
      updates['studentProfile.documents'] = [
        ...currentDocs,
        {
          label: data.addDocument.label,
          file: {
            url: verifiedDoc.url,
            publicId: verifiedDoc.publicId,
            type: verifiedDoc.type,
            name: verifiedDoc.name,
            size: verifiedDoc.size,
          },
        },
      ];
    } else if (data.removeDocumentPublicId) {
      const currentDocs = Array.isArray(sp.documents) ? sp.documents : [];
      const target = currentDocs.find(
        (d) => d.file?.publicId === data.removeDocumentPublicId
      );
      if (!target) {
        throw new AppError('Document not found on this student.', {
          statusCode: 404,
          code: 'NOT_FOUND',
        });
      }
      updates['studentProfile.documents'] = currentDocs.filter(
        (d) => d.file?.publicId !== data.removeDocumentPublicId
      );
      docToDeleteAfterSave = {
        publicId: target.file.publicId,
        resourceType: target.file.url?.startsWith('authenticated://raw/')
          ? 'raw'
          : target.file.type === 'application/pdf'
            ? 'raw'
            : 'image',
      };
    }
  }

  if (existing.role === 'teacher' && data.teacherProfile) {
    if (data.teacherProfile.qualification !== undefined) {
      updates['teacherProfile.qualification'] = data.teacherProfile.qualification;
    }
    if (data.teacherProfile.experience !== undefined) {
      updates['teacherProfile.experience'] = data.teacherProfile.experience;
    }
    if (data.teacherProfile.joinDate !== undefined) {
      updates['teacherProfile.joinDate'] = data.teacherProfile.joinDate;
    }
    if (data.teacherProfile.subjectIds !== undefined) {
      const uniqueIds = [...new Set(data.teacherProfile.subjectIds.map(String))];
      const existingSubIds = (existing.teacherProfile?.subjectIds || []).map(String);

      // Block removing a subject while actively assigned to teach it in any active batch.
      const removedIds = existingSubIds.filter((id) => !uniqueIds.includes(id));
      if (removedIds.length > 0) {
        const usedInBatch = await Batch.countDocuments({
          status: 'active',
          teaching: {
            $elemMatch: {
              teacherId: existing._id,
              subjectId: { $in: removedIds.map((id) => new mongoose.Types.ObjectId(id)) },
            },
          },
        });
        if (usedInBatch > 0) {
          throw new AppError(
            'Cannot remove a subject that this teacher is currently assigned to teach in an active batch.',
            { statusCode: 409, code: 'TEACHER_SUBJECT_IN_USE' }
          );
        }
        // Addition #10: block removing subject qualification with future substitute duties in it.
        const usedInSub = await Lecture.countDocuments({
          substituteTeacherId: existing._id,
          subjectId: { $in: removedIds.map((id) => new mongoose.Types.ObjectId(id)) },
          status: { $ne: 'cancelled' },
          startAt: { $gt: getNow() },
        });
        if (usedInSub > 0) {
          throw new AppError(
            'Cannot remove a subject qualification while this teacher has future substitute duties for it.',
            { statusCode: 409, code: 'SUBJECT_IN_SUBSTITUTE_DUTIES' }
          );
        }
      }

      // Newly added subjects must exist and be active (not archived).
      const addedIds = uniqueIds.filter((id) => !existingSubIds.includes(id));
      if (addedIds.length > 0) {
        const activeCount = await Subject.countDocuments({
          _id: { $in: addedIds.map((id) => new mongoose.Types.ObjectId(id)) },
          status: 'active',
        });
        if (activeCount !== addedIds.length) {
          throw new AppError(
            'One or more newly selected subjects do not exist or are archived.',
            { statusCode: 400, code: 'SUBJECT_ARCHIVED' }
          );
        }
      }

      updates['teacherProfile.subjectIds'] = uniqueIds.map(
        (id) => new mongoose.Types.ObjectId(id)
      );
    }

    if (data.teacherProfile.availability !== undefined) {
      validateNoOverlappingAvailability(data.teacherProfile.availability);
      updates['teacherProfile.availability'] = data.teacherProfile.availability;
    }
  }

  const updateOp = {};
  if (Object.keys(updates).length > 0) updateOp.$set = updates;
  if (Object.keys(unsets).length > 0) updateOp.$unset = unsets;

  let updated = existing;
  if (Object.keys(updateOp).length > 0) {
    updated = await User.findByIdAndUpdate(userId, updateOp, {
      returnDocument: 'after',
      runValidators: true,
    }).lean();

    if (docToDeleteAfterSave) {
      await deleteCloudinaryAsset(docToDeleteAfterSave.publicId, {
        resourceType: docToDeleteAfterSave.resourceType,
        type: 'authenticated',
      });
    }

    const afterSnap = snapshotEditableFields(updated);
    await recordActivity({
      actorId,
      action,
      entity: 'users',
      entityId: existing._id,
      before: beforeSnap,
      after: afterSnap,
      requireDiff: true,
    });

    // PTM lifecycle hooks (FE3): deactivation & parent unlinking (Meetings #5)
    if (action === 'user.deactivate') {
      await cancelFuturePtmsForDeactivatedUser({
        userId: existing._id,
        role: existing.role,
        actorId,
      });
    } else if (existing.role === 'student' && data.parentIds !== undefined) {
      const oldParentIds = (existing.studentProfile?.parentIds || []).map(String);
      const nextSet = new Set((updated.studentProfile?.parentIds || []).map(String));
      const removedParentIds = oldParentIds.filter((pid) => !nextSet.has(pid));
      for (const removedPid of removedParentIds) {
        await cancelBookedPtmsForParentUnlinked({
          studentId: existing._id,
          parentId: removedPid,
          actorId,
        });
      }
    }
  }

  return getUserById(userId, { role: 'admin' });
}

export async function addStudentRemark({ actor, studentId, data }) {
  const student = await User.findOne({ _id: studentId, role: 'student' })
    .select('_id name status')
    .lean();
  if (!student) {
    throw new AppError('Student not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  if (actor.role === 'teacher') {
    const accessibleIds = await getTeacherAccessibleStudentIds(actor._id);
    const allowed = accessibleIds.some((id) => String(id) === String(student._id));
    if (!allowed) {
      throw new AppError('You can only add remarks for students in your active batches.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  }

  const remark = {
    teacherId: actor._id,
    text: data.text,
    visibleToParent: Boolean(data.visibleToParent),
    at: new Date(),
  };

  await User.updateOne(
    { _id: student._id },
    { $push: { 'studentProfile.remarks': remark } }
  );

  await recordActivity({
    actorId: actor._id,
    action: 'user.remark_add',
    entity: 'users',
    entityId: student._id,
    after: {
      visibleToParent: remark.visibleToParent,
      remarkAdded: true,
    },
  });

  return {
    teacherId: String(actor._id),
    teacherName: actor.name || '',
    teacherRole: actor.role,
    text: remark.text,
    visibleToParent: remark.visibleToParent,
    at: remark.at,
  };
}

export async function adminResetUserPassword({ actorId, userId }) {
  if (String(actorId) === String(userId)) {
    throw new AppError(
      'You cannot use admin reset-password on your own account. Use Change Password instead.',
      {
        statusCode: 400,
        code: 'SELF_RESET_FORBIDDEN',
      }
    );
  }

  const user = await User.findById(userId).lean();
  if (!user) {
    throw new AppError('User not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const temporaryPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash,
        mustChangePassword: true,
      },
      $inc: { tokenVersion: 1 },
      $unset: { resetTokenHash: 1, resetExpiry: 1 },
    }
  );

  await recordActivity({
    actorId,
    action: 'user.reset_password',
    entity: 'users',
    entityId: user._id,
    after: { mustChangePassword: true, sessionsRevoked: true },
  });

  sendTempResetEmailAsync({
    to: user.email,
    name: user.name,
    username: user.username,
    temporaryPassword,
  });

  return {
    userId: String(user._id),
    username: user.username,
    temporaryPassword,
    emailed: Boolean(user.email),
  };
}
