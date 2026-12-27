import mongoose from 'mongoose';
import { Subject } from '../../models/Subject.js';
import { Course } from '../../models/Course.js';
import { Batch } from '../../models/Batch.js';
import { Enrollment } from '../../models/Enrollment.js';
import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  escapeRegex,
  normalizeDisplayName,
  normalizeKey,
} from '../../utils/academics.js';
import {
  deleteCloudinaryAsset,
  getExpiringDocumentUrl,
  SYLLABUS_PDF_MAX_BYTES,
  verifyUploadedSyllabusPdf,
} from '../../utils/cloudinary.js';
import {
  deleteStudyFile,
  getExpiringStudyDownloadUrl,
  verifyUploadedStudyFile,
} from '../../services/studyFiles.service.js';
import { extractSyllabusFromPdfBuffer } from '../../services/syllabusAi.service.js';
import { assertAiEnabled } from '../../services/ai.service.js';
import { checkSyllabusItemInUse } from '../../services/syllabusUsage.service.js';
import { recordActivity } from '../../services/activityLog.service.js';

function makeSignedFileView(file) {
  if (!file?.publicId) return null;
  let url = '';
  let expiresAt = null;
  try {
    const signed = getExpiringDocumentUrl({
      publicId: file.publicId,
      mimeType: file.type || 'application/pdf',
      urlMarker: file.url || 'authenticated://raw/',
    });
    url = signed.url;
    expiresAt = signed.expiresAt;
  } catch {
    url = '';
    expiresAt = null;
  }
  return {
    publicId: file.publicId,
    name: file.name || 'syllabus.pdf',
    type: file.type || 'application/pdf',
    size: file.size ?? 0,
    downloadUrl: url,
    expiresAt,
  };
}

function validateNoDuplicateUnitsOrTopics(units = []) {
  const seenUnits = new Set();
  for (const unit of units) {
    const unitKey = normalizeKey(unit.title);
    if (seenUnits.has(unitKey)) {
      throw new AppError(
        `Duplicate unit title "${normalizeDisplayName(unit.title)}". Unit names must be unique within a subject.`,
        { statusCode: 400, code: 'DUPLICATE_UNIT_TITLE' }
      );
    }
    seenUnits.add(unitKey);

    const seenTopics = new Set();
    for (const topic of unit.topics || []) {
      const topicKey = normalizeKey(topic.name);
      if (seenTopics.has(topicKey)) {
        throw new AppError(
          `Duplicate topic name "${normalizeDisplayName(topic.name)}" in unit "${normalizeDisplayName(unit.title)}". Topic names must be unique within a unit.`,
          { statusCode: 400, code: 'DUPLICATE_TOPIC_NAME' }
        );
      }
      seenTopics.add(topicKey);
    }
  }
}

function serializeCourseRef(courseObj) {
  if (courseObj && typeof courseObj === 'object' && courseObj.name) {
    return {
      id: String(courseObj._id),
      name: courseObj.name,
      stream: courseObj.stream || '',
      medium: courseObj.medium || 'English',
      status: courseObj.status,
    };
  }
  return null;
}

function serializePublishedUnits(units = [], { includeRetired = false } = {}) {
  return [...units]
    .filter((u) => includeRetired || u.status !== 'retired')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((u) => ({
      _id: String(u._id),
      title: u.title,
      order: u.order ?? 0,
      status: u.status || 'active',
      hasFile: Boolean(u.file?.publicId),
      fileName: u.file?.name || '',
      fileSize: u.file?.size ?? 0,
      topics: [...(u.topics || [])]
        .filter((t) => includeRetired || t.status !== 'retired')
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((t) => ({
          _id: String(t._id),
          name: t.name,
          order: t.order ?? 0,
          estimatedClasses: t.estimatedClasses ?? 1,
          status: t.status || 'active',
        })),
    }));
}

function serializeSubjectBooks(books = []) {
  return (books || []).map((b) => ({
    id: String(b._id),
    title: b.title,
    fileName: b.file?.name || 'book.pdf',
    size: b.file?.size ?? 0,
    uploadedAt: b.uploadedAt || null,
  }));
}

function serializeDraft(draft) {
  if (!draft) return null;
  return {
    units: [...(draft.units || [])]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((u) => ({
        _id: String(u._id),
        mappedFromId: u.mappedFromId ? String(u.mappedFromId) : null,
        title: u.title,
        order: u.order ?? 0,
        printedHours: u.printedHours ?? null,
        topics: [...(u.topics || [])]
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map((t) => ({
            _id: String(t._id),
            mappedFromId: t.mappedFromId ? String(t.mappedFromId) : null,
            name: t.name,
            order: t.order ?? 0,
            estimatedClasses: t.estimatedClasses ?? 1,
            printedHours: t.printedHours ?? null,
            isSuggestion: Boolean(t.isSuggestion),
          })),
      })),
    sourceFile: makeSignedFileView(draft.sourceFile),
    extractionMeta: draft.extractionMeta
      ? {
          matchStatus: draft.extractionMeta.matchStatus || 'manual',
          detectedSubjects: draft.extractionMeta.detectedSubjects || [],
          warnings: draft.extractionMeta.warnings || [],
          suggestedAt: draft.extractionMeta.suggestedAt || null,
          model: draft.extractionMeta.model || '',
        }
      : null,
    baseRevision: draft.baseRevision ?? 0,
    updatedAt: draft.updatedAt || null,
  };
}

