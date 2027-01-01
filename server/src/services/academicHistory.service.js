import mongoose from 'mongoose';
import { Attempt } from '../models/Attempt.js';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Course } from '../models/Course.js';
import { Enrollment } from '../models/Enrollment.js';
import { Lecture } from '../models/Lecture.js';
import { Subject } from '../models/Subject.js';
import { Test } from '../models/Test.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { getNow } from '../utils/clock.js';
import { toISTDateString } from '../utils/date.js';
import { assignCompetitionRanks, computeStudentStreaksPure } from './performance.service.js';
import { getEffectiveMaxMarks, toCents } from './tests.service.js';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function isTestClosedForHistory(test, now) {
  if (!test?.published) return false;
  if (test.kind === 'offline') return true;
  return Boolean(test.closesAt && new Date(test.closesAt) <= now);
}

function getWorkDateIST(test) {
  if (test.date) return test.date;
  if (test.opensAt) return toISTDateString(test.opensAt);
  return toISTDateString(test.createdAt || getNow());
}

/**
 * Academic History (B3) across years & batch transfers.
 * Access rules:
 * - Admin: full history for any student.
 * - Student: strictly own history (`id === 'me'` or own `_id`), NEVER remarks.
 * - Parent: strictly linked children via `studentProfile.parentIds` ONLY (Correction #1),
 *           visibleToParent remarks ONLY.
 * - Teacher: strictly students currently actively enrolled in a batch they actively teach,
 *            and strictly ONLY the subjects they currently teach that student (Correction #4).
 *            Zero fee/concession/document/consent fields ever returned.
 */
