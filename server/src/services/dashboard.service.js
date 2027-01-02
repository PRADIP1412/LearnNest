import mongoose from 'mongoose';
import { Announcement } from '../models/Announcement.js';
import { Assignment } from '../models/Assignment.js';
import { Attempt } from '../models/Attempt.js';
import { Attendance } from '../models/Attendance.js';
import { Batch } from '../models/Batch.js';
import { Counter } from '../models/Counter.js';
import { Course } from '../models/Course.js';
import { Doubt } from '../models/Doubt.js';
import { Enrollment } from '../models/Enrollment.js';
import { Invoice } from '../models/Invoice.js';
import { Lecture } from '../models/Lecture.js';
import { Payment } from '../models/Payment.js';
import { RevisionItem } from '../models/RevisionItem.js';
import { Salary } from '../models/Salary.js';
import { Subject } from '../models/Subject.js';
import { Submission } from '../models/Submission.js';
import { TeacherLeave } from '../models/TeacherLeave.js';
import { Test } from '../models/Test.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { AppError } from '../middlewares/errorHandler.js';
import { addDaysIST, getNow, getTodayIST } from '../utils/clock.js';
import { getNeedsCoverList } from './cover.service.js';
import { computeInvoiceState, getFinancialYearCode } from './fee.service.js';
import { buildFeeReport } from './feeReports.service.js';
import { getPerformance } from './performance.service.js';
import { computeBatchProgress } from './progress.service.js';
import { ensureAutoDailyQuizzesForDate } from './quizzesAndOffline.service.js';
import { syncStudentRevisionItems } from './revision.service.js';
import { ensureLecturesForBatches } from './schedule.service.js';
import { getInstituteSettings } from './settings.service.js';

const GENERIC_SECTION_ERROR = 'Unable to load this section right now. Please try again.';

function enrollmentTakesSubject(enrollment, subjectId) {
  const sids = enrollment?.subjectIds || [];
  if (sids.length === 0) return true;
  return sids.some((id) => String(id) === String(subjectId));
}

function getMonthPrefixIST(todayIST) {
  return String(todayIST).slice(0, 7); // YYYY-MM
}

function getLastNMonthKeysIST(todayIST, count = 6) {
  const [y, m] = String(todayIST).split('-').map(Number);
  const keys = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Correction #5: Run each independent dashboard section inside a safe boundary.
 * Real error details are logged strictly server-side; client receives a generic message only.
 */
async function runSection(name, fn, overrides = {}) {
  try {
    if (overrides && typeof overrides[name] === 'function') {
      return { ok: true, data: await overrides[name]() };
    }
    return { ok: true, data: await fn() };
  } catch (err) {
    console.error(`[dashboard] section "${name}" failed:`, err?.message || err);
    return { ok: false, error: GENERIC_SECTION_ERROR };
  }
}

/**
 * Correction #2: Bring today's lectures and auto daily quizzes up to date ONCE using
 * existing watermarks, strictly bounded to `todayIST` (never past dates, never future dates).
 * Warm reads check lightweight indexed watermarks and execute ZERO writes.
 */
async function catchUpLecturesAndQuizzes(todayIST, now, targetBatchIds = null) {
  const behindFilter = {
    status: 'active',
    $or: [
      { generatedThrough: { $exists: false } },
      { generatedThrough: null },
      { generatedThrough: { $lt: todayIST } },
    ],
  };
  if (targetBatchIds && targetBatchIds.length > 0) {
    behindFilter._id = { $in: targetBatchIds };
  }
  const behindBatches = await Batch.find(behindFilter).select('_id').lean();
  if (behindBatches.length > 0) {
    await ensureLecturesForBatches(
      behindBatches.map((b) => b._id),
      todayIST
    );
  }

  // Auto daily quizzes watermark (one run per IST day via Counter).
  const quizKey = `dash_auto_quiz:${todayIST}`;
  const hasQuizMark = await Counter.exists({ key: quizKey });
  if (!hasQuizMark) {
    const hasAnyAuto = await Batch.exists({ status: 'active', 'autoDailyQuiz.enabled': true });
    if (hasAnyAuto) {
      await ensureAutoDailyQuizzesForDate(todayIST);
    }
    const safeExpiresAt = new Date(Math.max(Date.now(), now.getTime()) + 7 * 86_400_000);
    await Counter.updateOne(
      { key: quizKey },
      { $setOnInsert: { key: quizKey, value: 1, expiresAt: safeExpiresAt } },
      { upsert: true }
    );
  }
}

/**
 * Watermark-gated revision sync for a single student.
 * Re-syncs whenever the student has new/updated submitted attempts, doubts, or closed tests.
 */
async function catchUpStudentRevision(studentId, now) {
  const [latestAttempt, latestDoubt, latestClosedTest, revCount] = await Promise.all([
    Attempt.findOne({ studentId, status: { $in: ['submitted', 'auto_submitted'] } })
      .sort({ updatedAt: -1 })
      .select('updatedAt')
      .lean(),
    Doubt.findOne({ studentId, topicId: { $ne: null } })
      .sort({ updatedAt: -1 })
      .select('updatedAt')
      .lean(),
    Test.findOne({ published: true, kind: { $nin: ['revision', 'offline'] }, closesAt: { $lte: now } })
      .sort({ closesAt: -1 })
      .select('closesAt')
      .lean(),
    RevisionItem.countDocuments({ studentId }),
  ]);

  const watermarkMs = Math.max(
    latestAttempt?.updatedAt ? new Date(latestAttempt.updatedAt).getTime() : 0,
    latestDoubt?.updatedAt ? new Date(latestDoubt.updatedAt).getTime() : 0,
    latestClosedTest?.closesAt ? new Date(latestClosedTest.closesAt).getTime() : 0
  );

  const key = `dash_rev_sync:${String(studentId)}`;
  const existing = await Counter.findOne({ key }).select('value').lean();
  const lastSyncMs = existing?.value || 0;

  if (lastSyncMs < watermarkMs || (!existing && watermarkMs > 0) || (revCount === 0 && watermarkMs > 0)) {
    await syncStudentRevisionItems(studentId, now);
    const safeExpiresAt = new Date(Math.max(Date.now(), now.getTime()) + 30 * 86_400_000);
    await Counter.updateOne(
      { key },
      { $set: { value: Math.max(watermarkMs, now.getTime()), expiresAt: safeExpiresAt } },
      { upsert: true }
    );
  }
}

async function computeStudentAttendanceSummary(studentId, settings) {
  const threshold = settings.lowAttendancePercent ?? 75;
  const minClasses = settings.lowAttendanceMinClasses ?? 5;

  const rows = await Attendance.find({ studentId, confirmed: true })
    .select('lectureId subjectId status')
    .lean();
  if (!rows.length) {
    return {
      threshold,
      overall: { total: 0, present: 0, absent: 0, percentage: null, isLow: false },
      bySubject: [],
    };
  }

  const lecIds = [...new Set(rows.map((r) => String(r.lectureId)))];
  const subjIds = [...new Set(rows.map((r) => String(r.subjectId)))];
  const [lectures, subjects] = await Promise.all([
    Lecture.find({ _id: { $in: lecIds } }).select('_id status').lean(),
    Subject.find({ _id: { $in: subjIds } }).select('_id name').lean(),
  ]);
  const lecMap = new Map(lectures.map((l) => [String(l._id), l.status]));
  const subjMap = new Map(subjects.map((s) => [String(s._id), s.name]));

  let total = 0;
  let present = 0;
  const bySubj = new Map();
  for (const r of rows) {
    const st = lecMap.get(String(r.lectureId));
    if (!st || st === 'cancelled') continue;
    total += 1;
    if (r.status === 'present') present += 1;
    const sid = String(r.subjectId);
    if (!bySubj.has(sid)) {
      bySubj.set(sid, { subjectId: sid, subjectName: subjMap.get(sid) || 'Subject', total: 0, present: 0, absent: 0 });
    }
    const e = bySubj.get(sid);
    e.total += 1;
    if (r.status === 'present') e.present += 1;
    else e.absent += 1;
  }

  const bySubject = [...bySubj.values()]
    .map((e) => {
      const pct = e.total > 0 ? Math.round((e.present / e.total) * 1000) / 10 : null;
      return {
        ...e,
        percentage: pct,
        isLow: e.total >= minClasses && pct !== null && pct < threshold,
      };
    })
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName));

  const overallPct = total > 0 ? Math.round((present / total) * 1000) / 10 : null;
  return {
    threshold,
    overall: {
      total,
      present,
      absent: total - present,
      percentage: overallPct,
      isLow: total >= minClasses && overallPct !== null && overallPct < threshold,
    },
    bySubject,
  };
}