function serializeSubjectSummary(subject, { isAdmin = false, canViewSyllabus = false, hasDraft = false } = {}) {
  const course = serializeCourseRef(subject.courseId);
  const activeUnits = (subject.units || []).filter((u) => u.status !== 'retired');
  const activeTopicCount = activeUnits.reduce(
    (sum, u) => sum + (u.topics || []).filter((t) => t.status !== 'retired').length,
    0
  );
  const totalEstimatedClasses = activeUnits.reduce(
    (sum, u) =>
      sum +
      (u.topics || [])
        .filter((t) => t.status !== 'retired')
        .reduce((tSum, t) => tSum + (t.estimatedClasses ?? 1), 0),
    0
  );

  const summary = {
    id: String(subject._id),
    courseId: course ? course.id : String(subject.courseId),
    course,
    name: subject.name,
    status: subject.status,
    version: subject.syllabus?.version ?? 0,
    unitCount: activeUnits.length,
    topicCount: activeTopicCount,
    bookCount: (subject.books || []).length,
    totalEstimatedClasses,
    canViewSyllabus: Boolean(canViewSyllabus),
    createdAt: subject.createdAt,
    updatedAt: subject.updatedAt,
  };

  if (isAdmin) {
    summary.revision = subject.revision ?? 0;
    summary.hasDraft = Boolean(hasDraft);
  }

  return summary;
}

/**
 * Computes which subject IDs a non-admin user is permitted to view syllabi for.
 */
async function getAllowedSubjectIdsForUser(user) {
  if (user.role === 'admin') return null; // null = unrestricted

  const allowed = new Set();

  if (user.role === 'teacher') {
    const teacher = await User.findById(user._id)
      .select('teacherProfile.subjectIds')
      .lean();
    for (const sid of teacher?.teacherProfile?.subjectIds || []) {
      allowed.add(String(sid));
    }
    const batches = await Batch.find({
      status: 'active',
      'teaching.teacherId': user._id,
    })
      .select('teaching')
      .lean();
    for (const batch of batches) {
      for (const item of batch.teaching || []) {
        if (String(item.teacherId) === String(user._id)) {
          allowed.add(String(item.subjectId));
        }
      }
    }
    return allowed;
  }

  if (user.role === 'student' || user.role === 'parent') {
    let studentIds = [user._id];
    if (user.role === 'parent') {
      const children = await User.find({
        role: 'student',
        'studentProfile.parentIds': user._id,
      })
        .select('_id')
        .lean();
      studentIds = children.map((c) => c._id);
      if (!studentIds.length) return allowed;
    }

    const enrollments = await Enrollment.find({
      studentId: { $in: studentIds },
      status: 'active',
    })
      .select('batchId subjectIds')
      .lean();
    if (!enrollments.length) return allowed;

    const batchIds = [...new Set(enrollments.map((e) => String(e.batchId)))];
    const batches = await Batch.find({
      _id: { $in: batchIds },
      status: 'active',
    })
      .select('_id courseId')
      .lean();
    const batchCourseMap = new Map(batches.map((b) => [String(b._id), String(b.courseId)]));

    const allCourseIds = new Set();
    for (const enr of enrollments) {
      const cid = batchCourseMap.get(String(enr.batchId));
      if (!cid) continue;
      if (!enr.subjectIds || enr.subjectIds.length === 0) {
        allCourseIds.add(cid);
      } else {
        for (const sid of enr.subjectIds) {
          allowed.add(String(sid));
        }
      }
    }

    if (allCourseIds.size > 0) {
      const courseSubjects = await Subject.find({
        courseId: { $in: [...allCourseIds] },
        status: 'active',
      })
        .select('_id')
        .lean();
      for (const s of courseSubjects) {
        allowed.add(String(s._id));
      }
    }

    return allowed;
  }

  return allowed;
}

