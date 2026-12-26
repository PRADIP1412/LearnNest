import mongoose from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Material } from '../models/Material.js';
import { Subject } from '../models/Subject.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getTodayIST } from '../utils/clock.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordActivity } from './activityLog.service.js';
import { notifyUserWithPrefs } from './notification.service.js';
import {
  deleteStudyFilesAfterSave,
  getExpiringStudyDownloadUrl,
  verifyStudyFileList,
} from './studyFiles.service.js';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

async function canViewMaterial(material, user) {
  if (!material || material.hidden) return false;
  if (user.role === 'parent') return false;
  if (user.role === 'admin') return true;

  const batchIds = (material.batchIds || []).map(String);
  if (user.role === 'teacher') {
    if (String(material.uploadedBy) === String(user._id)) return true;
    const teaches = await Batch.exists({
      _id: { $in: batchIds },
      teaching: { $elemMatch: { teacherId: user._id, subjectId: material.subjectId } },
    });
    return Boolean(teaches);
  }

  if (user.role === 'student') {
    const enrollments = await Enrollment.find({
      studentId: user._id,
      batchId: { $in: batchIds },
    })
      .select('status from to subjectIds')
      .lean();
    for (const enr of enrollments) {
      if (!enrollmentTakesSubject(enr, material.subjectId)) continue;
      if (enr.status === 'active') return true;
      // Old batch: only materials uploaded during [from, to)
      if (material.createdDate >= enr.from && (!enr.to || material.createdDate < enr.to)) {
        return true;
      }
    }
  }
  return false;
}

async function notifyStudentsForMaterial(material, batchIds) {
  if (!batchIds.length) return;
  const enrollments = await Enrollment.find({
    batchId: { $in: batchIds },
    status: 'active',
  })
    .select('studentId subjectIds')
    .lean();
  const ids = [
    ...new Set(
      enrollments
        .filter((e) => enrollmentTakesSubject(e, material.subjectId))
        .map((e) => String(e.studentId))
    ),
  ];
  if (!ids.length) return;
  const [subj, students] = await Promise.all([
    Subject.findById(material.subjectId).select('name').lean(),
    User.find({ _id: { $in: ids }, role: 'student', status: 'active' }).select('_id').lean(),
  ]);
  for (const s of students) {
    await notifyUserWithPrefs({
      userId: s._id,
      type: 'material_available',
      title: `New study material: ${material.title}`,
      body: `${subj?.name || 'Study material'} (${material.kind}) has been added.`,
      link: '/student/materials',
      dedupeKey: `material_avail:${material._id}:${s._id}`,
    });
  }
}