async function computeStudentFeeSummary(studentId, todayIST) {
  const invoices = await Invoice.find({ studentId, status: { $ne: 'cancelled' } }).lean();
  let totalDue = 0;
  let overdueDue = 0;
  let overdueCount = 0;
  let nextDueDate = null;

  for (const inv of invoices) {
    const st = computeInvoiceState(inv, todayIST);
    if (st.totalDue <= 0) continue;
    totalDue += st.totalDue;
    if (st.isOverdue) {
      overdueDue += st.totalDue;
      overdueCount += 1;
    } else if (!nextDueDate || inv.dueDate < nextDueDate) {
      nextDueDate = inv.dueDate;
    }
  }

  return {
    totalDue,
    overdueDue,
    overdueCount,
    openInvoiceCount: invoices.filter((inv) => computeInvoiceState(inv, todayIST).totalDue > 0).length,
    nextDueDate,
  };
}

async function buildStudentDashboardSections({ studentUser, todayIST, now, settings, sectionOverrides }) {
  const studentId = studentUser._id;
  const activeEnr = await Enrollment.findOne({ studentId, status: 'active' }).lean();
  const activeBatchIds = activeEnr ? [activeEnr.batchId] : [];

  // Correction #2: watermark-bounded catch-up to today before reading!
  await catchUpLecturesAndQuizzes(todayIST, now, activeBatchIds);

  const allowedSubjectSet =
    activeEnr && (activeEnr.subjectIds || []).length > 0
      ? new Set(activeEnr.subjectIds.map(String))
      : null;

  const sections = {};
  const [
    todayClasses,
    pendingWork,
    upcomingTests,
    attendance,
    syllabusProgress,
    revisionLoop,
    feeDues,
    notices,
  ] = await Promise.all([
    runSection('todayClasses', async () => {
      if (!activeEnr) return { items: [] };
      const lectures = await Lecture.find({
        batchId: activeEnr.batchId,
        date: todayIST,
        kind: { $ne: 'video' },
      })
        .sort({ startMin: 1 })
        .lean();
      const filtered = lectures.filter(
        (l) => !allowedSubjectSet || allowedSubjectSet.has(String(l.subjectId))
      );
      const subjIds = [...new Set(filtered.map((l) => String(l.subjectId)))];
      const teacherIds = [
        ...new Set(
          filtered
            .flatMap((l) => [l.substituteTeacherId, l.teacherId])
            .filter(Boolean)
            .map(String)
        ),
      ];
      const [subjects, teachers] = await Promise.all([
        subjIds.length ? Subject.find({ _id: { $in: subjIds } }).select('_id name').lean() : [],
        teacherIds.length ? User.find({ _id: { $in: teacherIds } }).select('_id name').lean() : [],
      ]);
      const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
      const tMap = new Map(teachers.map((t) => [String(t._id), t.name]));
      return {
        items: filtered.map((l) => ({
          id: String(l._id),
          subjectName: sMap.get(String(l.subjectId)) || 'Subject',
          teacherName: tMap.get(String(l.substituteTeacherId || l.teacherId)) || '',
          isSubstitute: Boolean(l.substituteTeacherId),
          startMin: l.startMin,
          endMin: l.endMin,
          status: l.status,
          liveStatus: l.live?.status || 'idle',
        })),
      };
    }, sectionOverrides),

    runSection('pendingWork', async () => {
      if (!activeEnr) return { assignments: [], quizzes: [] };
      const [assignments, openDailyOrDpp] = await Promise.all([
        Assignment.find({
          batchId: activeEnr.batchId,
          archived: { $ne: true },
          dueDate: { $gte: todayIST },
        })
          .sort({ dueDate: 1 })
          .limit(10)
          .lean(),
        Test.find({
          batchIds: activeEnr.batchId,
          published: true,
          kind: { $in: ['daily', 'dpp'] },
          closesAt: { $gt: now },
        })
          .select('_id title kind subjectId closesAt date')
          .sort({ closesAt: 1 })
          .limit(10)
          .lean(),
      ]);

      const scopedAsgns = assignments.filter((a) => enrollmentTakesSubject(activeEnr, a.subjectId));
      const scopedQuizzes = openDailyOrDpp.filter((t) => enrollmentTakesSubject(activeEnr, t.subjectId));

      const [subs, attempts, subjects] = await Promise.all([
        scopedAsgns.length
          ? Submission.find({
              assignmentId: { $in: scopedAsgns.map((a) => a._id) },
              studentId,
            })
              .select('assignmentId status')
              .lean()
          : [],
        scopedQuizzes.length
          ? Attempt.find({
              testId: { $in: scopedQuizzes.map((t) => t._id) },
              studentId,
            })
              .select('testId status')
              .lean()
          : [],
        Subject.find({
          _id: {
            $in: [
              ...new Set([
                ...scopedAsgns.map((a) => String(a.subjectId)),
                ...scopedQuizzes.map((t) => String(t.subjectId)),
              ]),
            ],
          },
        })
          .select('_id name')
          .lean(),
      ]);
      const subMap = new Map(subs.map((s) => [String(s.assignmentId), s.status]));
      const attMap = new Map(attempts.map((a) => [String(a.testId), a.status]));
      const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));

      const pendingAssignments = scopedAsgns
        .filter((a) => !subMap.has(String(a._id)) || subMap.get(String(a._id)) === 'returned')
        .map((a) => ({
          id: String(a._id),
          title: a.title,
          subjectName: sMap.get(String(a.subjectId)) || 'Subject',
          dueDate: a.dueDate,
          status: subMap.get(String(a._id)) || 'pending',
        }));

      const pendingQuizzes = scopedQuizzes
        .filter((t) => {
          const st = attMap.get(String(t._id));
          return !st || st === 'in_progress';
        })
        .map((t) => ({
          id: String(t._id),
          title: t.title,
          kind: t.kind,
          subjectName: sMap.get(String(t.subjectId)) || 'Subject',
          closesAt: t.closesAt,
          status: attMap.get(String(t._id)) || 'not_started',
        }));

      return { assignments: pendingAssignments, quizzes: pendingQuizzes };
    }, sectionOverrides),

    runSection('upcomingTests', async () => {
      if (!activeEnr) return { items: [] };
      const tests = await Test.find({
        batchIds: activeEnr.batchId,
        published: true,
        kind: 'test',
        closesAt: { $gt: now },
      })
        .select('_id title subjectId opensAt closesAt durationMin')
        .sort({ opensAt: 1 })
        .limit(6)
        .lean();
      const scoped = tests.filter((t) => enrollmentTakesSubject(activeEnr, t.subjectId));
      const sids = [...new Set(scoped.map((t) => String(t.subjectId)))];
      const subjects = sids.length ? await Subject.find({ _id: { $in: sids } }).select('_id name').lean() : [];
      const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
      return {
        items: scoped.map((t) => ({
          id: String(t._id),
          title: t.title,
          subjectName: sMap.get(String(t.subjectId)) || 'Subject',
          opensAt: t.opensAt,
          closesAt: t.closesAt,
          durationMin: t.durationMin,
          isOpenNow: new Date(t.opensAt) <= now,
        })),
      };
    }, sectionOverrides),

    runSection('attendance', () => computeStudentAttendanceSummary(studentId, settings), sectionOverrides),

    runSection('syllabusProgress', async () => {
      if (!activeEnr) return { batchName: null, subjects: [] };
      const prog = await computeBatchProgress({
        batchId: activeEnr.batchId,
        allowedSubjectIds: allowedSubjectSet,
        isStaff: false,
      });
      if (!prog) return { batchName: null, subjects: [] };
      return {
        batchId: prog.batchId,
        batchName: prog.batchName,
        subjects: (prog.subjects || []).map((s) => ({
          subjectId: s.subjectId,
          subjectName: s.subjectName,
          percent: s.progressPercent ?? 0,
          completedTopics: s.completedTopicCount ?? 0,
          totalTopics: s.activeTopicCount ?? 0,
          targetStatus: s.forecast?.status || 'no_target',
          targetDate: s.forecast?.targetDate || null,
        })),
      };
    }, sectionOverrides),

    runSection('revisionLoop', async () => {
      await catchUpStudentRevision(studentId, now);
      const items = await RevisionItem.find({ studentId }).lean();
      const dueItems = items.filter((i) => !i.mastered && i.nextRevisionAt && new Date(i.nextRevisionAt) <= now);
      const masteredCount = items.filter((i) => i.mastered).length;
      const activeCount = items.length - masteredCount;
      const topDue = dueItems.slice(0, 4);
      const sids = [...new Set(topDue.map((i) => String(i.subjectId)))];
      const subjects = sids.length ? await Subject.find({ _id: { $in: sids } }).select('_id name units._id units.topics._id units.topics.name').lean() : [];
      const sMap = new Map(subjects.map((s) => [String(s._id), s]));
      const dueTopics = topDue.map((i) => {
        const subj = sMap.get(String(i.subjectId));
        let topicName = 'Topic';
        for (const u of subj?.units || []) {
          const hit = (u.topics || []).find((t) => String(t._id) === String(i.topicId));
          if (hit) {
            topicName = hit.name;
            break;
          }
        }
        return {
          subjectName: subj?.name || 'Subject',
          topicName,
          nextRevisionAt: i.nextRevisionAt,
        };
      });
      return {
        dueCount: dueItems.length,
        activeCount,
        masteredCount,
        totalCount: items.length,
        dueTopics,
      };
    }, sectionOverrides),

    runSection('feeDues', () => computeStudentFeeSummary(studentId, todayIST), sectionOverrides),

    runSection('notices', async () => {
      const orClauses = [{ batchIds: { $size: 0 }, roles: { $size: 0 } }, { batchIds: { $size: 0 }, roles: 'student' }];
      if (activeEnr) {
        orClauses.push({ batchIds: activeEnr.batchId, roles: { $size: 0 } });
        orClauses.push({ batchIds: activeEnr.batchId, roles: 'student' });
      }
      const raw = await Announcement.find({ hidden: { $ne: true }, $or: orClauses })
        .sort({ pinned: -1, pinnedAt: -1, createdAt: -1 })
        .limit(5)
        .select('_id title body pinned batchIds createdAt')
        .lean();
      return {
        items: raw
          .filter((a) => {
            if (!activeEnr || !(a.batchIds || []).length) return true;
            const joinStart = new Date(`${activeEnr.from}T00:00:00+05:30`);
            return new Date(a.createdAt) >= joinStart;
          })
          .map((a) => ({
            id: String(a._id),
            title: a.title,
            pinned: Boolean(a.pinned),
            createdAt: a.createdAt,
          })),
      };
    }, sectionOverrides),
  ]);

  sections.todayClasses = todayClasses;
  sections.pendingWork = pendingWork;
  sections.upcomingTests = upcomingTests;
  sections.attendance = attendance;
  sections.syllabusProgress = syllabusProgress;
  sections.revisionLoop = revisionLoop;
  sections.feeDues = feeDues;
  sections.notices = notices;

  return {
    batch: activeEnr ? { id: String(activeEnr.batchId), academicYear: activeEnr.academicYear } : null,
    sections,
  };
}

