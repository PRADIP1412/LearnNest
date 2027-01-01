import mongoose from 'mongoose';
import { Attempt } from '../models/Attempt.js';
import { Batch } from '../models/Batch.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Material } from '../models/Material.js';
import { RevisionItem } from '../models/RevisionItem.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { computeCaughtUpLectureIds } from './recordings.service.js';
import { syncStudentRevisionItems } from './revision.service.js';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

/**
 * Student-only chapter-wise learning path (FE6).
 * - Chapter = non-retired syllabus unit (ignores retired units/topics and `subject.draft`).
 * - Uses ONLY the student's current ACTIVE enrollment (Addition #6).
 * - Calls `syncStudentRevisionItems` before reading revision status (Addition #8).
 * - Step 1 is labelled "Class coverage" (NOT student attendance) (Addition #9).
 * - Notes are informational links only and NEVER counted in progress %.
 * - Practice includes ONLY online tests (`test`, `daily`, `dpp`) of the student's batch & subject,
 *   ignoring offline exams, revision quizzes, drafts, tests not yet open, and voided questions.
 *   Applies only if student has a submitted attempt OR an open test they can still start;
 *   complete after 1 submitted attempt (Addition #7).
 * - Steps with no content are omitted (`applicable: false`), never counted as 0. No locking.
 */
