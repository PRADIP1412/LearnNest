import { Batch } from '../models/Batch.js';
import { Event } from '../models/Event.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import {
  addDaysIST,
  getISTDayOfWeek,
  getNow,
  getTodayIST,
  istMinutesToUTC,
} from '../utils/clock.js';
import {
  ensureLecturesForBatch,
  findBlockingEventForDate,
} from './schedule.service.js';

/**
 * Calculates dynamic syllabus progress & forecast for a batch's subjects.
 *
 * Rules honored:
 * - Progress is calculated dynamically, never stored.
 * - Uses per-batch `generatedThrough` watermark so reading progress never rescans the full year.
 * - Topic status: completed > partial > pending (retired excluded from active denominator).
 * - Forecast counts each (slotId, date) at most once (even if both blocking event AND cancelled).
 * - Only real extra classes (`isExtra: true`, unlogged, non-cancelled, startAt > now) add slots.
 * - Target date defaults to batch.endDate; if neither exists, status is "no_target".
 * - Coverage notes are stripped for students and parents (staff only).
 * - Missed-topic lists are NOT included (deferred to Section 4 with attendance).
 */
export async function computeBatchProgress({ batchId, allowedSubjectIds = null, isStaff = false }) {
  const now = getNow();
  const todayIST = getTodayIST();

  // Only generates missing days up to today (watermark-gated!).
  await ensureLecturesForBatch(batchId, todayIST);

  const batch = await Batch.findById(batchId)
    .select(
      '_id name academicYear courseId startDate endDate status teaching slots previouslyCovered subjectTargets generatedThrough'
    )
    .lean();
  if (!batch) return null;

  const assignedSubjectIds = (batch.teaching || []).map((t) => String(t.subjectId));
  const targetSubjectIds = allowedSubjectIds
    ? assignedSubjectIds.filter((sid) => allowedSubjectIds.has(sid))
    : assignedSubjectIds;

  if (!targetSubjectIds.length) {
    return {
      batchId: String(batch._id),
      batchName: batch.name,
      academicYear: batch.academicYear,
      subjects: [],
      asOfDate: todayIST,
    };
  }

  const targetMap = new Map(
    (batch.subjectTargets || []).map((st) => [String(st.subjectId), st.targetDate])
  );

  // Determine max forecast horizon needed across subjects.
  let maxTargetDate = null;
  for (const sid of targetSubjectIds) {
    const td = targetMap.get(sid) || batch.endDate || null;
    if (td && (!maxTargetDate || td > maxTargetDate)) {
      maxTargetDate = td;
    }
  }

  const teacherIdsForBatch = [
    ...new Set((batch.teaching || []).map((t) => String(t.teacherId))),
  ];
  const teachingTeacherMap = new Map(
    (batch.teaching || []).map((t) => [String(t.subjectId), String(t.teacherId)])
  );

  const [subjects, allLectures, blockingEvents, approvedLeaves] = await Promise.all([
    Subject.find({ _id: { $in: targetSubjectIds } })
      .select('_id name status units syllabus.version')
      .lean(),
    Lecture.find({
      batchId: batch._id,
      kind: { $ne: 'video' },
      subjectId: { $in: targetSubjectIds },
    })
      .select(
        '_id subjectId teacherId substituteTeacherId slotId isExtra date startMin endMin startAt endAt status coverageLogged topics noNewTopic noNewTopicKind coverageNote cancelRequest'
      )
      .sort({ date: -1, startMin: -1 })
      .lean(),
    maxTargetDate
      ? Event.find({
          blocksClasses: true,
          fromDate: { $lte: maxTargetDate },
          toDate: { $gte: todayIST },
          $or: [{ batchIds: { $size: 0 } }, { batchIds: batch._id }],
        })
          .select('_id title blocksClasses fromDate toDate batchIds')
          .lean()
      : [],
    maxTargetDate && teacherIdsForBatch.length
      ? TeacherLeave.find({
          status: 'approved',
          fromDate: { $lte: maxTargetDate },
          toDate: { $gte: todayIST },
        })
          .select('teacherId fromDate toDate')
          .lean()
      : [],
  ]);

  const isOnApprovedLeave = (tid, date) =>
    Boolean(
      tid &&
        approvedLeaves.some(
          (lv) =>
            String(lv.teacherId) === String(tid) &&
            lv.fromDate <= date &&
            date <= lv.toDate
        )
    );

  const subjectReports = subjects.map((subject) => {
    const sid = String(subject._id);
    const subjectLectures = allLectures.filter((l) => String(l.subjectId) === sid);
    const prevCoveredForSubject = (batch.previouslyCovered || []).filter(
      (pc) => String(pc.subjectId) === sid
    );

    // 1. Build topic status map from valid non-cancelled logged lectures + previouslyCovered.
    const topicStats = new Map(); // topicId -> { hasCompleted, partialCount, loggedCount, sources }
    const ensureStat = (tid) => {
      const key = String(tid);
      if (!topicStats.has(key)) {
        topicStats.set(key, {
          hasCompleted: false,
          partialCount: 0,
          previouslyCovered: false,
          lastDate: null,
        });
      }
      return topicStats.get(key);
    };

    for (const pc of prevCoveredForSubject) {
      const stat = ensureStat(pc.topicId);
      stat.hasCompleted = true;
      stat.previouslyCovered = true;
      if (pc.coveredBefore && (!stat.lastDate || pc.coveredBefore > stat.lastDate)) {
        stat.lastDate = pc.coveredBefore;
      }
    }

    const validLoggedLectures = subjectLectures.filter(
      (l) => l.status !== 'cancelled' && l.coverageLogged && new Date(l.startAt) <= now
    );

    for (const lec of validLoggedLectures) {
      for (const t of lec.topics || []) {
        const stat = ensureStat(t.topicId);
        if (t.status === 'completed') {
          stat.hasCompleted = true;
        } else if (t.status === 'partial') {
          stat.partialCount += 1;
        }
        if (!stat.lastDate || lec.date > stat.lastDate) {
          stat.lastDate = lec.date;
        }
      }
    }

    // 2. Unmarked past non-cancelled lectures ("not logged").
    const unloggedLectures = subjectLectures
      .filter(
        (l) =>
          l.status !== 'cancelled' &&
          !l.coverageLogged &&
          new Date(l.endAt) < now
      )
      .map((l) => ({
        id: String(l._id),
        date: l.date,
        startMin: l.startMin,
        endMin: l.endMin,
        isExtra: Boolean(l.isExtra),
        cancelRequestStatus: l.cancelRequest?.status || null,
      }));

    // 3. Build unit/topic statuses and remaining classes `R`.
    let activeTopicCount = 0;
    let completedTopicCount = 0;
    let partialTopicCount = 0;
    let pendingTopicCount = 0;
    let totalEstimatedClasses = 0;
    let remainingClasses = 0;
    const retiredCovered = [];

    const unitProgress = [...(subject.units || [])]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((unit) => {
        const isUnitRetired = unit.status === 'retired';
        const topicsOut = [];

        for (const topic of [...(unit.topics || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
          const tid = String(topic._id);
          const stat = topicStats.get(tid);
          const est = Math.max(1, Math.min(100, topic.estimatedClasses ?? 1));
          const computedStatus = stat?.hasCompleted
            ? 'completed'
            : (stat?.partialCount ?? 0) > 0
              ? 'partial'
              : 'pending';

          if (isUnitRetired || topic.status === 'retired') {
            if (computedStatus !== 'pending') {
              retiredCovered.push({
                unitTitle: unit.title,
                topicId: tid,
                name: topic.name,
                status: computedStatus,
                lastDate: stat?.lastDate || null,
              });
            }
            continue;
          }

          activeTopicCount += 1;
          totalEstimatedClasses += est;

          let rem = 0;
          if (computedStatus === 'completed') {
            completedTopicCount += 1;
            rem = 0;
          } else if (computedStatus === 'partial') {
            partialTopicCount += 1;
            // Always at least 1 remaining class for a partial topic!
            rem = Math.max(1, est - (stat?.partialCount ?? 0));
          } else {
            pendingTopicCount += 1;
            rem = est;
          }
          remainingClasses += rem;

          topicsOut.push({
            _id: tid,
            name: topic.name,
            estimatedClasses: est,
            remainingClasses: rem,
            status: computedStatus,
            previouslyCovered: Boolean(stat?.previouslyCovered),
            lastDate: stat?.lastDate || null,
          });
        }

        if (isUnitRetired || topicsOut.length === 0) return null;

        const uDone = topicsOut.filter((t) => t.status === 'completed').length;
        return {
          _id: String(unit._id),
          title: unit.title,
          completedTopics: uDone,
          totalTopics: topicsOut.length,
          topics: topicsOut,
        };
      })
      .filter(Boolean);

    const progressPercent =
      activeTopicCount > 0 ? Math.round((completedTopicCount / activeTopicCount) * 100) : 0;

    // 4. Forecast calculation (each slot counted AT MOST once, even if both blocking event & cancelled!).
    const targetDate = targetMap.get(sid) || batch.endDate || null;
    const targetSource = targetMap.has(sid)
      ? 'subject'
      : batch.endDate
        ? 'batch_end'
        : 'none';

    const subjectSlots = (batch.slots || []).filter(
      (s) => String(s.subjectId) === sid
    );

    const cancelledSlotKeys = new Set();
    const loggedSlotKeys = new Set();
    const subTeacherBySlotKey = new Map();
    for (const lec of subjectLectures) {
      if (lec.slotId) {
        const key = `${String(lec.slotId)}:${lec.date}`;
        if (lec.status === 'cancelled') cancelledSlotKeys.add(key);
        if (lec.coverageLogged) loggedSlotKeys.add(key);
        if (lec.substituteTeacherId) subTeacherBySlotKey.set(key, String(lec.substituteTeacherId));
      }
    }

    let forecast;
    if (activeTopicCount > 0 && remainingClasses === 0) {
      forecast = {
        status: 'completed',
        label: 'Completed',
        targetDate,
        targetSource,
        remainingClasses: 0,
        availableSlots: 0,
        needsCoverCount: 0,
        extraClassesNeeded: 0,
        projectedFinishDate: todayIST,
      };
    } else if (!targetDate) {
      forecast = {
        status: 'no_target',
        label: 'No target',
        targetDate: null,
        targetSource: 'none',
        remainingClasses,
        availableSlots: 0,
        needsCoverCount: 0,
        extraClassesNeeded: 0,
        projectedFinishDate: null,
      };
    } else if (targetDate < todayIST) {
      forecast = {
        status: 'at_risk',
        label: `At risk (target passed, ${remainingClasses} classes left)`,
        targetDate,
        targetSource,
        remainingClasses,
        availableSlots: 0,
        needsCoverCount: 0,
        extraClassesNeeded: remainingClasses,
        projectedFinishDate: null,
      };
    } else {
      // Collect real extra scheduled future/unlogged lectures within [todayIST, targetDate].
      const extraByDate = new Map();
      let needsCoverCount = 0;
      for (const lec of subjectLectures) {
        if (!lec.isExtra) continue;
        if (lec.status === 'cancelled' || lec.coverageLogged) continue;
        if (lec.date < todayIST || lec.date > targetDate) continue;
        if (new Date(lec.startAt) <= now) continue;
        const actualTeacher = lec.substituteTeacherId || lec.teacherId;
        if (isOnApprovedLeave(actualTeacher, lec.date)) {
          needsCoverCount += 1;
          continue;
        }
        extraByDate.set(lec.date, (extraByDate.get(lec.date) || 0) + 1);
      }

      const seenSlotInstances = new Set();
      let availableSlots = 0;
      let projectedFinishDate = null;

      let cursor = todayIST;
      for (let guard = 0; cursor <= targetDate && guard < 400; guard += 1) {
        const dow = getISTDayOfWeek(cursor);
        const blockingEv = findBlockingEventForDate(blockingEvents, batch._id, cursor);
        let dayCount = 0;

        for (const slot of subjectSlots) {
          if (slot.day !== dow) continue;
          if (cursor < slot.validFrom) continue;
          if (slot.validTo && cursor > slot.validTo) continue;

          const instanceKey = `${String(slot._id)}:${cursor}`;
          // Deduplicate strictly: a slot instance can NEVER be counted or subtracted twice!
          if (seenSlotInstances.has(instanceKey)) continue;
          seenSlotInstances.add(instanceKey);

          // Skip today's slots that already started or are already logged.
          if (loggedSlotKeys.has(instanceKey)) continue;
          if (cursor === todayIST && istMinutesToUTC(cursor, slot.startMin) <= now) continue;

          // If blocked by event OR manually cancelled (or BOTH), skip exactly ONCE.
          if (blockingEv || cancelledSlotKeys.has(instanceKey)) continue;

          // Addition #6: classes needing cover (actual teacher on approved leave, including ungenerated slots!)
          // do NOT count as available slots!
          const actualTeacher =
            subTeacherBySlotKey.get(instanceKey) || teachingTeacherMap.get(sid);
          if (isOnApprovedLeave(actualTeacher, cursor)) {
            needsCoverCount += 1;
            continue;
          }

          dayCount += 1;
        }

        // Only real extra classes add slots!
        dayCount += extraByDate.get(cursor) || 0;

        if (dayCount > 0) {
          availableSlots += dayCount;
          if (!projectedFinishDate && availableSlots >= remainingClasses) {
            projectedFinishDate = cursor;
          }
        }

        cursor = addDaysIST(cursor, 1);
      }

      if (availableSlots === 0 && remainingClasses > 0) {
        forecast = {
          status: 'no_schedule',
          label: 'No schedule',
          targetDate,
          targetSource,
          remainingClasses,
          availableSlots: 0,
          needsCoverCount,
          extraClassesNeeded: remainingClasses,
          projectedFinishDate: null,
        };
      } else if (availableSlots >= remainingClasses) {
        forecast = {
          status: 'on_track',
          label: 'On track',
          targetDate,
          targetSource,
          remainingClasses,
          availableSlots,
          needsCoverCount,
          extraClassesNeeded: 0,
          projectedFinishDate,
        };
      } else {
        const needed = remainingClasses - availableSlots;
        forecast = {
          status: 'at_risk',
          label: `At risk (need ${needed} extra ${needed === 1 ? 'class' : 'classes'})`,
          targetDate,
          targetSource,
          remainingClasses,
          availableSlots,
          needsCoverCount,
          extraClassesNeeded: needed,
          projectedFinishDate: null,
        };
      }
    }

    // Recent logged sessions (strip coverageNote for students/parents!).
    const recentLogs = validLoggedLectures.slice(0, 5).map((l) => ({
      id: String(l._id),
      date: l.date,
      noNewTopic: Boolean(l.noNewTopic),
      noNewTopicKind: l.noNewTopicKind || null,
      topicsCount: (l.topics || []).length,
      ...(isStaff ? { coverageNote: l.coverageNote || '' } : {}),
    }));

    return {
      subjectId: sid,
      subjectName: subject.name,
      syllabusVersion: subject.syllabus?.version ?? 0,
      activeTopicCount,
      completedTopicCount,
      partialTopicCount,
      pendingTopicCount,
      totalEstimatedClasses,
      remainingClasses,
      progressPercent,
      notLoggedCount: unloggedLectures.length,
      unloggedLectures: isStaff ? unloggedLectures : [],
      units: unitProgress,
      retiredCovered,
      forecast,
      recentLogs,
    };
  });

  return {
    batchId: String(batch._id),
    batchName: batch.name,
    academicYear: batch.academicYear,
    batchEndDate: batch.endDate || null,
    asOfDate: todayIST,
    subjects: subjectReports,
  };
}