async function buildParentDashboardSections({ parentUser, childIdParam, todayIST, now, settings, sectionOverrides }) {
  // Correction #1: studentProfile.parentIds is the ONLY link. Refuse any other childId.
  const linkedChildren = await User.find({
    role: 'student',
    'studentProfile.parentIds': parentUser._id,
    status: 'active',
  })
    .select('_id name username studentProfile.admissionNo studentProfile.remarks')
    .sort({ name: 1 })
    .lean();

  if (childIdParam) {
    const allowed = linkedChildren.some((c) => String(c._id) === String(childIdParam));
    if (!allowed) {
      throw new AppError('Forbidden.', { statusCode: 403, code: 'FORBIDDEN' });
    }
  }

  const selectedChild = childIdParam
    ? linkedChildren.find((c) => String(c._id) === String(childIdParam))
    : linkedChildren[0] || null;

  const childrenList = linkedChildren.map((c) => ({
    id: String(c._id),
    name: c.name,
    admissionNo: c.studentProfile?.admissionNo || '',
  }));

  if (!selectedChild) {
    return {
      children: [],
      selectedChildId: null,
      sections: {
        attendance: { ok: true, data: { overall: { total: 0, present: 0, absent: 0, percentage: null, isLow: false }, bySubject: [] } },
        performance: { ok: true, data: { currentStreak: 0, longestStreak: 0, recentResults: [] } },
        fees: { ok: true, data: { totalDue: 0, overdueDue: 0, overdueCount: 0, openInvoiceCount: 0, nextDueDate: null } },
        upcomingWork: { ok: true, data: { assignments: [], tests: [] } },
        feedback: { ok: true, data: { items: [] } },
      },
    };
  }

  const activeEnr = await Enrollment.findOne({ studentId: selectedChild._id, status: 'active' }).lean();
  await catchUpLecturesAndQuizzes(todayIST, now, activeEnr ? [activeEnr.batchId] : []);

  const [attendance, performance, fees, upcomingWork, feedback] = await Promise.all([
    runSection('attendance', () => computeStudentAttendanceSummary(selectedChild._id, settings), sectionOverrides),

    runSection('performance', async () => {
      const [perf, tests] = await Promise.all([
        activeEnr
          ? getPerformance({
              actor: { _id: parentUser._id, role: 'parent' },
              query: { studentId: String(selectedChild._id) },
              skipAutoGenerate: true,
              preloadedStudentId: selectedChild._id,
              preloadedBatchId: activeEnr.batchId,
            })
          : Promise.resolve(null),
        activeEnr
          ? Test.find({
              batchIds: activeEnr.batchId,
              published: true,
              $or: [{ kind: 'offline' }, { closesAt: { $lte: now } }],
            })
              .sort({ closesAt: -1, date: -1 })
              .limit(5)
              .select('_id title kind subjectId date closesAt items maxMarks')
              .lean()
          : Promise.resolve([]),
      ]);
      const [myAtts, subjects] = await Promise.all([
        tests.length
          ? Attempt.find({ studentId: selectedChild._id, testId: { $in: tests.map((t) => t._id) } })
              .select('testId status gradingStatus score notScored')
              .lean()
          : Promise.resolve([]),
        tests.length
          ? Subject.find({ _id: { $in: [...new Set(tests.map((t) => String(t.subjectId)))] } })
              .select('_id name')
              .lean()
          : Promise.resolve([]),
      ]);
      const aMap = new Map(myAtts.map((a) => [String(a.testId), a]));
      const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
      return {
        currentStreak: perf?.streak?.currentStreak ?? 0,
        longestStreak: perf?.streak?.longestStreak ?? 0,
        assessmentRank: perf?.assessmentBoard?.myEntry?.rank ?? null,
        recentResults: tests.map((t) => {
          const a = aMap.get(String(t._id));
          return {
            id: String(t._id),
            title: t.title,
            kind: t.kind,
            subjectName: sMap.get(String(t.subjectId)) || 'Subject',
            status: a?.gradingStatus === 'pending' ? 'marking_pending' : a?.status || 'missed',
            score: a && a.gradingStatus !== 'pending' && !a.notScored && a.status !== 'absent' ? a.score : null,
          };
        }),
      };
    }, sectionOverrides),

    runSection('fees', () => computeStudentFeeSummary(selectedChild._id, todayIST), sectionOverrides),

    runSection('upcomingWork', async () => {
      if (!activeEnr) return { assignments: [], tests: [] };
      const [assignments, tests] = await Promise.all([
        Assignment.find({ batchId: activeEnr.batchId, archived: { $ne: true }, dueDate: { $gte: todayIST } })
          .sort({ dueDate: 1 })
          .limit(5)
          .select('_id title subjectId dueDate')
          .lean(),
        Test.find({ batchIds: activeEnr.batchId, published: true, kind: 'test', closesAt: { $gt: now } })
          .sort({ opensAt: 1 })
          .limit(5)
          .select('_id title subjectId opensAt closesAt')
          .lean(),
      ]);
      const scopedA = assignments.filter((a) => enrollmentTakesSubject(activeEnr, a.subjectId));
      const scopedT = tests.filter((t) => enrollmentTakesSubject(activeEnr, t.subjectId));
      const sids = [...new Set([...scopedA.map((a) => String(a.subjectId)), ...scopedT.map((t) => String(t.subjectId))])];
      const subjects = sids.length ? await Subject.find({ _id: { $in: sids } }).select('_id name').lean() : [];
      const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
      return {
        assignments: scopedA.map((a) => ({
          id: String(a._id),
          title: a.title,
          subjectName: sMap.get(String(a.subjectId)) || 'Subject',
          dueDate: a.dueDate,
        })),
        tests: scopedT.map((t) => ({
          id: String(t._id),
          title: t.title,
          subjectName: sMap.get(String(t.subjectId)) || 'Subject',
          opensAt: t.opensAt,
          closesAt: t.closesAt,
        })),
      };
    }, sectionOverrides),

    runSection('feedback', async () => {
      // STRICT privacy: visibleToParent === true remarks ONLY!
      const visible = (selectedChild.studentProfile?.remarks || [])
        .filter((r) => Boolean(r.visibleToParent))
        .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))
        .slice(0, 6);
      const authorIds = [...new Set(visible.map((r) => String(r.teacherId)).filter(Boolean))];
      const authors = authorIds.length
        ? await User.find({ _id: { $in: authorIds } }).select('_id name').lean()
        : [];
      const aMap = new Map(authors.map((a) => [String(a._id), a.name]));
      return {
        items: visible.map((r, idx) => ({
          id: `${String(r.teacherId || '')}-${r.at ? new Date(r.at).getTime() : ''}-${idx}`,
          text: r.text,
          at: r.at,
          byName: aMap.get(String(r.teacherId)) || 'Teacher',
        })),
      };
    }, sectionOverrides),
  ]);

  return {
    children: childrenList,
    selectedChildId: String(selectedChild._id),
    sections: { attendance, performance, fees, upcomingWork, feedback },
  };
}

