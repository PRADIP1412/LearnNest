import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { Course } from '../src/models/Course.js';
import { Subject } from '../src/models/Subject.js';
import { Batch } from '../src/models/Batch.js';
import { normalizeDisplayName, normalizeKey } from '../src/utils/academics.js';

function findDuplicates(docs, keyFn, labelFn) {
  const buckets = new Map();
  for (const doc of docs) {
    const key = keyFn(doc);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(labelFn(doc));
  }
  const dups = [];
  for (const [key, entries] of buckets.entries()) {
    if (entries.length > 1) {
      dups.push({ key, entries });
    }
  }
  return dups;
}

async function rebuildCollatedUniqueIndex(model, keySpec, options = {}) {
  const collection = model.collection;
  const existingIndexes = await collection.indexes().catch(() => []);
  const targetKeysJson = JSON.stringify(keySpec);

  for (const idx of existingIndexes) {
    if (idx.name === '_id_') continue;
    if (JSON.stringify(idx.key) === targetKeysJson) {
      const sameCollation =
        idx.collation?.locale === options.collation?.locale &&
        idx.collation?.strength === options.collation?.strength;
      if (idx.unique && sameCollation) {
        return { action: 'kept', name: idx.name };
      }
      await collection.dropIndex(idx.name);
      break;
    }
  }

  await collection.createIndex(keySpec, { unique: true, ...options });
  return { action: 'created', key: keySpec };
}

/**
 * Idempotent migration for Section 2.2:
 * 1. Detects case-insensitive / whitespace-normalized duplicates in courses,
 *    subjects, batches, and embedded units/topics. Reports them and stops
 *    without modifying or deleting any duplicate data.
 * 2. Moves legacy `subject.topics` into a `"General"` unit preserving exact `_id`s.
 * 3. Initializes `syllabus` and `revision` if missing.
 * 4. Normalizes names (trim + collapse spaces) and rebuilds collated unique indexes.
 */
