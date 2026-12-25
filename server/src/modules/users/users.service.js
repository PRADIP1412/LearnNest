import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import {
  buildPaginationMeta,
  parsePagination,
} from '../../utils/pagination.js';
import { escapeHtml, sendEmail } from '../../utils/email.js';
import {
  deleteCloudinaryAsset,
  getExpiringDocumentUrl,
  verifyUploadedStudentDocument,
} from '../../utils/cloudinary.js';
import { generateStudentAdmissionNo } from '../../services/counter.service.js';
import { recordActivity } from '../../services/activityLog.service.js';

const BCRYPT_ROUNDS = 12;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function generateTempPassword(length = 12) {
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

function sendWelcomeEmailAsync({ to, name, username, role, temporaryPassword }) {
  if (!to) return;
  const safeName = escapeHtml(name);
  const safeUser = escapeHtml(username);
  const safeRole = escapeHtml(role);
  const safeTemp = escapeHtml(temporaryPassword);

  const subject = `Your LearnNest ${role} account is ready`;
  const text = [
    `Hello ${name},`,
    '',
    `Your LearnNest ${role} account has been created.`,
    `Username: ${username}`,
    `Temporary password: ${temporaryPassword}`,
    '',
    'You will be required to change this password on first login.',
  ].join('\n');
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#1F2A30;max-width:520px;margin:0 auto;padding:20px;">
      <h2 style="margin:0 0 12px;color:#0F766E;">Welcome to LearnNest</h2>
      <p>Hello ${safeName},</p>
      <p>Your LearnNest <strong>${safeRole}</strong> account has been created.</p>
      <p><strong>Username:</strong> ${safeUser}<br/><strong>Temporary password:</strong> ${safeTemp}</p>
      <p style="font-size:13px;color:#5B6770;">Please sign in and change your temporary password immediately.</p>
    </div>
  `;

  setImmediate(() => {
    sendEmail({ to, subject, text, html }).catch(() => {});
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
    sendEmail({ to, subject, text, html }).catch(() => {});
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

function serializeAdminUserDetail(user, { parents = [], children = [] } = {}) {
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

export async function listUsers(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;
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

export async function getUserById(userId) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new AppError('User not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  let parents = [];
  let children = [];

  if (user.role === 'student' && user.studentProfile?.parentIds?.length) {
    parents = await User.find({
      _id: { $in: user.studentProfile.parentIds },
      role: 'parent',
    })
      .select('name username email phone status')
      .lean();
  } else if (user.role === 'parent') {
    children = await User.find({
      role: 'student',
      'studentProfile.parentIds': user._id,
    })
      .select('name username status studentProfile.admissionNo')
      .lean();
  }

  return serializeAdminUserDetail(user, { parents, children });
}

export async function createUser({ actorId, data }) {
  const isStudent = data.role === 'student';

  // Duplicate student warning (name + DOB) before creating.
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

  // Existing parent match suggestion (by phone or email) when creating newParent inline.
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

  // Generate atomic student admission ID OUTSIDE transaction so rollbacks never reuse IDs.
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

  // Send welcome emails asynchronously without blocking or logging temp passwords.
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

  const userDetail = await getUserById(createdUser._id);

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
  }

  return getUserById(userId);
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

  // Never log the temporary password in activity logs.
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