export async function getStudentAcademicHistory({ actor, targetUserId }) {
  const now = getNow();
  const isMe = String(targetUserId) === 'me';
  let resolvedId = isMe ? String(actor._id) : String(targetUserId);

  if (!mongoose.Types.ObjectId.isValid(resolvedId)) {
    throw new AppError('Invalid user ID format.', { statusCode: 400, code: 'INVALID_ID' });
  }

  if (actor.role === 'student') {
    if (resolvedId !== String(actor._id)) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  } else if (actor.role === 'parent') {
    if (isMe) {
      throw new AppError('Please select a child account.', { statusCode: 400, code: 'VALIDATION_ERROR' });
    }
    // Correction #1: studentProfile.parentIds is the ONLY link.
    const isLinked = await User.exists({
      _id: resolvedId,
      role: 'student',
      'studentProfile.parentIds': actor._id,
    });
    if (!isLinked) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  } else if (actor.role !== 'admin' && actor.role !== 'teacher') {
    throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
  }

  const studentSelect =
    actor.role === 'student'
      ? 'name username status studentProfile.admissionNo'
      : 'name username status studentProfile.admissionNo studentProfile.remarks';

  const student = await User.findOne({ _id: resolvedId, role: 'student' })
    .select(studentSelect)
    .lean();

  if (!student) {
    throw new AppError('Student not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const allEnrollments = await Enrollment.find({ studentId: student._id })
    .sort({ from: -1, createdAt: -1 })
    .lean();

  let teacherAllowedSubjectIds = null; // Set<string> when actor.role === 'teacher'
  let visibleEnrollments = allEnrollments;

  if (actor.role === 'teacher') {
    const activeEnrollments = allEnrollments.filter((e) => e.status === 'active');
    if (!activeEnrollments.length) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
    const activeBatchIds = activeEnrollments.map((e) => e.batchId);
    const teacherActiveBatches = await Batch.find({
      _id: { $in: activeBatchIds },
      status: 'active',
      'teaching.teacherId': actor._id,
    })
      .select('_id teaching')
      .lean();

    if (!teacherActiveBatches.length) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }

    const taughtSubjectIds = new Set();
    const matchedEnrIds = new Set();
    for (const batch of teacherActiveBatches) {
      const enr = activeEnrollments.find((e) => String(e.batchId) === String(batch._id));
      if (!enr) continue;
      let anyForBatch = false;
      for (const t of batch.teaching || []) {
        if (String(t.teacherId) === String(actor._id) && enrollmentTakesSubject(enr, t.subjectId)) {
          taughtSubjectIds.add(String(t.subjectId));
          anyForBatch = true;
        }
      }
      if (anyForBatch) matchedEnrIds.add(String(enr._id));
    }

    if (taughtSubjectIds.size === 0) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }

    teacherAllowedSubjectIds = taughtSubjectIds;
    visibleEnrollments = activeEnrollments.filter((e) => matchedEnrIds.has(String(e._id)));
  }

  const batchIds = [...new Set(visibleEnrollments.map((e) => String(e.batchId)))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );

  // Build attendance filter (scoped strictly to teacherAllowedSubjectIds for teachers!)
  const attQuery = { studentId: student._id, confirmed: true };
  if (teacherAllowedSubjectIds) {
    attQuery.subjectId = {
      $in: [...teacherAllowedSubjectIds].map((id) => new mongoose.Types.ObjectId(id)),
    };
  }

  const testQuery = { batchIds: { $in: batchIds }, published: true };
  if (teacherAllowedSubjectIds) {
    testQuery.subjectId = {
      $in: [...teacherAllowedSubjectIds].map((id) => new mongoose.Types.ObjectId(id)),
    };
  }

  const [batches, subjects, attRows, publishedTests, allAttempts] = await Promise.all([
    batchIds.length
      ? Batch.find({ _id: { $in: batchIds } }).select('_id name academicYear courseId status').lean()
      : [],
    Subject.find({}).select('_id name courseId').lean(),
    Attendance.find(attQuery).select('lectureId batchId subjectId date status').lean(),
    batchIds.length ? Test.find(testQuery).sort({ opensAt: -1, createdAt: -1 }).lean() : [],
    Attempt.find({ studentId: student._id }).lean(),
  ]);

  const courseIds = [...new Set(batches.map((b) => String(b.courseId)).filter(Boolean))];
  const lectureIds = [...new Set(attRows.map((r) => String(r.lectureId)))];
  const closedTests = publishedTests.filter((t) => isTestClosedForHistory(t, now));
  const closedTestIds = closedTests.map((t) => t._id);

  const [courses, lectures, peerAttemptsForRanks] = await Promise.all([
    courseIds.length
      ? Course.find({ _id: { $in: courseIds } }).select('_id name stream medium').lean()
      : [],
    lectureIds.length
      ? Lecture.find({ _id: { $in: lectureIds } }).select('_id status').lean()
      : [],
    closedTestIds.length
      ? Attempt.find({
          testId: { $in: closedTestIds },
          status: { $in: ['submitted', 'auto_submitted', 'absent'] },
        })
          .select('testId studentId status gradingStatus score notScored answers')
          .lean()
      : [],
  ]);

  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const batchMap = new Map(batches.map((b) => [String(b._id), b]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s]));
  const lecStatusMap = new Map(lectures.map((l) => [String(l._id), l.status]));
  const myAttemptByTest = new Map(allAttempts.map((a) => [String(a.testId), a]));

  // Compute competition ranks per closed test (strictly closed/published only — zero open-test leaks!).
  const rankMapByTest = new Map();
  const attemptsByTestId = new Map();
  for (const a of peerAttemptsForRanks) {
    const tid = String(a.testId);
    if (!attemptsByTestId.has(tid)) attemptsByTestId.set(tid, []);
    attemptsByTestId.get(tid).push(a);
  }
  for (const t of closedTests) {
    const tid = String(t._id);
    const rawTAttempts = attemptsByTestId.get(tid) || [];
    // Addition #3: suppress ranks for the test while ANY attempt in it is pending manual marking!
    const hasPending = rawTAttempts.some((a) => a.gradingStatus === 'pending');
    const tAttempts = hasPending
      ? []
      : rawTAttempts.filter(
          (a) => a.status !== 'absent' && a.gradingStatus !== 'pending' && !a.notScored && a.score != null
        );
    const ranked = assignCompetitionRanks(
      tAttempts.map((a) => ({ studentId: String(a.studentId), score: a.score })),
      'score'
    );
    const mine = ranked.find((r) => r.studentId === String(student._id));
    rankMapByTest.set(tid, { rank: mine?.rank ?? null, rankedCount: ranked.length });
  }

  // Group everything cleanly by academicYear!
  const yearSet = new Set();
  for (const e of visibleEnrollments) yearSet.add(e.academicYear);

  const enrollmentsByYear = new Map();
  for (const e of visibleEnrollments) {
    const b = batchMap.get(String(e.batchId));
    const c = b ? courseMap.get(String(b.courseId)) : null;
    const rawSids = (e.subjectIds || []).map(String);
    const scopedSubjectNames = teacherAllowedSubjectIds
      ? [...teacherAllowedSubjectIds]
          .filter((sid) => rawSids.length === 0 || rawSids.includes(sid))
          .map((sid) => subjectMap.get(sid)?.name || 'Subject')
      : rawSids.map((sid) => subjectMap.get(sid)?.name || 'Subject');

    const item = {
      id: String(e._id),
      batchId: String(e.batchId),
      batchName: b?.name || 'Batch',
      academicYear: e.academicYear,
      courseName: c?.name || '',
      courseStream: c?.stream || '',
      courseMedium: c?.medium || 'English',
      status: e.status,
      from: e.from,
      to: e.to || null,
      reason: e.reason || '',
      subjects: scopedSubjectNames,
    };
    if (!enrollmentsByYear.has(e.academicYear)) enrollmentsByYear.set(e.academicYear, []);
    enrollmentsByYear.get(e.academicYear).push(item);
  }

  // Attendance per academicYear + per subject (confirmed, non-cancelled lectures ONLY).
  const validAttRows = attRows.filter((r) => {
    const st = lecStatusMap.get(String(r.lectureId));
    return st && st !== 'cancelled';
  });

  // Map batchId -> academicYear (including historical batches for non-teacher roles!)
  const missingAttBatchIds = [
    ...new Set(validAttRows.map((r) => String(r.batchId)).filter((id) => !batchMap.has(id))),
  ];
  if (missingAttBatchIds.length > 0 && !teacherAllowedSubjectIds) {
    const extraBatches = await Batch.find({ _id: { $in: missingAttBatchIds } })
      .select('_id name academicYear courseId')
      .lean();
    for (const eb of extraBatches) batchMap.set(String(eb._id), eb);
  }

  const attByYear = new Map();
  let overallPresent = 0;
  let overallTotal = 0;
  for (const r of validAttRows) {
    const b = batchMap.get(String(r.batchId));
    const yr = b?.academicYear;
    if (!yr) continue;
    if (teacherAllowedSubjectIds && !yearSet.has(yr)) continue;
    yearSet.add(yr);

    overallTotal += 1;
    if (r.status === 'present') overallPresent += 1;

    if (!attByYear.has(yr)) {
      attByYear.set(yr, { total: 0, present: 0, absent: 0, bySubject: new Map() });
    }
    const yEntry = attByYear.get(yr);
    yEntry.total += 1;
    if (r.status === 'present') yEntry.present += 1;
    else yEntry.absent += 1;

    const sid = String(r.subjectId);
    if (!yEntry.bySubject.has(sid)) {
      yEntry.bySubject.set(sid, {
        subjectId: sid,
        subjectName: subjectMap.get(sid)?.name || 'Subject',
        total: 0,
        present: 0,
        absent: 0,
      });
    }
    const sEntry = yEntry.bySubject.get(sid);
    sEntry.total += 1;
    if (r.status === 'present') sEntry.present += 1;
    else sEntry.absent += 1;
  }

  // Assessments strictly closed/published!
  const assessmentsByYear = new Map();
  const dailyQuizzesForStreak = [];
  for (const t of closedTests) {
    const workDate = getWorkDateIST(t);
    const matchingEnr = visibleEnrollments.find(
      (e) =>
        (t.batchIds || []).some((bid) => String(bid) === String(e.batchId)) &&
        enrollmentTakesSubject(e, t.subjectId) &&
        (e.status === 'active' || (workDate >= e.from && (!e.to || workDate < e.to)))
    );
    const att = myAttemptByTest.get(String(t._id));
    if (!matchingEnr && !att) continue;
    if (teacherAllowedSubjectIds && !matchingEnr) continue;

    if (t.kind === 'daily') {
      dailyQuizzesForStreak.push(t);
    }

    const yr = matchingEnr?.academicYear || batchMap.get(String(t.batchIds?.[0]))?.academicYear || 'Other';
    yearSet.add(yr);
    const effMax = getEffectiveMaxMarks(t);
    const isOptional = Boolean(matchingEnr && matchingEnr.from > workDate);

    let resultStatus = 'missed';
    let score = isOptional ? null : 0;
    let percentage = isOptional ? null : 0;

    if (att) {
      if (att.status === 'absent') {
        resultStatus = 'absent';
        score = null;
        percentage = null;
      } else if (att.gradingStatus === 'pending') {
        resultStatus = 'marking_pending';
        score = null;
        percentage = null;
      } else if (att.notScored) {
        resultStatus = 'not_scored';
        score = null;
        percentage = null;
      } else if (att.status === 'submitted' || att.status === 'auto_submitted') {
        resultStatus = 'attempted';
        score = att.score ?? 0;
        percentage = effMax > 0 ? Math.round((toCents(score) / toCents(effMax)) * 1000) / 10 : null;
      }
    } else if (isOptional) {
      resultStatus = 'optional';
    }

    const rankInfo = rankMapByTest.get(String(t._id)) || { rank: null, rankedCount: 0 };
    if (!assessmentsByYear.has(yr)) assessmentsByYear.set(yr, []);
    assessmentsByYear.get(yr).push({
      id: String(t._id),
      title: t.title,
      kind: t.kind,
      date: workDate,
      subjectId: String(t.subjectId),
      subjectName: subjectMap.get(String(t.subjectId))?.name || 'Subject',
      maxMarks: effMax,
      status: resultStatus,
      isOptional,
      score,
      percentage,
      rank: resultStatus === 'attempted' ? rankInfo.rank : null,
      rankedCount: resultStatus === 'attempted' ? rankInfo.rankedCount : 0,
    });
  }

  const streaks = computeStudentStreaksPure({
    dailyQuizzes: dailyQuizzesForStreak,
    attemptsByTestId: myAttemptByTest,
    todayIST: toISTDateString(now),
    now,
  });

  // Remarks: NEVER to student; visibleToParent only to parent; all to admin/teacher.
  let remarks = [];
  if (actor.role !== 'student') {
    const rawRemarks = student.studentProfile?.remarks || [];
    const filtered =
      actor.role === 'parent'
        ? rawRemarks.filter((r) => Boolean(r.visibleToParent))
        : rawRemarks;
    const authorIds = [...new Set(filtered.map((r) => String(r.teacherId)).filter(Boolean))];
    const authors = authorIds.length
      ? await User.find({ _id: { $in: authorIds } }).select('_id name role').lean()
      : [];
    const authorMap = new Map(authors.map((a) => [String(a._id), a]));
    remarks = [...filtered]
      .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))
      .map((r, idx) => ({
        id: `${String(r.teacherId || '')}-${r.at ? new Date(r.at).getTime() : ''}-${idx}`,
        text: r.text,
        visibleToParent: Boolean(r.visibleToParent),
        at: r.at,
        byName: authorMap.get(String(r.teacherId))?.name || 'Staff',
      }));
  }

  const years = [...yearSet]
    .sort((a, b) => b.localeCompare(a))
    .map((academicYear) => {
      const att = attByYear.get(academicYear);
      const bySubject = att
        ? [...att.bySubject.values()]
            .map((s) => ({
              ...s,
              percentage: s.total > 0 ? Math.round((s.present / s.total) * 1000) / 10 : null,
            }))
            .sort((a, b) => a.subjectName.localeCompare(b.subjectName))
        : [];
      const assessments = (assessmentsByYear.get(academicYear) || []).sort((a, b) =>
        String(b.date).localeCompare(String(a.date))
      );
      return {
        academicYear,
        enrollments: enrollmentsByYear.get(academicYear) || [],
        attendance: att
          ? {
              total: att.total,
              present: att.present,
              absent: att.absent,
              percentage: att.total > 0 ? Math.round((att.present / att.total) * 1000) / 10 : null,
              bySubject,
            }
          : { total: 0, present: 0, absent: 0, percentage: null, bySubject: [] },
        assessments,
      };
    });

  return {
    student: {
      id: String(student._id),
      name: student.name,
      username: student.username,
      admissionNo: student.studentProfile?.admissionNo || '',
      status: student.status,
    },
    scopedToTeacherSubjects: Boolean(teacherAllowedSubjectIds),
    overallAttendance: {
      total: overallTotal,
      present: overallPresent,
      absent: overallTotal - overallPresent,
      percentage: overallTotal > 0 ? Math.round((overallPresent / overallTotal) * 1000) / 10 : null,
    },
    streaks: {
      currentStreak: streaks.currentStreak,
      longestStreak: streaks.longestStreak,
    },
    years,
    ...(actor.role === 'student' ? {} : { remarks }),
  };
}