export async function getSubjectLearningPath({ actor, subjectId }) {
  if (actor.role !== 'student') {
    throw new AppError('Chapter learning paths are available to students only.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const now = getNow();
  // Addition #6: current active enrollment ONLY!
  const enrollment = await Enrollment.findOne({
    studentId: actor._id,
    status: 'active',
  })
    .select('batchId subjectIds academicYear')
    .lean();

  if (!enrollment || !enrollmentTakesSubject(enrollment, subjectId)) {
    throw new AppError('You are not actively enrolled in this subject.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const batch = await Batch.findById(enrollment.batchId)
    .select('name courseId teaching previouslyCovered status')
    .lean();
  if (!batch) {
    throw new AppError('Active batch not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const subject = await Subject.findById(subjectId)
    .select('name courseId status units') // draft is select:false and never read!
    .lean();
  if (!subject || String(subject.courseId) !== String(batch.courseId)) {
    throw new AppError('Subject not found for your current batch.', {
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  }

  // Addition #8: sync revision items BEFORE reading revision status.
  await syncStudentRevisionItems(actor._id, now);

  const activeUnits = (subject.units || [])
    .filter((u) => u.status !== 'retired')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const sId = new mongoose.Types.ObjectId(subjectId);
  const bId = batch._id;

  const [lectures, materials, tests, revisionItems] = await Promise.all([
    Lecture.find({
      subjectId: sId,
      hidden: { $ne: true },
      status: { $ne: 'cancelled' },
      $or: [{ batchId: bId }, { sharedBatchIds: bId }],
    })
      .select('kind title date coverageLogged topics topicIds recordingParts')
      .lean(),
    Material.find({
      batchIds: bId,
      subjectId: sId,
      hidden: { $ne: true },
    })
      .select('_id title kind unitId topicId createdDate')
      .sort({ createdAt: -1 })
      .lean(),
    // Addition #7: published online tests ONLY for student's batch & subject, already opened (opensAt <= now).
    Test.find({
      batchIds: bId,
      subjectId: sId,
      published: true,
      kind: { $in: ['test', 'daily', 'dpp'] },
      opensAt: { $lte: now },
    })
      .select('_id title kind opensAt closesAt items')
      .lean(),
    RevisionItem.find({
      studentId: actor._id,
      subjectId: sId,
    })
      .select('topicId mastered nextRevisionAt level wrongCount doubtCount')
      .lean(),
  ]);

  // Fetch attempts for these eligible published tests in a single query.
  const testIds = tests.map((t) => t._id);
  const [attempts, caughtUpLecIds] = await Promise.all([
    testIds.length
      ? Attempt.find({ studentId: actor._id, testId: { $in: testIds } })
          .select('testId status submittedAt')
          .lean()
      : [],
    computeCaughtUpLectureIds(actor._id, lectures),
  ]);

  const attemptByTest = new Map(attempts.map((a) => [String(a.testId), a]));

  // Gather question -> topicId mappings for non-voided items in eligible tests.
  // (We read Question.topicId only — NEVER text, correct, or explanation!)
  const nonVoidedQIds = [
    ...new Set(
      tests.flatMap((t) =>
        (t.items || []).filter((it) => !it.voided).map((it) => String(it.questionId))
      )
    ),
  ];
  const { Question } = await import('../models/Question.js');
  const qDocs = nonVoidedQIds.length
    ? await Question.find({
        _id: { $in: nonVoidedQIds.map((id) => new mongoose.Types.ObjectId(id)) },
        approved: true,
      })
        .select('_id topicId')
        .lean()
    : [];
  const questionTopicMap = new Map(qDocs.map((q) => [String(q._id), String(q.topicId)]));

  // Compute class coverage per topic (reuses syllabus sync rule: completed > partial > pending).
  const topicCoverage = new Map(); // topicId -> 'completed' | 'partial'
  for (const pc of batch.previouslyCovered || []) {
    if (String(pc.subjectId) === String(subjectId)) {
      topicCoverage.set(String(pc.topicId), 'completed');
    }
  }
  for (const lec of lectures) {
    if (lec.kind === 'video' || !lec.coverageLogged) continue;
    for (const tp of lec.topics || []) {
      const tid = String(tp.topicId);
      if (tp.status === 'completed') {
        topicCoverage.set(tid, 'completed');
      } else if (tp.status === 'partial' && topicCoverage.get(tid) !== 'completed') {
        topicCoverage.set(tid, 'partial');
      }
    }
  }

  const revByTopic = new Map(revisionItems.map((r) => [String(r.topicId), r]));

  let totalSubjectSteps = 0;
  let completedSubjectSteps = 0;

  const chapters = activeUnits.map((unit) => {
    const unitIdStr = String(unit._id);
    const activeTopics = (unit.topics || [])
      .filter((t) => t.status !== 'retired')
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const activeTopicIds = new Set(activeTopics.map((t) => String(t._id)));

    // 1. Class coverage (NOT student attendance!)
    let classCoverage = null;
    if (activeTopics.length > 0) {
      let done = 0;
      let partial = 0;
      for (const tp of activeTopics) {
        const st = topicCoverage.get(String(tp._id));
        if (st === 'completed') done += 1;
        else if (st === 'partial') partial += 1;
      }
      const status =
        done === activeTopics.length
          ? 'completed'
          : done > 0 || partial > 0
            ? 'in_progress'
            : 'not_started';
      classCoverage = {
        label: 'Class coverage',
        applicable: true,
        status,
        completedCount: done,
        partialCount: partial,
        totalCount: activeTopics.length,
      };
    }

    // 2. Notes & Unit PDF (informational ONLY — never counted in progress %!)
    const unitMaterials = materials.filter(
      (m) =>
        (m.unitId && String(m.unitId) === unitIdStr) ||
        (m.topicId && activeTopicIds.has(String(m.topicId)))
    );
    const hasUnitPdf = Boolean(unit.file?.publicId);
    const notes = {
      label: 'Notes & materials',
      countedInProgress: false,
      hasUnitPdf,
      unitPdfName: unit.file?.name || '',
      items: unitMaterials.map((m) => ({
        id: String(m._id),
        title: m.title,
        kind: m.kind,
        createdDate: m.createdDate,
      })),
    };

    // 3. Recordings (non-hidden, linked to any active topic in unit)
    const unitRecs = lectures.filter((lec) => {
      if (!(lec.recordingParts || []).length) return false;
      const tids =
        lec.kind === 'video'
          ? (lec.topicIds || []).map(String)
          : (lec.topics || []).map((t) => String(t.topicId));
      return tids.some((tid) => activeTopicIds.has(tid));
    });
    let recordings = null;
    if (unitRecs.length > 0) {
      const watchedCount = unitRecs.filter((r) => caughtUpLecIds.has(String(r._id))).length;
      recordings = {
        label: 'Recordings',
        applicable: true,
        status:
          watchedCount === unitRecs.length
            ? 'completed'
            : watchedCount > 0
              ? 'in_progress'
              : 'not_started',
        completedCount: watchedCount,
        totalCount: unitRecs.length,
        items: unitRecs.map((r) => ({
          id: String(r._id),
          title: r.title || `${subject.name} — ${r.date}`,
          date: r.date,
          watched: caughtUpLecIds.has(String(r._id)),
        })),
      };
    }

    // 4. Practice (Addition #7: batch+subject online tests, non-voided approved questions, already opened;
    //    applies ONLY if student has a submitted attempt OR an open test they can still start;
    //    complete after 1 submitted attempt.)
    const unitTests = tests.filter((t) => {
      const hasTopicItem = (t.items || []).some((it) => {
        if (it.voided) return false;
        const qTopic = questionTopicMap.get(String(it.questionId));
        return qTopic && activeTopicIds.has(qTopic);
      });
      if (!hasTopicItem) return false;
      const att = attemptByTest.get(String(t._id));
      const isSubmitted = att && (att.status === 'submitted' || att.status === 'auto_submitted');
      const isOpenCanStart = new Date(t.closesAt).getTime() > now.getTime() && !isSubmitted;
      return isSubmitted || isOpenCanStart;
    });
    let practice = null;
    if (unitTests.length > 0) {
      const submittedCount = unitTests.filter((t) => {
        const att = attemptByTest.get(String(t._id));
        return att && (att.status === 'submitted' || att.status === 'auto_submitted');
      }).length;
      practice = {
        label: 'Practice tests',
        applicable: true,
        status: submittedCount >= 1 ? 'completed' : 'not_started',
        submittedCount,
        totalCount: unitTests.length,
        items: unitTests.map((t) => {
          const att = attemptByTest.get(String(t._id));
          const isSubmitted = att && (att.status === 'submitted' || att.status === 'auto_submitted');
          const isOpen = new Date(t.closesAt).getTime() > now.getTime();
          return {
            id: String(t._id),
            title: t.title,
            kind: t.kind,
            isOpen,
            submitted: Boolean(isSubmitted),
            closesAt: t.closesAt,
          };
        }),
      };
    }

    // 5. Revision status (after syncStudentRevisionItems)
    const unitRevItems = activeTopics
      .map((tp) => revByTopic.get(String(tp._id)))
      .filter(Boolean);
    let revision = null;
    if (unitRevItems.length > 0) {
      const masteredCount = unitRevItems.filter((r) => r.mastered).length;
      const dueCount = unitRevItems.filter(
        (r) => !r.mastered && r.nextRevisionAt && new Date(r.nextRevisionAt).getTime() <= now.getTime()
      ).length;
      revision = {
        label: 'Revision status',
        applicable: true,
        status:
          masteredCount === unitRevItems.length
            ? 'completed'
            : dueCount > 0
              ? 'due'
              : 'in_progress',
        masteredCount,
        dueCount,
        totalCount: unitRevItems.length,
      };
    }

    const applicableSteps = [classCoverage, recordings, practice, revision].filter(Boolean);
    const completedSteps = applicableSteps.filter((st) => st.status === 'completed').length;
    totalSubjectSteps += applicableSteps.length;
    completedSubjectSteps += completedSteps;

    return {
      unitId: unitIdStr,
      title: unit.title,
      order: unit.order ?? 0,
      topicCount: activeTopics.length,
      progressPercent:
        applicableSteps.length > 0
          ? Math.round((completedSteps / applicableSteps.length) * 100)
          : null,
      completedSteps,
      totalSteps: applicableSteps.length,
      classCoverage,
      notes,
      recordings,
      practice,
      revision,
    };
  });

  return {
    subjectId: String(subject._id),
    subjectName: subject.name,
    batchId: String(batch._id),
    batchName: batch.name,
    academicYear: enrollment.academicYear,
    progressPercent:
      totalSubjectSteps > 0
        ? Math.round((completedSubjectSteps / totalSubjectSteps) * 100)
        : null,
    completedSteps: completedSubjectSteps,
    totalSteps: totalSubjectSteps,
    chapters,
  };
}