async function buildTeacherDashboardSections({ teacherUser, todayIST, now, sectionOverrides }) {
  const teacherId = teacherUser._id;
  const teacherBatches = await Batch.find({
    status: 'active',
    'teaching.teacherId': teacherId,
  })
    .select('_id name academicYear teaching endDate generatedThrough')
    .lean();

  const teacherBatchIds = teacherBatches.map((b) => b._id);
  // Correction #2: catch up teacher's active batches bounded to today!
  await catchUpLecturesAndQuizzes(todayIST, now, teacherBatchIds);

  const [todayClasses, unloggedClasses, unmarkedAttendance, oldestDoubts, workToGrade, batchesBehindTarget, coverDuties] =
    await Promise.all([
      runSection('todayClasses', async () => {
        const lectures = await Lecture.find({
          date: todayIST,
          kind: { $ne: 'video' },
          $or: [{ teacherId }, { substituteTeacherId: teacherId }],
        })
          .sort({ startMin: 1 })
          .lean();
        const mine = lectures.filter((l) => String(l.substituteTeacherId || l.teacherId) === String(teacherId));
        const bIds = [...new Set(mine.map((l) => String(l.batchId)))];
        const sIds = [...new Set(mine.map((l) => String(l.subjectId)))];
        const [batches, subjects] = await Promise.all([
          bIds.length ? Batch.find({ _id: { $in: bIds } }).select('_id name').lean() : [],
          sIds.length ? Subject.find({ _id: { $in: sIds } }).select('_id name').lean() : [],
        ]);
        const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
        const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
        return {
          items: mine.map((l) => ({
            id: String(l._id),
            batchName: bMap.get(String(l.batchId)) || 'Batch',
            subjectName: sMap.get(String(l.subjectId)) || 'Subject',
            startMin: l.startMin,
            endMin: l.endMin,
            status: l.status,
            coverageLogged: Boolean(l.coverageLogged),
            attendanceMarked: Boolean(l.attendanceMarked),
            isSubstitute: Boolean(l.substituteTeacherId && String(l.substituteTeacherId) === String(teacherId)),
          })),
        };
      }, sectionOverrides),

      runSection('unloggedClasses', async () => {
        const docs = await Lecture.find({
          kind: { $ne: 'video' },
          status: { $ne: 'cancelled' },
          coverageLogged: { $ne: true },
          startAt: { $lte: now },
          $or: [{ substituteTeacherId: teacherId }, { substituteTeacherId: null, teacherId }],
        })
          .sort({ date: 1, startMin: 1 })
          .limit(20)
          .select('_id batchId subjectId date startMin endMin')
          .lean();
        const bIds = [...new Set(docs.map((l) => String(l.batchId)))];
        const sIds = [...new Set(docs.map((l) => String(l.subjectId)))];
        const [batches, subjects] = await Promise.all([
          bIds.length ? Batch.find({ _id: { $in: bIds } }).select('_id name').lean() : [],
          sIds.length ? Subject.find({ _id: { $in: sIds } }).select('_id name').lean() : [],
        ]);
        const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
        const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
        const count = await Lecture.countDocuments({
          kind: { $ne: 'video' },
          status: { $ne: 'cancelled' },
          coverageLogged: { $ne: true },
          startAt: { $lte: now },
          $or: [{ substituteTeacherId: teacherId }, { substituteTeacherId: null, teacherId }],
        });
        return {
          count,
          items: docs.slice(0, 6).map((l) => ({
            id: String(l._id),
            batchName: bMap.get(String(l.batchId)) || 'Batch',
            subjectName: sMap.get(String(l.subjectId)) || 'Subject',
            date: l.date,
            startMin: l.startMin,
          })),
        };
      }, sectionOverrides),

      runSection('unmarkedAttendance', async () => {
        const cutoff = new Date(now.getTime() - 48 * 3_600_000);
        const filter = {
          kind: { $ne: 'video' },
          status: { $ne: 'cancelled' },
          attendanceMarked: { $ne: true },
          startAt: { $lte: now },
          endAt: { $gte: cutoff },
          $or: [{ substituteTeacherId: teacherId }, { substituteTeacherId: null, teacherId }],
        };
        const [count, docs] = await Promise.all([
          Lecture.countDocuments(filter),
          Lecture.find(filter)
            .sort({ date: 1, startMin: 1 })
            .limit(6)
            .select('_id batchId subjectId date startMin')
            .lean(),
        ]);
        const bIds = [...new Set(docs.map((l) => String(l.batchId)))];
        const sIds = [...new Set(docs.map((l) => String(l.subjectId)))];
        const [batches, subjects] = await Promise.all([
          bIds.length ? Batch.find({ _id: { $in: bIds } }).select('_id name').lean() : [],
          sIds.length ? Subject.find({ _id: { $in: sIds } }).select('_id name').lean() : [],
        ]);
        const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
        const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
        return {
          count,
          items: docs.map((l) => ({
            id: String(l._id),
            batchName: bMap.get(String(l.batchId)) || 'Batch',
            subjectName: sMap.get(String(l.subjectId)) || 'Subject',
            date: l.date,
            startMin: l.startMin,
          })),
        };
      }, sectionOverrides),

      runSection('oldestDoubts', async () => {
        const openFilter = {
          assignedTo: teacherId,
          status: { $in: ['pending', 'assigned'] },
        };
        const staleBefore = new Date(now.getTime() - 48 * 3_600_000);
        const [count, staleCount, docs] = await Promise.all([
          Doubt.countDocuments(openFilter),
          Doubt.countDocuments({ ...openFilter, createdAt: { $lte: staleBefore } }),
          Doubt.find(openFilter)
            .sort({ createdAt: 1 })
            .limit(6)
            .select('_id title subjectId studentId createdAt status')
            .lean(),
        ]);
        const sIds = [...new Set(docs.map((d) => String(d.subjectId)))];
        const uIds = [...new Set(docs.map((d) => String(d.studentId)))];
        const [subjects, students] = await Promise.all([
          sIds.length ? Subject.find({ _id: { $in: sIds } }).select('_id name').lean() : [],
          uIds.length ? User.find({ _id: { $in: uIds } }).select('_id name').lean() : [],
        ]);
        const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
        const uMap = new Map(students.map((u) => [String(u._id), u.name]));
        return {
          count,
          overdue48hCount: staleCount,
          items: docs.map((d) => ({
            id: String(d._id),
            title: d.title,
            subjectName: sMap.get(String(d.subjectId)) || 'Subject',
            studentName: uMap.get(String(d.studentId)) || 'Student',
            createdAt: d.createdAt,
            overdue48h: new Date(d.createdAt) <= staleBefore,
          })),
        };
      }, sectionOverrides),

      runSection('workToGrade', async () => {
        const pairs = teacherBatches.flatMap((b) =>
          (b.teaching || [])
            .filter((t) => String(t.teacherId) === String(teacherId))
            .map((t) => ({ batchId: b._id, subjectId: t.subjectId }))
        );
        if (!pairs.length) return { count: 0, items: [] };
        const asgns = await Assignment.find({
          archived: { $ne: true },
          $or: pairs,
        })
          .select('_id title batchId subjectId dueDate')
          .lean();
        if (!asgns.length) return { count: 0, items: [] };

        const counts = await Submission.aggregate([
          { $match: { assignmentId: { $in: asgns.map((a) => a._id) }, status: 'submitted' } },
          { $group: { _id: '$assignmentId', count: { $sum: 1 } } },
        ]);
        const cMap = new Map(counts.map((c) => [String(c._id), c.count]));
        const bMap = new Map(teacherBatches.map((b) => [String(b._id), b.name]));
        const pendingAsgns = asgns
          .map((a) => ({
            id: String(a._id),
            title: a.title,
            batchName: bMap.get(String(a.batchId)) || 'Batch',
            dueDate: a.dueDate,
            pendingCount: cMap.get(String(a._id)) || 0,
          }))
          .filter((a) => a.pendingCount > 0)
          .sort((a, b) => b.pendingCount - a.pendingCount);
        const totalPending = pendingAsgns.reduce((sum, a) => sum + a.pendingCount, 0);
        return { count: totalPending, items: pendingAsgns.slice(0, 6) };
      }, sectionOverrides),

      runSection('batchesBehindTarget', async () => {
        const behind = [];
        // Note: bounded to teacher's active batches, using canonical computeBatchProgress.
        const results = await Promise.all(
          teacherBatches.map((b) => {
            const taughtIds = new Set(
              (b.teaching || [])
                .filter((t) => String(t.teacherId) === String(teacherId))
                .map((t) => String(t.subjectId))
            );
            return computeBatchProgress({ batchId: b._id, allowedSubjectIds: taughtIds, isStaff: true });
          })
        );
        for (const prog of results) {
          if (!prog) continue;
          for (const s of prog.subjects || []) {
            const status = s.forecast?.status || 'no_target';
            if (status === 'behind' || status === 'at_risk' || status === 'insufficient_slots') {
              behind.push({
                batchId: prog.batchId,
                batchName: prog.batchName,
                subjectId: s.subjectId,
                subjectName: s.subjectName,
                percent: s.progressPercent ?? 0,
                status,
                targetDate: s.forecast?.targetDate || null,
              });
            }
          }
        }
        return { count: behind.length, items: behind.slice(0, 6) };
      }, sectionOverrides),

      runSection('coverDuties', async () => {
        const duties = await Lecture.find({
          substituteTeacherId: teacherId,
          kind: { $ne: 'video' },
          status: { $ne: 'cancelled' },
          date: { $gte: todayIST },
        })
          .sort({ date: 1, startMin: 1 })
          .limit(6)
          .select('_id batchId subjectId date startMin endMin')
          .lean();
        const bIds = [...new Set(duties.map((d) => String(d.batchId)))];
        const sIds = [...new Set(duties.map((d) => String(d.subjectId)))];
        const [batches, subjects] = await Promise.all([
          bIds.length ? Batch.find({ _id: { $in: bIds } }).select('_id name').lean() : [],
          sIds.length ? Subject.find({ _id: { $in: sIds } }).select('_id name').lean() : [],
        ]);
        const bMap = new Map(batches.map((b) => [String(b._id), b.name]));
        const sMap = new Map(subjects.map((s) => [String(s._id), s.name]));
        return {
          count: duties.length,
          items: duties.map((d) => ({
            id: String(d._id),
            batchName: bMap.get(String(d.batchId)) || 'Batch',
            subjectName: sMap.get(String(d.subjectId)) || 'Subject',
            date: d.date,
            startMin: d.startMin,
            endMin: d.endMin,
          })),
        };
      }, sectionOverrides),
    ]);

  return {
    sections: {
      todayClasses,
      unloggedClasses,
      unmarkedAttendance,
      oldestDoubts,
      workToGrade,
      batchesBehindTarget,
      coverDuties,
    },
  };
}