export async function runSyllabusV2Migration({ logger = console } = {}) {
  const db = mongoose.connection.db;
  const coursesCol = db.collection('courses');
  const subjectsCol = db.collection('subjects');
  const batchesCol = db.collection('batches');

  const [courses, subjects, batches] = await Promise.all([
    coursesCol.find({}).toArray(),
    subjectsCol.find({}).toArray(),
    batchesCol.find({}).toArray(),
  ]);

  const duplicateReport = {
    courses: findDuplicates(
      courses,
      (c) => `${normalizeKey(c.name)}||${normalizeKey(c.stream || '')}`,
      (c) => ({ id: String(c._id), name: c.name, stream: c.stream || '' })
    ),
    subjects: findDuplicates(
      subjects,
      (s) => `${String(s.courseId)}||${normalizeKey(s.name)}`,
      (s) => ({ id: String(s._id), courseId: String(s.courseId), name: s.name })
    ),
    batches: findDuplicates(
      batches,
      (b) => `${String(b.courseId)}||${normalizeKey(b.name)}||${normalizeKey(b.academicYear)}`,
      (b) => ({
        id: String(b._id),
        courseId: String(b.courseId),
        name: b.name,
        academicYear: b.academicYear,
      })
    ),
    syllabusItems: [],
  };

  for (const s of subjects) {
    if (Array.isArray(s.units)) {
      const unitDups = findDuplicates(
        s.units.filter((u) => u.status !== 'retired'),
        (u) => normalizeKey(u.title),
        (u) => ({ id: String(u._id), title: u.title })
      );
      if (unitDups.length) {
        duplicateReport.syllabusItems.push({
          subjectId: String(s._id),
          name: s.name,
          kind: 'units',
          duplicates: unitDups,
        });
      }
      for (const u of s.units) {
        if (u.status === 'retired' || !Array.isArray(u.topics)) continue;
        const topicDups = findDuplicates(
          u.topics.filter((t) => t.status !== 'retired'),
          (t) => normalizeKey(t.name),
          (t) => ({ id: String(t._id), name: t.name })
        );
        if (topicDups.length) {
          duplicateReport.syllabusItems.push({
            subjectId: String(s._id),
            name: s.name,
            unitId: String(u._id),
            unitTitle: u.title,
            kind: 'topics',
            duplicates: topicDups,
          });
        }
      }
    }
    if (Array.isArray(s.topics) && s.topics.length) {
      const legacyTopicDups = findDuplicates(
        s.topics,
        (t) => normalizeKey(t.name),
        (t) => ({ id: String(t._id), name: t.name })
      );
      if (legacyTopicDups.length) {
        duplicateReport.syllabusItems.push({
          subjectId: String(s._id),
          name: s.name,
          kind: 'legacy_topics',
          duplicates: legacyTopicDups,
        });
      }
    }
  }

  const hasDuplicates =
    duplicateReport.courses.length > 0 ||
    duplicateReport.subjects.length > 0 ||
    duplicateReport.batches.length > 0 ||
    duplicateReport.syllabusItems.length > 0;

  if (hasDuplicates) {
    logger.error('[migrate] Case-insensitive duplicates detected. Stopping without deleting or modifying records:');
    logger.error(JSON.stringify(duplicateReport, null, 2));
    return { ok: false, stoppedForDuplicates: true, duplicates: duplicateReport };
  }

  let coursesNormalized = 0;
  for (const c of courses) {
    const nextName = normalizeDisplayName(c.name);
    const nextStream = normalizeDisplayName(c.stream || '');
    if (nextName !== c.name || nextStream !== (c.stream || '')) {
      await coursesCol.updateOne(
        { _id: c._id },
        { $set: { name: nextName, stream: nextStream } }
      );
      coursesNormalized += 1;
    }
  }

  let batchesNormalized = 0;
  for (const b of batches) {
    const nextName = normalizeDisplayName(b.name);
    if (nextName !== b.name) {
      await batchesCol.updateOne({ _id: b._id }, { $set: { name: nextName } });
      batchesNormalized += 1;
    }
  }

  let subjectsMigrated = 0;
  let subjectsNormalized = 0;
  let topicsMoved = 0;

  for (const s of subjects) {
    const setOps = {};
    const unsetOps = {};

    const nextName = normalizeDisplayName(s.name);
    if (nextName !== s.name) {
      setOps.name = nextName;
      subjectsNormalized += 1;
    }

    const hasLegacyTopicsField = Object.prototype.hasOwnProperty.call(s, 'topics');
    const legacyTopics = Array.isArray(s.topics) ? s.topics : [];
    const currentUnits = Array.isArray(s.units) ? s.units : [];

    if (hasLegacyTopicsField) {
      if (legacyTopics.length > 0) {
        const sortedLegacy = [...legacyTopics].sort(
          (a, b) => (a.order ?? 0) - (b.order ?? 0)
        );
        const migratedTopics = sortedLegacy.map((t, idx) => ({
          _id: t._id || new mongoose.Types.ObjectId(),
          name: normalizeDisplayName(t.name),
          order: idx,
          estimatedClasses: 1,
          status: 'active',
        }));

        // Preserve any already-created General unit without duplicating topic IDs.
        const existingGeneralIdx = currentUnits.findIndex(
          (u) => normalizeKey(u.title) === 'general'
        );
        if (existingGeneralIdx >= 0) {
          const existingIds = new Set(
            (currentUnits[existingGeneralIdx].topics || []).map((t) => String(t._id))
          );
          const mergedTopics = [...(currentUnits[existingGeneralIdx].topics || [])];
          for (const mt of migratedTopics) {
            if (!existingIds.has(String(mt._id))) {
              mergedTopics.push(mt);
              topicsMoved += 1;
            }
          }
          const nextUnits = currentUnits.map((u, idx) =>
            idx === existingGeneralIdx ? { ...u, topics: mergedTopics } : u
          );
          setOps.units = nextUnits;
        } else {
          setOps.units = [
            ...currentUnits,
            {
              _id: new mongoose.Types.ObjectId(),
              title: 'General',
              order: currentUnits.length,
              status: 'active',
              topics: migratedTopics,
            },
          ];
          topicsMoved += migratedTopics.length;
        }
        subjectsMigrated += 1;
      } else if (!Array.isArray(s.units)) {
        setOps.units = [];
      }
      unsetOps.topics = '';
    } else if (!Array.isArray(s.units)) {
      setOps.units = [];
    }

    if (!s.syllabus) {
      setOps.syllabus = {
        file: null,
        version: 0,
        uploadedAt: null,
        uploadedBy: null,
      };
    }

    if (typeof s.revision !== 'number') {
      setOps.revision = 0;
    }

    const updateDoc = {};
    if (Object.keys(setOps).length) updateDoc.$set = setOps;
    if (Object.keys(unsetOps).length) updateDoc.$unset = unsetOps;

    if (Object.keys(updateDoc).length) {
      await subjectsCol.updateOne({ _id: s._id }, updateDoc);
    }
  }

  const collation = { locale: 'en', strength: 2 };
  const indexes = {
    courses: await rebuildCollatedUniqueIndex(Course, { name: 1, stream: 1 }, { collation }),
    subjects: await rebuildCollatedUniqueIndex(Subject, { courseId: 1, name: 1 }, { collation }),
    batches: await rebuildCollatedUniqueIndex(
      Batch,
      { courseId: 1, name: 1, academicYear: 1 },
      { collation }
    ),
  };

  const summary = {
    ok: true,
    stoppedForDuplicates: false,
    coursesChecked: courses.length,
    coursesNormalized,
    subjectsChecked: subjects.length,
    subjectsNormalized,
    subjectsMigrated,
    topicsMoved,
    batchesChecked: batches.length,
    batchesNormalized,
    indexes,
  };
  logger.log('[migrate] Syllabus v2 migration completed:', JSON.stringify(summary, null, 2));
  return summary;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  (async () => {
    const env = getEnv();
    await connectDB(env.MONGODB_URI);
    try {
      const result = await runSyllabusV2Migration();
      if (!result.ok) {
        process.exitCode = 1;
      }
    } finally {
      await disconnectDB();
    }
  })().catch((err) => {
    console.error('[migrate] Failed:', err.message);
    process.exit(1);
  });
}