export async function listMaterials({ actor, query = {} }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot access study materials.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: 100 });
  const filter = { hidden: { $ne: true } };
  if (query.batchId) filter.batchIds = new mongoose.Types.ObjectId(query.batchId);
  if (query.subjectId) filter.subjectId = new mongoose.Types.ObjectId(query.subjectId);
  if (query.topicId) filter.topicId = new mongoose.Types.ObjectId(query.topicId);
  if (query.kind) filter.kind = query.kind;
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (safe) filter.title = { $regex: safe, $options: 'i' };
  }

  let candidates = await Material.find(filter).sort({ createdAt: -1 }).lean();

  if (actor.role === 'student') {
    const enrollments = await Enrollment.find({ studentId: actor._id })
      .select('batchId status from to subjectIds')
      .lean();
    candidates = candidates.filter((m) => {
      const mBatchIds = (m.batchIds || []).map(String);
      return enrollments.some((enr) => {
        if (!mBatchIds.includes(String(enr.batchId))) return false;
        if (!enrollmentTakesSubject(enr, m.subjectId)) return false;
        if (enr.status === 'active') return true;
        return m.createdDate >= enr.from && (!enr.to || m.createdDate < enr.to);
      });
    });
  } else if (actor.role === 'teacher') {
    const batches = await Batch.find({ 'teaching.teacherId': actor._id }).select('_id teaching').lean();
    const taught = new Set();
    for (const b of batches) {
      for (const t of b.teaching || []) {
        if (String(t.teacherId) === String(actor._id)) taught.add(`${b._id}:${t.subjectId}`);
      }
    }
    candidates = candidates.filter(
      (m) =>
        String(m.uploadedBy) === String(actor._id) ||
        (m.batchIds || []).some((bid) => taught.has(`${bid}:${m.subjectId}`))
    );
  }

  const total = candidates.length;
  const pageItems = candidates.slice(skip, skip + limit);

  const batchIds = [...new Set(pageItems.flatMap((m) => (m.batchIds || []).map(String)))];
  const subjectIds = [...new Set(pageItems.map((m) => String(m.subjectId)))];
  const uploaderIds = [...new Set(pageItems.map((m) => String(m.uploadedBy)))];

  const [batches, subjects, uploaders] = await Promise.all([
    batchIds.length ? Batch.find({ _id: { $in: batchIds } }).select('name status').lean() : [],
    subjectIds.length ? Subject.find({ _id: { $in: subjectIds } }).select('name status units').lean() : [],
    uploaderIds.length ? User.find({ _id: { $in: uploaderIds } }).select('name').lean() : [],
  ]);

  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));
  const uploaderMap = new Map(uploaders.map((u) => [String(u._id), u]));

  const items = pageItems.map((m) => {
    const subj = subjectMap.get(String(m.subjectId));
    let topicName = '';
    if (m.topicId && subj) {
      for (const u of subj.units || []) {
        const hit = (u.topics || []).find((t) => String(t._id) === String(m.topicId));
        if (hit) topicName = hit.name;
      }
    }
    return {
      id: String(m._id),
      title: m.title,
      kind: m.kind,
      batchIds: (m.batchIds || []).map(String),
      batchNames: (m.batchIds || []).map((id) => batchMap.get(String(id))?.name || '').filter(Boolean),
      subjectId: String(m.subjectId),
      subjectName: subj?.name || '',
      subjectArchived: subj?.status === 'archived',
      unitId: m.unitId ? String(m.unitId) : null,
      topicId: m.topicId ? String(m.topicId) : null,
      topicName,
      createdDate: m.createdDate,
      uploadedBy: String(m.uploadedBy),
      uploaderName: uploaderMap.get(String(m.uploadedBy))?.name || '',
      // Never expose raw authenticated:// markers!
      files: (m.files || []).map((f, index) => ({
        index,
        name: f.name,
        type: f.type,
        size: f.size,
      })),
      canEdit: actor.role === 'admin' || String(m.uploadedBy) === String(actor._id),
    };
  });

  return { items, meta: buildPaginationMeta({ page, limit, total }) };
}

