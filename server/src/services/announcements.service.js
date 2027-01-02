import mongoose from 'mongoose';
import { Announcement } from '../models/Announcement.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow, istMinutesToUTC } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';

function serializeAnnouncement(a, { authorMap, batchMap } = {}) {
  const author = authorMap?.get(String(a.authorId));
  return {
    id: String(a._id),
    authorId: String(a.authorId),
    authorName: author?.name || 'Staff',
    authorRole: author?.role || '',
    title: a.title,
    body: a.body,
    batchIds: (a.batchIds || []).map(String),
    batches: (a.batchIds || []).map((id) => ({
      id: String(id),
      name: batchMap?.get(String(id))?.name || 'Batch',
    })),
    roles: a.roles || [],
    pinned: Boolean(a.pinned),
    pinnedAt: a.pinnedAt || null,
    hidden: Boolean(a.hidden),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

async function getTeacherActiveBatchIds(teacherId) {
  const batches = await Batch.find({ status: 'active', 'teaching.teacherId': teacherId })
    .select('_id')
    .lean();
  return batches.map((b) => String(b._id));
}

async function hydrateAnnouncementMaps(items) {
  const authorIds = [...new Set(items.map((a) => String(a.authorId)))];
  const batchIds = [...new Set(items.flatMap((a) => (a.batchIds || []).map(String)))];
  const [authors, batches] = await Promise.all([
    authorIds.length ? User.find({ _id: { $in: authorIds } }).select('name role').lean() : [],
    batchIds.length ? Batch.find({ _id: { $in: batchIds } }).select('name').lean() : [],
  ]);
  return {
    authorMap: new Map(authors.map((u) => [String(u._id), u])),
    batchMap: new Map(batches.map((b) => [String(b._id), b])),
  };
}

/**
 * Resolves unique recipients for an announcement.
 * - Addition #4: When BOTH `roles` and `batchIds` are set, ONLY users matching BOTH
 *   (that role within those batches) receive it.
 * - Parent deduplication: unique userId Set ensures a parent with siblings gets 1 notice & 1 email!
 */
async function resolveAnnouncementRecipients({ batchIds = [], roles = [], authorId }) {
  const hasBatches = batchIds.length > 0;
  const hasRoles = roles.length > 0;
  const roleSet = new Set(roles);
  const recipientIds = new Set();

  if (!hasBatches && !hasRoles) {
    // Everyone active EXCEPT accountant (Addition #5: never notify/email accountants on broadcast announcements)
    const users = await User.find({
      status: 'active',
      role: { $in: ['admin', 'teacher', 'student', 'parent'] },
    })
      .select('_id')
      .lean();
    for (const u of users) recipientIds.add(String(u._id));
  } else if (!hasBatches && hasRoles) {
    const users = await User.find({ status: 'active', role: { $in: roles } }).select('_id').lean();
    for (const u of users) recipientIds.add(String(u._id));
  } else {
    // Scoped by batchIds (optionally intersected with `roles`)
    const bIds = batchIds.map((id) => new mongoose.Types.ObjectId(id));
    const wantStudents = !hasRoles || roleSet.has('student');
    const wantParents = !hasRoles || roleSet.has('parent');
    const wantTeachers = !hasRoles || roleSet.has('teacher');
    // Note: admins are not members of batches; if both `admin` role and `batchIds` are selected,
    // admins only get it if explicitly included alongside batchIds? Per Addition #4, only roles within those batches!

    if (wantStudents || wantParents) {
      const enrs = await Enrollment.find({ batchId: { $in: bIds }, status: 'active' })
        .select('studentId')
        .lean();
      const sIds = [...new Set(enrs.map((e) => String(e.studentId)))];
      if (sIds.length) {
        const students = await User.find({
          _id: { $in: sIds },
          role: 'student',
          status: 'active',
        })
          .select('_id studentProfile.parentIds')
          .lean();
        if (wantStudents) {
          for (const s of students) recipientIds.add(String(s._id));
        }
        if (wantParents) {
          const pIds = [
            ...new Set(students.flatMap((s) => (s.studentProfile?.parentIds || []).map(String))),
          ];
          if (pIds.length) {
            const parents = await User.find({
              _id: { $in: pIds },
              role: 'parent',
              status: 'active',
            })
              .select('_id')
              .lean();
            for (const p of parents) recipientIds.add(String(p._id));
          }
        }
      }
    }

    if (wantTeachers) {
      const batches = await Batch.find({ _id: { $in: bIds } }).select('teaching').lean();
      const tIds = [
        ...new Set(
          batches.flatMap((b) => (b.teaching || []).map((t) => String(t.teacherId)))
        ),
      ];
      if (tIds.length) {
        const teachers = await User.find({
          _id: { $in: tIds },
          role: 'teacher',
          status: 'active',
        })
          .select('_id')
          .lean();
        for (const t of teachers) recipientIds.add(String(t._id));
      }
    }
  }

  recipientIds.delete(String(authorId));
  return [...recipientIds];
}

function canViewerSeeAnnouncement(ann, { actor, activeBatchJoinDates, teacherBatchIds }) {
  if (!ann || ann.hidden) return false;
  if (actor.role === 'admin') return true;

  const hasBatches = (ann.batchIds || []).length > 0;
  const hasRoles = (ann.roles || []).length > 0;
  const roleMatches = !hasRoles || ann.roles.includes(actor.role);
  const createdMs = new Date(ann.createdAt).getTime();

  if (actor.role === 'teacher') {
    if (String(ann.authorId) === String(actor._id)) return true;
    if (!roleMatches) return false;
    if (!hasBatches) return true;
    return ann.batchIds.some((bid) => teacherBatchIds.has(String(bid)));
  }

  // Student or Parent
  if (!roleMatches) return false;
  if (!hasBatches) return true;

  // Batch-scoped announcement: visible ONLY if member's batch matches AND createdAt >= joining date!
  for (const bid of ann.batchIds) {
    const joinMs = activeBatchJoinDates.get(String(bid));
    if (joinMs !== undefined && createdMs >= joinMs) {
      return true;
    }
  }
  return false;
}

async function buildViewerContext(actor) {
  const activeBatchJoinDates = new Map();
  const teacherBatchIds = new Set();

  if (actor.role === 'teacher') {
    const ids = await getTeacherActiveBatchIds(actor._id);
    for (const id of ids) teacherBatchIds.add(id);
  } else if (actor.role === 'student') {
    const enrs = await Enrollment.find({ studentId: actor._id, status: 'active' })
      .select('batchId from')
      .lean();
    for (const e of enrs) {
      const joinMs = istMinutesToUTC(e.from, 0).getTime();
      const prev = activeBatchJoinDates.get(String(e.batchId));
      if (prev === undefined || joinMs < prev) activeBatchJoinDates.set(String(e.batchId), joinMs);
    }
  } else if (actor.role === 'parent') {
    const kids = await User.find({
      role: 'student',
      status: 'active',
      'studentProfile.parentIds': actor._id,
    })
      .select('_id')
      .lean();
    if (kids.length) {
      const enrs = await Enrollment.find({
        studentId: { $in: kids.map((k) => k._id) },
        status: 'active',
      })
        .select('batchId from')
        .lean();
      for (const e of enrs) {
        const joinMs = istMinutesToUTC(e.from, 0).getTime();
        const prev = activeBatchJoinDates.get(String(e.batchId));
        if (prev === undefined || joinMs < prev) activeBatchJoinDates.set(String(e.batchId), joinMs);
      }
    }
  }

  return { actor, activeBatchJoinDates, teacherBatchIds };
}

export async function listAnnouncements({ actor, query = {} }) {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 50 });
  const ctx = await buildViewerContext(actor);

  const dbFilter = { hidden: { $ne: true } };
  if (query.batchId && mongoose.isValidObjectId(query.batchId)) {
    dbFilter.batchIds = new mongoose.Types.ObjectId(query.batchId);
  }
  if (query.search) {
    const rx = new RegExp(String(query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    dbFilter.$or = [{ title: rx }, { body: rx }];
  }

  const all = await Announcement.find(dbFilter)
    .sort({ pinned: -1, pinnedAt: -1, createdAt: -1 })
    .lean();

  const visible = all.filter((a) => canViewerSeeAnnouncement(a, ctx));
  const total = visible.length;
  const slice = visible.slice(skip, skip + limit);
  const maps = await hydrateAnnouncementMaps(slice);

  return {
    items: slice.map((a) => ({
      ...serializeAnnouncement(a, maps),
      canEdit:
        actor.role === 'admin' ||
        (actor.role === 'teacher' &&
          String(a.authorId) === String(actor._id) &&
          (a.batchIds || []).length > 0 &&
          (a.batchIds || []).every((bid) => ctx.teacherBatchIds.has(String(bid)))),
    })),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getAnnouncementById({ actor, id }) {
  const ann = await Announcement.findById(id).lean();
  if (!ann) {
    return { removed: true, message: 'This announcement has been removed.', announcement: null };
  }
  if (ann.hidden) {
    return { removed: true, message: 'This announcement has been removed.', announcement: null };
  }
  const ctx = await buildViewerContext(actor);
  if (!canViewerSeeAnnouncement(ann, ctx)) {
    throw new AppError('You do not have access to this announcement.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  const maps = await hydrateAnnouncementMaps([ann]);
  return {
    removed: false,
    announcement: {
      ...serializeAnnouncement(ann, maps),
      canEdit:
        actor.role === 'admin' ||
        (actor.role === 'teacher' &&
          String(ann.authorId) === String(actor._id) &&
          (ann.batchIds || []).length > 0 &&
          (ann.batchIds || []).every((bid) => ctx.teacherBatchIds.has(String(bid)))),
    },
  };
}

export async function createAnnouncement({ actor, data }) {
  const rawBatchIds = [...new Set((data.batchIds || []).map(String))];
  const rawRoles = [...new Set((data.roles || []).map(String))];

  if (actor.role === 'teacher') {
    if (!rawBatchIds.length) {
      throw new AppError('Teachers can only post announcements to their assigned batches.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    const activeBatchIds = new Set(await getTeacherActiveBatchIds(actor._id));
    for (const bid of rawBatchIds) {
      if (!activeBatchIds.has(bid)) {
        throw new AppError('You can only post announcements to batches you currently teach.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
    }
    if (rawRoles.includes('admin')) {
      throw new AppError('Teachers cannot target admin accounts.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
  } else if (actor.role !== 'admin') {
    throw new AppError('Only admins and teachers can create announcements.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  if (rawBatchIds.length) {
    const count = await Batch.countDocuments({
      _id: { $in: rawBatchIds },
      status: 'active',
    });
    if (count !== rawBatchIds.length) {
      throw new AppError('One or more selected batches do not exist or are archived.', {
        statusCode: 400,
        code: 'INVALID_BATCH',
      });
    }
  }

  const now = getNow();
  const pinned = Boolean(data.pinned);
  const created = await Announcement.create({
    authorId: actor._id,
    title: data.title,
    body: data.body,
    batchIds: rawBatchIds.map((id) => new mongoose.Types.ObjectId(id)),
    roles: rawRoles,
    pinned,
    pinnedAt: pinned ? now : null,
  });

  await recordActivity({
    actorId: actor._id,
    action: 'announcement.create',
    entity: 'announcements',
    entityId: created._id,
    after: {
      title: created.title,
      batchIds: rawBatchIds,
      roles: rawRoles,
      pinned,
      sendEmail: Boolean(data.sendEmail),
    },
  });

  // Addition #3: sendEmail is OFF by default!
  const shouldEmail = Boolean(data.sendEmail);
  const recipientIds = await resolveAnnouncementRecipients({
    batchIds: rawBatchIds,
    roles: rawRoles,
    authorId: actor._id,
  });

  const delivery = {
    recipients: recipientIds.length,
    inAppSent: 0,
    emailRequested: shouldEmail,
    emailSent: 0,
    emailSkipped: 0,
    emailFailed: 0,
  };

  if (recipientIds.length) {
    const users = await User.find({ _id: { $in: recipientIds }, status: 'active' })
      .select('_id name email role notificationPrefs')
      .lean();
    for (const u of users) {
      try {
        const res = await notifyUserWithPrefs({
          user: u,
          type: 'announcement_new',
          title: `Announcement: ${created.title}`,
          body: created.body.slice(0, 200),
          link: `/announcements?id=${created._id}`,
          dedupeKey: `ann:${created._id}:u:${u._id}`,
          sendEmail: shouldEmail,
          emailCategory: 'announcements',
        });
        if (res?.created && !String(res.notification?.type || '').startsWith('email_only:')) {
          delivery.inAppSent += 1;
        }
        if (shouldEmail) {
          if (res?.emailed) delivery.emailSent += 1;
          else if (res?.emailSkipped) delivery.emailSkipped += 1;
          else delivery.emailFailed += 1;
        }
      } catch {
        if (shouldEmail) delivery.emailFailed += 1;
      }
    }
  }

  const maps = await hydrateAnnouncementMaps([created.toObject()]);
  return {
    announcement: { ...serializeAnnouncement(created.toObject(), maps), canEdit: true },
    delivery,
  };
}

async function assertCanManageAnnouncement({ actor, ann }) {
  if (!ann || ann.hidden) {
    throw new AppError('Announcement not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (actor.role === 'admin') return;
  if (actor.role !== 'teacher' || String(ann.authorId) !== String(actor._id)) {
    throw new AppError('You do not have permission to modify this announcement.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  // Addition #4: A teacher who no longer actively teaches a batch cannot edit its announcements!
  const activeBatchIds = new Set(await getTeacherActiveBatchIds(actor._id));
  const batchIds = (ann.batchIds || []).map(String);
  if (!batchIds.length || batchIds.some((bid) => !activeBatchIds.has(bid))) {
    throw new AppError(
      'You no longer actively teach all batches on this announcement and cannot modify it.',
      { statusCode: 403, code: 'FORBIDDEN' }
    );
  }
}

export async function updateAnnouncement({ actor, id, data }) {
  const ann = await Announcement.findById(id).lean();
  await assertCanManageAnnouncement({ actor, ann });

  const updates = {};
  if (data.title !== undefined) updates.title = data.title;
  if (data.body !== undefined) updates.body = data.body;
  if (data.pinned !== undefined) {
    updates.pinned = Boolean(data.pinned);
    updates.pinnedAt = data.pinned ? getNow() : null;
  }

  // NEVER sends repeat notifications on edit!
  const updated = await Announcement.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: 'after' }
  ).lean();

  await recordActivity({
    actorId: actor._id,
    action: 'announcement.update',
    entity: 'announcements',
    entityId: updated._id,
    before: { title: ann.title, pinned: ann.pinned },
    after: { title: updated.title, pinned: updated.pinned },
  });

  const maps = await hydrateAnnouncementMaps([updated]);
  return { ...serializeAnnouncement(updated, maps), canEdit: true };
}

export async function deleteAnnouncement({ actor, id }) {
  const ann = await Announcement.findById(id).lean();
  await assertCanManageAnnouncement({ actor, ann });

  await Announcement.updateOne(
    { _id: ann._id },
    { $set: { hidden: true, hiddenAt: getNow(), hiddenBy: actor._id } }
  );

  await recordActivity({
    actorId: actor._id,
    action: 'announcement.delete',
    entity: 'announcements',
    entityId: ann._id,
    before: { title: ann.title, hidden: false },
    after: { hidden: true },
  });

  return { id: String(ann._id), deleted: true };
}