async function buildAdminDashboardSections({ todayIST, now, settings, sectionOverrides }) {
  // Correction #2: watermark-bounded catch-up for today's lectures & auto quizzes.
  await catchUpLecturesAndQuizzes(todayIST, now);

  const monthKey = getMonthPrefixIST(todayIST);
  const fyCode = getFinancialYearCode(todayIST);
  const monthKeys6 = getLastNMonthKeysIST(todayIST, 6);
  const attFromDate = addDaysIST(todayIST, -29);
  const threshold = settings.lowAttendancePercent ?? 75;
  const minClasses = settings.lowAttendanceMinClasses ?? 5;

  const [
    students,
    collectionsAndDues,
    attendance,
    pendingAdmissions,
    tickets,
    leaves,
    needsCover,
    unbilledStudents,
    charts,
  ] = await Promise.all([
    runSection('students', async () => {
      const counts = await User.aggregate([
        { $match: { role: 'student' } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]);
      const active = counts.find((c) => c._id === 'active')?.count || 0;
      const inactive = counts.filter((c) => c._id !== 'active').reduce((s, c) => s + c.count, 0);
      const [activeBatches, activeTeachers] = await Promise.all([
        Batch.countDocuments({ status: 'active' }),
        User.countDocuments({ role: 'teacher', status: 'active' }),
      ]);
      return { active, inactive, total: active + inactive, activeBatches, activeTeachers };
    }, sectionOverrides),

    runSection('collectionsAndDues', async () => {
      const [dailyReport, monthReport, fyReport, invoices, unallocatedPendingCount] = await Promise.all([
        buildFeeReport({ view: 'daily', fromDate: todayIST, toDate: todayIST }),
        buildFeeReport({ view: 'monthly', fromDate: `${monthKey}-01`, toDate: todayIST }),
        buildFeeReport({ view: 'fy', fy: fyCode }),
        Invoice.find({ status: { $ne: 'cancelled' } })
          .select('amount discount lateFinePerDay maxFine paidAmount finePaid fineWaived dueDate status closedAtPaidAmount')
          .lean(),
        Payment.countDocuments({ unallocatedStatus: 'pending_review' }),
      ]);
      let totalDue = 0;
      let overdueDue = 0;
      let overdueInvoices = 0;
      for (const inv of invoices) {
        const st = computeInvoiceState(inv, todayIST);
        if (st.totalDue <= 0) continue;
        totalDue += st.totalDue;
        if (st.isOverdue) {
          overdueDue += st.totalDue;
          overdueInvoices += 1;
        }
      }
      return {
        fy: fyCode,
        collectedToday: dailyReport.totals?.netCollected ?? 0,
        collectedThisMonth: monthReport.totals?.netCollected ?? 0,
        collectedThisFy: fyReport.totals?.netCollected ?? 0,
        totalDue,
        overdueDue,
        overdueInvoices,
        unallocatedPendingCount,
      };
    }, sectionOverrides),

    runSection('attendance', async () => {
      // Single bulk aggregation for last 30 days — NO per-student loops (500-student safe!).
      const [totals, lowPairs] = await Promise.all([
        Attendance.aggregate([
          { $match: { confirmed: true, date: { $gte: attFromDate, $lte: todayIST } } },
          {
            $group: {
              _id: null,
              present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
              absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } },
            },
          },
        ]),
        Attendance.aggregate([
          { $match: { confirmed: true } },
          {
            $group: {
              _id: { studentId: '$studentId', subjectId: '$subjectId' },
              total: { $sum: 1 },
              present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
            },
          },
          { $match: { total: { $gte: minClasses } } },
          {
            $project: {
              studentId: '$_id.studentId',
              pct: { $multiply: [{ $divide: ['$present', '$total'] }, 100] },
            },
          },
          { $match: { pct: { $lt: threshold } } },
          { $group: { _id: '$studentId' } },
          { $count: 'studentsBelowThreshold' },
        ]),
      ]);
      const present = totals[0]?.present || 0;
      const absent = totals[0]?.absent || 0;
      const total = present + absent;
      return {
        threshold,
        windowDays: 30,
        present,
        absent,
        total,
        percentage: total > 0 ? Math.round((present / total) * 1000) / 10 : null,
        lowAttendanceStudents: lowPairs[0]?.studentsBelowThreshold || 0,
      };
    }, sectionOverrides),

    runSection('pendingAdmissions', async () => {
      const count = await Ticket.countDocuments({ kind: 'admission', status: { $in: ['open', 'in_progress'] } });
      return { count };
    }, sectionOverrides),

    runSection('tickets', async () => {
      const grouped = await Ticket.aggregate([
        { $match: { kind: { $in: ['inquiry', 'complaint', 'feedback'] }, status: { $in: ['open', 'in_progress'] } } },
        { $group: { _id: '$kind', count: { $sum: 1 } } },
      ]);
      const byKind = { inquiry: 0, complaint: 0, feedback: 0 };
      for (const g of grouped) {
        if (g._id in byKind) byKind[g._id] = g.count;
      }
      return { openTotal: byKind.inquiry + byKind.complaint + byKind.feedback, byKind };
    }, sectionOverrides),

    runSection('leaves', async () => {
      const count = await TeacherLeave.countDocuments({ status: 'pending' });
      return { pendingCount: count };
    }, sectionOverrides),

    runSection('needsCover', async () => {
      const cover = await getNeedsCoverList({ fromDate: todayIST, toDate: addDaysIST(todayIST, 30) });
      return {
        count: cover.needsCover?.length ?? 0,
        startedUnloggedCount: cover.startedUnloggedDuringLeave?.length ?? 0,
      };
    }, sectionOverrides),

    runSection('unbilledStudents', async () => {
      const count = await Enrollment.countDocuments({
        status: 'active',
        $or: [{ feePlanId: null }, { feePlanId: { $exists: false } }],
      });
      return { count };
    }, sectionOverrides),

    runSection('charts', async () => {
      const [sixMonthReport, outstandingReport, att30d] = await Promise.all([
        buildFeeReport({ view: 'monthly', fromDate: `${monthKeys6[0]}-01`, toDate: todayIST }),
        buildFeeReport({ view: 'outstanding_by_batch' }),
        // Correction #3: Attendance chart shows Present and Absent ONLY!
        Attendance.aggregate([
          { $match: { confirmed: true, date: { $gte: attFromDate, $lte: todayIST } } },
          {
            $group: {
              _id: '$date',
              present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
              absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ]),
      ]);

      const monthBucketMap = new Map((sixMonthReport.rows || []).map((b) => [b.key, b]));
      const collectionsByMonth = monthKeys6.map((key) => {
        const b = monthBucketMap.get(key);
        return {
          month: key,
          collected: b?.grossCollected ?? 0,
          reversed: b?.reversedAmount ?? 0,
          net: b?.netCollected ?? 0,
        };
      });

      const outstandingByBatch = (outstandingReport.rows || []).slice(0, 8).map((b) => ({
        batchName: b.batchName,
        totalDue: b.totalDue,
        studentCount: b.studentCount,
      }));

      const attendancePresentAbsent = att30d.map((d) => ({
        date: d._id,
        present: d.present,
        absent: d.absent,
      }));

      return {
        collectionsByMonth,
        outstandingByBatch,
        attendancePresentAbsent,
      };
    }, sectionOverrides),
  ]);

  return {
    sections: {
      students,
      collectionsAndDues,
      attendance,
      pendingAdmissions,
      tickets,
      leaves,
      needsCover,
      unbilledStudents,
      charts,
    },
  };
}

async function buildAccountantDashboardSections({ todayIST, sectionOverrides = {} }) {
  const monthStart = `${todayIST.slice(0, 7)}-01`;
  const currentMonth = todayIST.slice(0, 7);
  const fyCode = getFinancialYearCode(todayIST);

  const [fees, defaulters, notBilled, salaries] = await Promise.all([
    runSection(
      'fees',
      async () => {
        const [todayRep, monthRep, fyRep] = await Promise.all([
          buildFeeReport({ view: 'daily', fromDate: todayIST, toDate: todayIST }),
          buildFeeReport({ view: 'monthly', fromDate: monthStart, toDate: todayIST }),
          buildFeeReport({ view: 'fy', fy: fyCode }),
        ]);
        const openInvoices = await Invoice.find({ status: { $in: ['pending', 'partial'] } })
          .select('amount discount lateFinePerDay maxFine finePaid fineWaived paidAmount dueDate status')
          .lean();
        let overdueTotal = 0;
        for (const inv of openInvoices) {
          const st = computeInvoiceState(inv, todayIST);
          if (st.isOverdue) overdueTotal += st.totalDue;
        }
        return {
          todayNet: todayRep.summary?.netCollected || 0,
          monthNet: monthRep.summary?.netCollected || 0,
          fyCode,
          fyNet: fyRep.summary?.netCollected || 0,
          overdueTotal,
        };
      },
      sectionOverrides
    ),
    runSection(
      'defaulters',
      async () => {
        const openInvoices = await Invoice.find({ status: { $in: ['pending', 'partial'] } })
          .select('studentId amount discount lateFinePerDay maxFine finePaid fineWaived paidAmount dueDate status')
          .lean();
        const defaulterIds = new Set();
        for (const inv of openInvoices) {
          const st = computeInvoiceState(inv, todayIST);
          if (st.isOverdue || st.fineDue > 0) defaulterIds.add(String(inv.studentId));
        }
        return { count: defaulterIds.size };
      },
      sectionOverrides
    ),
    runSection(
      'notBilled',
      async () => {
        const [activeEnrs, billedIds] = await Promise.all([
          Enrollment.find({ status: 'active' }).select('_id').lean(),
          Invoice.distinct('enrollmentId', { status: { $in: ['pending', 'partial', 'paid'] } }),
        ]);
        const billedSet = new Set(billedIds.map(String));
        return { count: activeEnrs.filter((e) => !billedSet.has(String(e._id))).length };
      },
      sectionOverrides
    ),
    runSection(
      'salaries',
      async () => {
        const [draftCount, paidThisMonthCount] = await Promise.all([
          Salary.countDocuments({ status: 'draft' }),
          Salary.countDocuments({ status: 'paid', month: currentMonth }),
        ]);
        return { month: currentMonth, draftCount, paidThisMonthCount };
      },
      sectionOverrides
    ),
  ]);

  return { sections: { fees, defaulters, notBilled, salaries } };
}

export async function getDashboardForUser({ user, childId = null, sectionOverrides = {} }) {
  const now = getNow();
  const todayIST = getTodayIST();
  const settings = await getInstituteSettings();

  if (user.role === 'accountant') {
    const data = await buildAccountantDashboardSections({ todayIST, sectionOverrides });
    return { role: 'accountant', asOfDate: todayIST, generatedAt: now.toISOString(), ...data };
  }

  if (user.role === 'student') {
    const data = await buildStudentDashboardSections({
      studentUser: user,
      todayIST,
      now,
      settings,
      sectionOverrides,
    });
    return { role: 'student', asOfDate: todayIST, generatedAt: now.toISOString(), ...data };
  }

  if (user.role === 'parent') {
    const data = await buildParentDashboardSections({
      parentUser: user,
      childIdParam: childId,
      todayIST,
      now,
      settings,
      sectionOverrides,
    });
    return { role: 'parent', asOfDate: todayIST, generatedAt: now.toISOString(), ...data };
  }

  if (user.role === 'teacher') {
    const data = await buildTeacherDashboardSections({
      teacherUser: user,
      todayIST,
      now,
      sectionOverrides,
    });
    return { role: 'teacher', asOfDate: todayIST, generatedAt: now.toISOString(), ...data };
  }

  if (user.role === 'admin') {
    const data = await buildAdminDashboardSections({
      todayIST,
      now,
      settings,
      sectionOverrides,
    });
    return { role: 'admin', asOfDate: todayIST, generatedAt: now.toISOString(), ...data };
  }

  throw new AppError('Unsupported role.', { statusCode: 403, code: 'FORBIDDEN' });
}