export async function createMaterial({ actor, data }) {
  const batchIds = [...new Set((data.batchIds || []).map(String))];
  const batches = await Batch.find({ _id: { $in: batchIds }, status: 'active' })
    .select('_id name teaching')
    .lean();
  if (batches.length !== batchIds.length) {
    throw new AppError('One or more batches were not found or are archived.', {
      statusCode: 400,
      code: 'BATCH_INVALID',
    });
  }
  const subject = await Subject.findById(data.subjectId).select('_id status').lean();
  if (!subject || subject.status !== 'active') {
    throw new AppError('Subject not found or archived.', { statusCode: 400, code: 'SUBJECT_INVALID' });
  }
  if (actor.role === 'teacher') {
    for (const b of batches) {
      const ok = (b.teaching || []).some(
        (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(data.subjectId)
      );
      if (!ok) {
        throw new AppError(`You do not teach this subject in ${b.name}.`, {
          statusCode: 403,
          code: 'FORBIDDEN',
        });
      }
    }
  }

  const { verifiedFiles } = await verifyStudyFileList({
    files: data.files || [],
    existingFiles: [],
    userId: actor._id,
    scope: 'study',
  });
  if (verifiedFiles.length === 0) {
    throw new AppError('Attach at least one file.', { statusCode: 400, code: 'FILES_REQUIRED' });
  }

  const created = await Material.create({
    batchIds,
    subjectId: data.subjectId,
    unitId: data.unitId || null,
    topicId: data.topicId || null,
    kind: data.kind,
    title: data.title.trim(),
    files: verifiedFiles,
    uploadedBy: actor._id,
    createdDate: getTodayIST(),
    hidden: false,
  });

  await notifyStudentsForMaterial(created, batchIds);
  await recordActivity({
    actorId: actor._id,
    action: 'material.create',
    entity: 'materials',
    entityId: created._id,
    after: { title: created.title, kind: created.kind, batchIds, fileCount: verifiedFiles.length },
  });

  return { id: String(created._id), title: created.title, fileCount: verifiedFiles.length };
}

export async function updateMaterial({ materialId, actor, data }) {
  const existing = await Material.findById(materialId).lean();
  if (!existing || existing.hidden) {
    throw new AppError('Study material not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (actor.role !== 'admin' && String(existing.uploadedBy) !== String(actor._id)) {
    throw new AppError('Only the teacher who uploaded this material or an admin can edit it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const setFields = {};
  if (data.title !== undefined) setFields.title = data.title.trim();
  if (data.kind !== undefined) setFields.kind = data.kind;
  if (data.unitId !== undefined) setFields.unitId = data.unitId || null;
  if (data.topicId !== undefined) setFields.topicId = data.topicId || null;

  let newlyAddedBatches = [];
  if (data.batchIds) {
    const nextIds = [...new Set(data.batchIds.map(String))];
    const prevSet = new Set((existing.batchIds || []).map(String));
    newlyAddedBatches = nextIds.filter((id) => !prevSet.has(id));
    if (newlyAddedBatches.length > 0 && actor.role === 'teacher') {
      const checkBatches = await Batch.find({ _id: { $in: newlyAddedBatches }, status: 'active' }).select('name teaching').lean();
      if (checkBatches.length !== newlyAddedBatches.length) {
        throw new AppError('One or more batches are invalid or archived.', { statusCode: 400, code: 'BATCH_INVALID' });
      }
      for (const b of checkBatches) {
        const ok = (b.teaching || []).some(
          (t) => String(t.teacherId) === String(actor._id) && String(t.subjectId) === String(existing.subjectId)
        );
        if (!ok) {
          throw new AppError(`You do not teach this subject in ${b.name}.`, { statusCode: 403, code: 'FORBIDDEN' });
        }
      }
    }
    setFields.batchIds = nextIds;
  }

  let removedFiles = [];
  if (data.files) {
    const { verifiedFiles } = await verifyStudyFileList({
      files: data.files,
      existingFiles: existing.files || [],
      userId: actor._id,
      scope: 'study',
    });
    if (verifiedFiles.length === 0) {
      throw new AppError('Keep at least one file attached.', { statusCode: 400, code: 'FILES_REQUIRED' });
    }
    const keptIds = new Set(verifiedFiles.map((f) => f.publicId));
    removedFiles = (existing.files || []).filter((f) => !keptIds.has(f.publicId));
    setFields.files = verifiedFiles;
  }

  // Save FIRST — only delete removed Cloudinary files AFTER successful DB commit!
  const updated = await Material.findByIdAndUpdate(
    existing._id,
    { $set: setFields },
    { returnDocument: 'after' }
  ).lean();

  if (removedFiles.length > 0) {
    await deleteStudyFilesAfterSave(removedFiles);
  }
  if (newlyAddedBatches.length > 0) {
    await notifyStudentsForMaterial(updated, newlyAddedBatches);
  }

  await recordActivity({
    actorId: actor._id,
    action: 'material.update',
    entity: 'materials',
    entityId: existing._id,
    after: { title: updated.title, removedFilesCount: removedFiles.length, newlyAddedBatches },
  });

  return { id: String(updated._id), title: updated.title };
}

export async function hideMaterial({ materialId, actor }) {
  const existing = await Material.findById(materialId).lean();
  if (!existing || existing.hidden) {
    throw new AppError('Study material not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (actor.role !== 'admin' && String(existing.uploadedBy) !== String(actor._id)) {
    throw new AppError('Only the teacher who uploaded this material or an admin can delete it.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  await Material.updateOne(
    { _id: existing._id },
    { $set: { hidden: true, hiddenAt: new Date(), hiddenBy: actor._id } }
  );

  await recordActivity({
    actorId: actor._id,
    action: 'material.hide',
    entity: 'materials',
    entityId: existing._id,
    after: { hidden: true },
  });

  return { id: String(existing._id), hidden: true };
}

export async function getMaterialFileLink({ materialId, fileIndex, actor }) {
  const material = await Material.findById(materialId).lean();
  if (!(await canViewMaterial(material, actor))) {
    throw new AppError('You do not have access to this material.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  const f = (material.files || [])[fileIndex];
  if (!f) {
    throw new AppError('File not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return getExpiringStudyDownloadUrl(f, { attachment: true });
}