async function assertCanViewSubjectSyllabus({ subject, user }) {
  if (user.role === 'admin') return;
  if (subject.status !== 'active') {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  const allowed = await getAllowedSubjectIdsForUser(user);
  if (!allowed || !allowed.has(String(subject._id))) {
    throw new AppError('You do not have access to this subject syllabus.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

async function getAffectedBatches(subjectId) {
  const batches = await Batch.find({
    status: 'active',
    'teaching.subjectId': subjectId,
  })
    .select('name academicYear capacity activeCount courseId')
    .sort({ academicYear: -1, name: 1 })
    .lean();

  return batches.map((b) => ({
    id: String(b._id),
    name: b.name,
    academicYear: b.academicYear,
    capacity: b.capacity,
    activeCount: b.activeCount ?? 0,
  }));
}

/**
 * Matches incoming draft units/topics against existing live units/topics (active OR retired).
 * Priority: mappedFromId -> matching _id -> case-insensitive normalized name.
 */
function matchSyllabusTrees(liveUnits = [], draftUnits = []) {
  const liveUnitById = new Map(liveUnits.map((u) => [String(u._id), u]));
  const liveUnitByKey = new Map();
  for (const u of liveUnits) {
    const key = normalizeKey(u.title);
    // Prefer active unit over retired on same key.
    if (!liveUnitByKey.has(key) || u.status !== 'retired') {
      liveUnitByKey.set(key, u);
    }
  }

  const matchedLiveUnitIds = new Set();
  const unitPlans = draftUnits.map((dUnit, uIdx) => {
    let matchedLiveUnit = null;
    if (dUnit.mappedFromId && liveUnitById.has(String(dUnit.mappedFromId))) {
      const candidate = liveUnitById.get(String(dUnit.mappedFromId));
      if (!matchedLiveUnitIds.has(String(candidate._id))) {
        matchedLiveUnit = candidate;
      }
    } else if (dUnit._id && liveUnitById.has(String(dUnit._id))) {
      const candidate = liveUnitById.get(String(dUnit._id));
      if (!matchedLiveUnitIds.has(String(candidate._id))) {
        matchedLiveUnit = candidate;
      }
    } else {
      const byKey = liveUnitByKey.get(normalizeKey(dUnit.title));
      if (byKey && !matchedLiveUnitIds.has(String(byKey._id))) {
        matchedLiveUnit = byKey;
      }
    }

    if (matchedLiveUnit) {
      matchedLiveUnitIds.add(String(matchedLiveUnit._id));
    }

    return {
      draftUnit: dUnit,
      order: uIdx,
      matchedLiveUnit,
    };
  });

  // Index ALL live topics across ALL live units so cross-unit topic moves/splits preserve `_id`!
  const allLiveTopicById = new Map();
  for (const lu of liveUnits) {
    for (const lt of lu.topics || []) {
      allLiveTopicById.set(String(lt._id), { topic: lt, parentUnitId: String(lu._id) });
    }
  }

  const matchedLiveTopicIds = new Set();

  const resolvedUnits = unitPlans.map(({ draftUnit, order, matchedLiveUnit }) => {
    const unitTopicByKey = new Map();
    if (matchedLiveUnit) {
      for (const lt of matchedLiveUnit.topics || []) {
        const key = normalizeKey(lt.name);
        if (!unitTopicByKey.has(key) || lt.status !== 'retired') {
          unitTopicByKey.set(key, lt);
        }
      }
    }

    const topics = (draftUnit.topics || []).map((dTopic, tIdx) => {
      let matchedTopic = null;

      if (dTopic.mappedFromId && allLiveTopicById.has(String(dTopic.mappedFromId))) {
        const entry = allLiveTopicById.get(String(dTopic.mappedFromId));
        if (!matchedLiveTopicIds.has(String(entry.topic._id))) {
          matchedTopic = entry.topic;
        }
      } else if (dTopic._id && allLiveTopicById.has(String(dTopic._id))) {
        const entry = allLiveTopicById.get(String(dTopic._id));
        if (!matchedLiveTopicIds.has(String(entry.topic._id))) {
          matchedTopic = entry.topic;
        }
      } else {
        const byKey = unitTopicByKey.get(normalizeKey(dTopic.name));
        if (byKey && !matchedLiveTopicIds.has(String(byKey._id))) {
          matchedTopic = byKey;
        }
      }

      if (matchedTopic) {
        matchedLiveTopicIds.add(String(matchedTopic._id));
      }

      return {
        draftTopic: dTopic,
        order: tIdx,
        matchedLiveTopic: matchedTopic,
      };
    });

    return {
      draftUnit,
      order,
      matchedLiveUnit,
      topics,
    };
  });

  return {
    resolvedUnits,
    matchedLiveUnitIds,
    matchedLiveTopicIds,
  };
}

async function computeDiffReport({ subjectId, liveUnits = [], draftUnits = [], session = null }) {
  const { resolvedUnits, matchedLiveUnitIds, matchedLiveTopicIds } = matchSyllabusTrees(
    liveUnits,
    draftUnits
  );

  const added = [];
  const changed = [];
  const reactivated = [];
  const removed = [];

  for (const ru of resolvedUnits) {
    if (!ru.matchedLiveUnit) {
      added.push({ kind: 'unit', title: ru.draftUnit.title });
    } else {
      const lu = ru.matchedLiveUnit;
      if (lu.status === 'retired') {
        reactivated.push({ kind: 'unit', id: String(lu._id), title: ru.draftUnit.title });
      }
      if (normalizeDisplayName(lu.title) !== normalizeDisplayName(ru.draftUnit.title)) {
        changed.push({
          kind: 'unit',
          id: String(lu._id),
          from: lu.title,
          to: ru.draftUnit.title,
        });
      }
    }

    for (const rt of ru.topics) {
      if (!rt.matchedLiveTopic) {
        added.push({
          kind: 'topic',
          unitTitle: ru.draftUnit.title,
          name: rt.draftTopic.name,
          estimatedClasses: rt.draftTopic.estimatedClasses ?? 1,
        });
      } else {
        const lt = rt.matchedLiveTopic;
        if (lt.status === 'retired') {
          reactivated.push({
            kind: 'topic',
            id: String(lt._id),
            unitTitle: ru.draftUnit.title,
            name: rt.draftTopic.name,
          });
        }
        const nameChanged =
          normalizeDisplayName(lt.name) !== normalizeDisplayName(rt.draftTopic.name);
        const estChanged = (lt.estimatedClasses ?? 1) !== (rt.draftTopic.estimatedClasses ?? 1);
        if (nameChanged || estChanged) {
          changed.push({
            kind: 'topic',
            id: String(lt._id),
            unitTitle: ru.draftUnit.title,
            fromName: lt.name,
            toName: rt.draftTopic.name,
            fromEstimatedClasses: lt.estimatedClasses ?? 1,
            toEstimatedClasses: rt.draftTopic.estimatedClasses ?? 1,
          });
        }
      }
    }
  }

  for (const lu of liveUnits) {
    if (!matchedLiveUnitIds.has(String(lu._id))) {
      const usage = await checkSyllabusItemInUse({
        subjectId,
        unitId: lu._id,
        session,
      });
      removed.push({
        kind: 'unit',
        id: String(lu._id),
        title: lu.title,
        previousStatus: lu.status || 'active',
        inUse: usage.inUse,
        refs: usage.refs,
        action: usage.inUse ? 'retire' : 'delete',
      });
    }
    for (const lt of lu.topics || []) {
      if (!matchedLiveTopicIds.has(String(lt._id))) {
        const usage = await checkSyllabusItemInUse({
          subjectId,
          unitId: lu._id,
          topicId: lt._id,
          session,
        });
        removed.push({
          kind: 'topic',
          id: String(lt._id),
          unitTitle: lu.title,
          name: lt.name,
          previousStatus: lt.status || 'active',
          inUse: usage.inUse,
          refs: usage.refs,
          action: usage.inUse ? 'retire' : 'delete',
        });
      }
    }
  }

  return { added, changed, reactivated, removed };
}

export async function listSubjects({ query, user }) {
  const { page, limit, skip } = parsePagination(query, { maxLimit: 500 });
  const filter = {};

  if (query.courseId) {
    filter.courseId = new mongoose.Types.ObjectId(query.courseId);
  } else if (query.medium || query.standard) {
    const courseFilter = {};
    if (query.medium) courseFilter.medium = query.medium;
    if (query.standard) courseFilter.name = new RegExp(`^${escapeRegex(query.standard)}$`, 'i');
    const matchingCourses = await Course.find(courseFilter).select('_id').lean();
    filter.courseId = { $in: matchingCourses.map((c) => c._id) };
  }
  if (user.role === 'admin') {
    if (query.status) filter.status = query.status;
  } else {
    filter.status = 'active';
  }
  if (query.search) {
    filter.name = new RegExp(escapeRegex(query.search), 'i');
  }

  const isAdmin = user.role === 'admin';
  const selectFields = isAdmin
    ? 'courseId name units books._id status syllabus.version revision draft.updatedAt createdAt updatedAt'
    : 'courseId name units books._id status syllabus.version createdAt updatedAt';

  const [subjects, total, allowedIds] = await Promise.all([
    Subject.find(filter)
      .select(selectFields)
      .populate('courseId', 'name stream medium status')
      .sort({ name: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Subject.countDocuments(filter),
    isAdmin ? null : getAllowedSubjectIdsForUser(user),
  ]);

  return {
    subjects: subjects.map((s) =>
      serializeSubjectSummary(s, {
        isAdmin,
        canViewSyllabus: isAdmin || Boolean(allowedIds?.has(String(s._id))),
        hasDraft: Boolean(isAdmin && s.draft),
      })
    ),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}

export async function getSubjectById({ subjectId, user }) {
  const isAdmin = user.role === 'admin';
  const query = Subject.findById(subjectId).populate('courseId', 'name stream medium status');
  if (isAdmin) {
    query.select('+draft');
  }
  const subject = await query.lean();
  if (!subject) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  await assertCanViewSubjectSyllabus({ subject, user });

  const course = serializeCourseRef(subject.courseId);
  const base = {
    id: String(subject._id),
    courseId: course ? course.id : String(subject.courseId),
    course,
    name: subject.name,
    status: subject.status,
    units: serializePublishedUnits(subject.units || [], { includeRetired: isAdmin }),
    books: serializeSubjectBooks(subject.books || []),
    syllabus: {
      version: subject.syllabus?.version ?? 0,
      uploadedAt: subject.syllabus?.uploadedAt || null,
      // Authorised viewers (admin, teachers of subject, taking students, their parents)
      // may view the PUBLISHED syllabus PDF via a short-lived link — NEVER the draft.
      file: makeSignedFileView(subject.syllabus?.file),
    },
    createdAt: subject.createdAt,
    updatedAt: subject.updatedAt,
  };

  if (isAdmin) {
    base.revision = subject.revision ?? 0;
    base.draft = serializeDraft(subject.draft);
    base.affectedBatches = await getAffectedBatches(subject._id);
  }

  return base;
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

  validateNoDuplicateUnitsOrTopics(data.units || []);

  const units = (data.units || []).map((u, uIdx) => ({
    _id: new mongoose.Types.ObjectId(),
    title: u.title,
    order: u.order ?? uIdx,
    status: 'active',
    topics: (u.topics || []).map((t, tIdx) => ({
      _id: new mongoose.Types.ObjectId(),
      name: t.name,
      order: t.order ?? tIdx,
      estimatedClasses: t.estimatedClasses ?? 1,
      status: 'active',
    })),
  }));

  const created = await Subject.create({
    courseId: course._id,
    name: data.name,
    units,
    syllabus: {
      file: null,
      version: units.length > 0 ? 1 : 0,
      uploadedAt: units.length > 0 ? new Date() : null,
      uploadedBy: units.length > 0 ? actorId : null,
    },
    revision: 0,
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
      unitCount: units.length,
      topicCount: units.reduce((s, u) => s + u.topics.length, 0),
      status: created.status,
    },
  });

  const populated = await Subject.findById(created._id)
    .populate('courseId', 'name stream medium status')
    .lean();
  return serializeSubjectSummary(populated, {
    isAdmin: true,
    canViewSyllabus: true,
    hasDraft: false,
  });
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

  if (!Object.keys(updates).length) {
    const populated = await Subject.findById(existing._id)
      .populate('courseId', 'name stream status')
      .lean();
    return serializeSubjectSummary(populated, { isAdmin: true, canViewSyllabus: true });
  }

  const updated = await Subject.findByIdAndUpdate(
    subjectId,
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  )
    .populate('courseId', 'name stream medium status')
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
    before: { name: existing.name, status: existing.status },
    after: { name: updated.name, status: updated.status },
    requireDiff: true,
  });

  return serializeSubjectSummary(updated, { isAdmin: true, canViewSyllabus: true });
}

async function fetchPdfBufferFromCloudinary(fileMeta) {
  const { url } = getExpiringDocumentUrl({
    publicId: fileMeta.publicId,
    mimeType: 'application/pdf',
    urlMarker: fileMeta.url,
    ttlSec: 120,
  });

  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    throw new AppError('Could not retrieve uploaded syllabus PDF for extraction.', {
      statusCode: 502,
      code: 'SYLLABUS_FETCH_FAILED',
    });
  }
  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (buffer.length > SYLLABUS_PDF_MAX_BYTES) {
    throw new AppError('Syllabus PDF must be 10 MB or smaller.', {
      statusCode: 400,
      code: 'FILE_TOO_LARGE',
    });
  }
  return buffer;
}

export async function extractSyllabusDraft({
  actorId,
  subjectId,
  publicId,
  fileName,
  deps = {},
}) {
  const verifyFn = deps.verifyUploadedSyllabusPdf || verifyUploadedSyllabusPdf;
  const fetchPdfFn = deps.fetchPdfBuffer || fetchPdfBufferFromCloudinary;
  const extractFn = deps.extractSyllabusFromPdfBuffer || extractSyllabusFromPdfBuffer;
  const deleteAssetFn = deps.deleteCloudinaryAsset || deleteCloudinaryAsset;

  // Enforce global admin AI toggle BEFORE touching Cloudinary or Gemini.
  if (!deps.extractSyllabusFromPdfBuffer) {
    await assertAiEnabled();
  }

  const subject = await Subject.findById(subjectId)
    .select('+draft')
    .populate('courseId', 'name stream medium status')
    .lean();
  if (!subject) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (subject.status !== 'active') {
    throw new AppError('Cannot upload a syllabus for an archived subject.', {
      statusCode: 400,
      code: 'SUBJECT_ARCHIVED',
    });
  }

  const verifiedFile = await verifyFn({
    publicId,
    subjectId: subject._id,
    originalName: fileName || 'syllabus.pdf',
  });

  let extraction;
  try {
    const pdfBuffer = await fetchPdfFn(verifiedFile);
    extraction = await extractFn({
      pdfBuffer,
      subjectName: subject.name,
      courseName: subject.courseId?.name || '',
      courseStream: subject.courseId?.stream || '',
    });
  } catch (err) {
    // Discard unusable PDF when file validation or unreadable/password errors happen.
    if (
      err?.code === 'PDF_PASSWORD_OR_UNREADABLE' ||
      err?.code === 'PDF_UNREADABLE' ||
      err?.code === 'INVALID_FILE_TYPE' ||
      err?.code === 'FILE_TOO_LARGE'
    ) {
      await deleteAssetFn(verifiedFile.publicId, { resourceType: 'raw', type: 'authenticated' });
    }
    throw err;
  }

  if (extraction.matchStatus === 'scanned_or_unreadable') {
    await deleteAssetFn(verifiedFile.publicId, { resourceType: 'raw', type: 'authenticated' });
    throw new AppError(
      extraction.warnings[0] ||
        'This PDF appears to be scanned, password-protected, or unreadable. Please upload a readable PDF or enter the syllabus manually.',
      { statusCode: 400, code: 'PDF_SCANNED_OR_UNREADABLE' }
    );
  }

  const oldDraftPublicId = subject.draft?.sourceFile?.publicId || null;
  const livePublishedPublicId = subject.syllabus?.file?.publicId || null;

  const draftUnits = extraction.units.map((u, uIdx) => ({
    _id: new mongoose.Types.ObjectId(),
    mappedFromId: null,
    title: u.title,
    order: uIdx,
    printedHours: u.printedHours ?? null,
    status: 'active',
    topics: (u.topics || []).map((t, tIdx) => ({
      _id: new mongoose.Types.ObjectId(),
      mappedFromId: null,
      name: t.name,
      order: tIdx,
      estimatedClasses: t.estimatedClasses ?? 1,
      printedHours: t.printedHours ?? null,
      isSuggestion: true,
      status: 'active',
    })),
  }));

  const updated = await Subject.findByIdAndUpdate(
    subject._id,
    {
      $set: {
        draft: {
          units: draftUnits,
          sourceFile: verifiedFile,
          extractionMeta: {
            matchStatus: extraction.matchStatus,
            detectedSubjects: extraction.detectedSubjects || [],
            warnings: extraction.warnings || [],
            suggestedAt: extraction.suggestedAt || new Date(),
            model: extraction.model || '',
          },
          baseRevision: subject.revision ?? 0,
          updatedBy: actorId,
          updatedAt: new Date(),
        },
      },
      $inc: { revision: 1 },
    },
    { returnDocument: 'after' }
  )
    .select('+draft')
    .lean();

  // Clean up replaced previous unconfirmed draft file (never delete live published file!).
  if (
    oldDraftPublicId &&
    oldDraftPublicId !== verifiedFile.publicId &&
    oldDraftPublicId !== livePublishedPublicId
  ) {
    await deleteAssetFn(oldDraftPublicId, { resourceType: 'raw', type: 'authenticated' });
  }

  await recordActivity({
    actorId,
    action: 'subject.syllabus_extract',
    entity: 'subjects',
    entityId: subject._id,
    after: {
      matchStatus: extraction.matchStatus,
      unitCount: draftUnits.length,
      topicCount: draftUnits.reduce((s, u) => s + u.topics.length, 0),
    },
  });

  const diff = await computeDiffReport({
    subjectId: subject._id,
    liveUnits: subject.units || [],
    draftUnits: updated.draft?.units || [],
  });
  const affectedBatches = await getAffectedBatches(subject._id);

  return {
    revision: updated.revision,
    draft: serializeDraft(updated.draft),
    diff,
    affectedBatches,
  };
}

export async function saveSyllabusDraft({ actorId, subjectId, expectedRevision, units }) {
  validateNoDuplicateUnitsOrTopics(units);

  const existing = await Subject.findById(subjectId).select('+draft').lean();
  if (!existing) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const prevDraftUnitsById = new Map((existing.draft?.units || []).map((du) => [String(du._id), du]));
  const liveUnitsById = new Map((existing.units || []).map((lu) => [String(lu._id), lu]));

  const normalizedDraftUnits = units.map((u, uIdx) => {
    const uid = u._id ? String(u._id) : null;
    const mappedId = u.mappedFromId ? String(u.mappedFromId) : null;
    // Addition #2: Preserve unit PDFs across draft edits, merges, and splits!
    const preservedFile =
      (uid && prevDraftUnitsById.get(uid)?.file) ||
      (mappedId && prevDraftUnitsById.get(mappedId)?.file) ||
      (mappedId && liveUnitsById.get(mappedId)?.file) ||
      (uid && liveUnitsById.get(uid)?.file) ||
      null;
    return {
      _id: u._id ? new mongoose.Types.ObjectId(u._id) : new mongoose.Types.ObjectId(),
      mappedFromId: u.mappedFromId ? new mongoose.Types.ObjectId(u.mappedFromId) : null,
      title: u.title,
      order: u.order ?? uIdx,
      printedHours: u.printedHours ?? null,
      file: preservedFile,
      status: 'active',
      topics: (u.topics || []).map((t, tIdx) => ({
        _id: t._id ? new mongoose.Types.ObjectId(t._id) : new mongoose.Types.ObjectId(),
        mappedFromId: t.mappedFromId ? new mongoose.Types.ObjectId(t.mappedFromId) : null,
        name: t.name,
        order: t.order ?? tIdx,
        estimatedClasses: t.estimatedClasses ?? 1,
        printedHours: t.printedHours ?? null,
        isSuggestion: Boolean(t.isSuggestion),
        status: 'active',
      })),
    };
  });

  const prevDraft = existing.draft || {};
  const nextDraft = {
    units: normalizedDraftUnits,
    sourceFile: prevDraft.sourceFile || null,
    extractionMeta: prevDraft.extractionMeta || {
      matchStatus: 'manual',
      detectedSubjects: [],
      warnings: [],
      suggestedAt: null,
      model: '',
    },
    baseRevision: prevDraft.baseRevision ?? existing.revision ?? 0,
    updatedBy: actorId,
    updatedAt: new Date(),
  };

  const updated = await Subject.findOneAndUpdate(
    { _id: subjectId, revision: expectedRevision },
    { $set: { draft: nextDraft }, $inc: { revision: 1 } },
    { returnDocument: 'after' }
  )
    .select('+draft')
    .lean();

  if (!updated) {
    throw new AppError(
      'This syllabus was updated by someone else. Reload the latest version and try again.',
      { statusCode: 409, code: 'REVISION_CONFLICT' }
    );
  }

  const diff = await computeDiffReport({
    subjectId: existing._id,
    liveUnits: existing.units || [],
    draftUnits: updated.draft?.units || [],
  });
  const affectedBatches = await getAffectedBatches(existing._id);

  return {
    revision: updated.revision,
    draft: serializeDraft(updated.draft),
    diff,
    affectedBatches,
  };
}

export async function compareSyllabusDraft({ subjectId }) {
  const subject = await Subject.findById(subjectId).select('+draft').lean();
  if (!subject) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!subject.draft) {
    throw new AppError('No syllabus draft exists for this subject.', {
      statusCode: 404,
      code: 'DRAFT_NOT_FOUND',
    });
  }

  const diff = await computeDiffReport({
    subjectId: subject._id,
    liveUnits: subject.units || [],
    draftUnits: subject.draft.units || [],
  });
  const affectedBatches = await getAffectedBatches(subject._id);

  return {
    revision: subject.revision ?? 0,
    diff,
    affectedBatches,
  };
}

export async function confirmSyllabusDraft({
  actorId,
  subjectId,
  expectedRevision,
  deps = {},
}) {
  const deleteAssetFn = deps.deleteCloudinaryAsset || deleteCloudinaryAsset;

  const subject = await Subject.findById(subjectId).select('+draft').lean();
  if (!subject) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!subject.draft) {
    throw new AppError('There is no syllabus draft to confirm.', {
      statusCode: 404,
      code: 'DRAFT_NOT_FOUND',
    });
  }
  if ((subject.revision ?? 0) !== expectedRevision) {
    throw new AppError(
      'This syllabus was updated by someone else. Reload the latest version before confirming.',
      { statusCode: 409, code: 'REVISION_CONFLICT' }
    );
  }

  const draftUnits = subject.draft.units || [];
  if (draftUnits.length === 0) {
    throw new AppError('Cannot confirm an empty syllabus. Add at least one unit with topics.', {
      statusCode: 400,
      code: 'EMPTY_SYLLABUS',
    });
  }
  for (const du of draftUnits) {
    if (!du.topics || du.topics.length === 0) {
      throw new AppError(
        `Unit "${du.title}" has no topics. Add at least one topic to every unit before confirming.`,
        { statusCode: 400, code: 'EMPTY_UNIT' }
      );
    }
  }

  validateNoDuplicateUnitsOrTopics(draftUnits);

  const liveUnits = subject.units || [];
  const { resolvedUnits, matchedLiveUnitIds, matchedLiveTopicIds } = matchSyllabusTrees(
    liveUnits,
    draftUnits
  );

  const nextUnits = [];

  for (const ru of resolvedUnits) {
    const unitId = ru.matchedLiveUnit ? ru.matchedLiveUnit._id : new mongoose.Types.ObjectId();
    const nextTopics = ru.topics.map((rt) => ({
      _id: rt.matchedLiveTopic ? rt.matchedLiveTopic._id : new mongoose.Types.ObjectId(),
      name: normalizeDisplayName(rt.draftTopic.name),
      order: rt.order,
      estimatedClasses: rt.draftTopic.estimatedClasses ?? 1,
      status: 'active', // Returning retired topics are reactivated with the SAME _id!
    }));

    nextUnits.push({
      _id: unitId,
      title: normalizeDisplayName(ru.draftUnit.title),
      order: ru.order,
      // Addition #2: NEVER lose a unit PDF on publish, merge, split, or re-upload!
      file: ru.draftUnit.file || ru.matchedLiveUnit?.file || null,
      status: 'active', // Returning retired units are reactivated with the SAME _id!
      topics: nextTopics,
    });
  }

  // Keep retired-in-use unmatched topics on their live parent units (or retire whole unmatched unit).
  const retiredSummary = { units: 0, topics: 0 };
  const deletedSummary = { units: 0, topics: 0 };

  for (const lu of liveUnits) {
    const unitMatched = matchedLiveUnitIds.has(String(lu._id));
    const unmatchedTopicsToRetire = [];

    for (const lt of lu.topics || []) {
      if (matchedLiveTopicIds.has(String(lt._id))) continue;
      const usage = await checkSyllabusItemInUse({
        subjectId: subject._id,
        unitId: lu._id,
        topicId: lt._id,
      });
      if (usage.inUse) {
        unmatchedTopicsToRetire.push({
          _id: lt._id,
          name: lt.name,
          order: lt.order ?? 0,
          estimatedClasses: lt.estimatedClasses ?? 1,
          status: 'retired',
        });
        retiredSummary.topics += 1;
      } else {
        deletedSummary.topics += 1;
      }
    }

    if (unitMatched) {
      // Attach any still-in-use removed topics as retired on the matched unit.
      if (unmatchedTopicsToRetire.length > 0) {
        const target = nextUnits.find((u) => String(u._id) === String(lu._id));
        if (target) {
          target.topics.push(...unmatchedTopicsToRetire);
        }
      }
    } else {
      const unitUsage = await checkSyllabusItemInUse({
        subjectId: subject._id,
        unitId: lu._id,
      });
      const hasUnitFile = Boolean(lu.file?.publicId);
      if (unitUsage.inUse || unmatchedTopicsToRetire.length > 0 || hasUnitFile) {
        nextUnits.push({
          _id: lu._id,
          title: lu.title,
          order: nextUnits.length,
          file: lu.file || null,
          status: 'retired',
          topics: unmatchedTopicsToRetire,
        });
        retiredSummary.units += 1;
      } else {
        deletedSummary.units += 1;
      }
    }
  }

  const prevPublishedPublicId = subject.syllabus?.file?.publicId || null;
  const nextFile = subject.draft.sourceFile || subject.syllabus?.file || null;
  const nextVersion = (subject.syllabus?.version ?? 0) + 1;

  const updated = await Subject.findOneAndUpdate(
    { _id: subject._id, revision: expectedRevision },
    {
      $set: {
        units: nextUnits,
        syllabus: {
          file: nextFile,
          version: nextVersion,
          uploadedAt: new Date(),
          uploadedBy: actorId,
        },
        draft: null,
      },
      $inc: { revision: 1 },
    },
    { returnDocument: 'after' }
  )
    .populate('courseId', 'name stream medium status')
    .lean();

  if (!updated) {
    throw new AppError(
      'This syllabus was updated by someone else. Reload the latest version before confirming.',
      { statusCode: 409, code: 'REVISION_CONFLICT' }
    );
  }

  // Delete previous published PDF ONLY AFTER the new version is saved successfully!
  if (
    prevPublishedPublicId &&
    nextFile?.publicId &&
    prevPublishedPublicId !== nextFile.publicId
  ) {
    await deleteAssetFn(prevPublishedPublicId, { resourceType: 'raw', type: 'authenticated' });
  }

  await recordActivity({
    actorId,
    action: 'subject.syllabus_confirm',
    entity: 'subjects',
    entityId: subject._id,
    after: {
      version: nextVersion,
      activeUnits: nextUnits.filter((u) => u.status === 'active').length,
      retiredSummary,
      deletedSummary,
    },
  });

  return getSubjectById({ subjectId: subject._id, user: { role: 'admin', _id: actorId } });
}

export async function discardSyllabusDraft({ actorId, subjectId, deps = {} }) {
  const deleteAssetFn = deps.deleteCloudinaryAsset || deleteCloudinaryAsset;

  const subject = await Subject.findById(subjectId).select('+draft').lean();
  if (!subject) {
    throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!subject.draft) {
    return { discarded: false, revision: subject.revision ?? 0 };
  }

  const draftPublicId = subject.draft.sourceFile?.publicId || null;
  const livePublicId = subject.syllabus?.file?.publicId || null;

  const updated = await Subject.findByIdAndUpdate(
    subject._id,
    { $set: { draft: null }, $inc: { revision: 1 } },
    { returnDocument: 'after' }
  ).lean();

  if (draftPublicId && draftPublicId !== livePublicId) {
    await deleteAssetFn(draftPublicId, { resourceType: 'raw', type: 'authenticated' });
  }

  await recordActivity({
    actorId,
    action: 'subject.syllabus_discard',
    entity: 'subjects',
    entityId: subject._id,
    after: { discarded: true },
  });

  return { discarded: true, revision: updated.revision };
}

/**
 * Returns a short-lived signed download URL for a specific unit's private PDF.
 * Same access rules as published syllabus: admin, subject teachers, taking students, their parents.
 */
export async function getSubjectUnitFileUrl({ subjectId, unitId, user }) {
  const subject = await Subject.findById(subjectId)
    .populate('courseId', 'name stream medium status')
    .lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  await assertCanViewSubjectSyllabus({ subject, user });

  const unit = (subject.units || []).find((u) => String(u._id) === String(unitId));
  if (!unit || !unit.file?.publicId) {
    throw new AppError('Unit PDF not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return getExpiringStudyDownloadUrl(unit.file, { attachment: true, ttlSec: 120 });
}

/**
 * Returns a short-lived signed download URL for a subject book PDF.
 * Same access rules as published syllabus: admin, subject teachers, taking students, their parents.
 */
export async function getSubjectBookFileUrl({ subjectId, bookId, user }) {
  const subject = await Subject.findById(subjectId)
    .populate('courseId', 'name stream medium status')
    .lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  await assertCanViewSubjectSyllabus({ subject, user });

  const book = (subject.books || []).find((b) => String(b._id) === String(bookId));
  if (!book || !book.file?.publicId) {
    throw new AppError('Subject book not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return getExpiringStudyDownloadUrl(book.file, { attachment: true, ttlSec: 120 });
}

export async function addSubjectBook({ actorId, subjectId, title, publicId, fileName }) {
  const subject = await Subject.findById(subjectId).lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  const verifiedFile = await verifyUploadedStudyFile({
    publicId,
    userId: subjectId,
    scope: 'book',
    originalName: fileName || `${title}.pdf`,
  });
  const bookDoc = {
    _id: new mongoose.Types.ObjectId(),
    title: normalizeDisplayName(title),
    file: verifiedFile,
    uploadedBy: actorId,
    uploadedAt: new Date(),
  };
  await Subject.updateOne({ _id: subject._id }, { $push: { books: bookDoc } });
  await recordActivity({
    actorId,
    action: 'subject.book_add',
    entity: 'subjects',
    entityId: subject._id,
    after: { bookTitle: bookDoc.title },
  });
  return {
    id: String(bookDoc._id),
    title: bookDoc.title,
    fileName: verifiedFile.name,
    size: verifiedFile.size,
    uploadedAt: bookDoc.uploadedAt,
  };
}

export async function deleteSubjectBook({ actorId, subjectId, bookId }) {
  const subject = await Subject.findById(subjectId).lean();
  if (!subject) throw new AppError('Subject not found.', { statusCode: 404, code: 'NOT_FOUND' });
  const book = (subject.books || []).find((b) => String(b._id) === String(bookId));
  if (!book) throw new AppError('Subject book not found.', { statusCode: 404, code: 'NOT_FOUND' });

  await Subject.updateOne({ _id: subject._id }, { $pull: { books: { _id: book._id } } });
  // Delete file ONLY after DB update succeeds!
  await deleteStudyFile(book.file);
  await recordActivity({
    actorId,
    action: 'subject.book_delete',
    entity: 'subjects',
    entityId: subject._id,
    before: { bookTitle: book.title },
  });
  return { id: String(book._id), deleted: true };
}
