import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { escapeRegex } from '../../utils/academics.js';
import { Batch } from '../../models/Batch.js';
import { Course } from '../../models/Course.js';
import { Enrollment } from '../../models/Enrollment.js';
import { Subject } from '../../models/Subject.js';
import { User } from '../../models/User.js';

const searchQuerySchema = z.object({
  q: z
    .string()
    .transform((v) => String(v || '').normalize('NFC').trim())
    .refine((v) => v.length >= 2, { error: 'Enter at least 2 characters to search.' })
    .refine((v) => v.length <= 80, { error: 'Search query is too long.' }),
});

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher'));

/**
 * Global Search (K4) — Admin & Teacher only.
 * - Minimum 2 chars, Unicode NFC (Gujarati & Hindi safe), escaped regex (no ReDoS/injection).
 * - Correction #3: Teacher search NEVER returns dob, address, private contact details,
 *   parent contacts, documents, consent, or fee data.
 */
router.get(
  '/',
  validate({ query: searchQuerySchema }),
  asyncHandler(async (req, res) => {
    const q = req.validated.query.q;
    const rx = new RegExp(escapeRegex(q), 'i');
    const isAdmin = req.user.role === 'admin';
    const LIMIT = 8;

    if (isAdmin) {
      const [students, parents, teachers, batches, courses, subjects] = await Promise.all([
        User.find({
          role: 'student',
          $or: [{ name: rx }, { username: rx }, { email: rx }, { phone: rx }, { 'studentProfile.admissionNo': rx }],
        })
          .select('_id name username status studentProfile.admissionNo')
          .limit(LIMIT)
          .lean(),
        User.find({
          role: 'parent',
          $or: [{ name: rx }, { username: rx }, { email: rx }, { phone: rx }],
        })
          .select('_id name username status phone')
          .limit(LIMIT)
          .lean(),
        User.find({
          role: 'teacher',
          $or: [{ name: rx }, { username: rx }, { email: rx }, { phone: rx }],
        })
          .select('_id name username status')
          .limit(LIMIT)
          .lean(),
        Batch.find({ $or: [{ name: rx }, { academicYear: rx }] })
          .select('_id name academicYear status courseId')
          .populate('courseId', 'name stream medium')
          .limit(LIMIT)
          .lean(),
        Course.find({ $or: [{ name: rx }, { stream: rx }, { medium: rx }] })
          .select('_id name stream medium status')
          .limit(LIMIT)
          .lean(),
        Subject.find({ name: rx })
          .select('_id name status courseId')
          .populate('courseId', 'name stream medium')
          .limit(LIMIT)
          .lean(),
      ]);

      return sendSuccess(res, {
        q,
        students: students.map((u) => ({
          id: String(u._id),
          name: u.name,
          username: u.username,
          admissionNo: u.studentProfile?.admissionNo || '',
          status: u.status,
        })),
        parents: parents.map((u) => ({
          id: String(u._id),
          name: u.name,
          username: u.username,
          status: u.status,
        })),
        teachers: teachers.map((u) => ({
          id: String(u._id),
          name: u.name,
          username: u.username,
          status: u.status,
        })),
        batches: batches.map((b) => ({
          id: String(b._id),
          name: b.name,
          academicYear: b.academicYear,
          courseName: b.courseId?.name || '',
          medium: b.courseId?.medium || 'English',
          status: b.status,
        })),
        courses: courses.map((c) => ({
          id: String(c._id),
          name: c.name,
          stream: c.stream || '',
          medium: c.medium || 'English',
          status: c.status,
        })),
        subjects: subjects.map((s) => ({
          id: String(s._id),
          name: s.name,
          courseName: s.courseId?.name || '',
          medium: s.courseId?.medium || 'English',
          status: s.status,
        })),
      });
    }

    // Teacher-scoped search (STRICT limits — Correction #3!)
    const teacherBatches = await Batch.find({
      status: 'active',
      'teaching.teacherId': req.user._id,
    })
      .select('_id name academicYear courseId teaching status')
      .populate('courseId', 'name stream medium')
      .lean();

    const batchIds = teacherBatches.map((b) => b._id);
    const courseIds = [...new Set(teacherBatches.map((b) => String(b.courseId?._id || b.courseId)).filter(Boolean))];
    const taughtSubjectIds = [
      ...new Set(
        teacherBatches.flatMap((b) =>
          (b.teaching || [])
            .filter((t) => String(t.teacherId) === String(req.user._id))
            .map((t) => String(t.subjectId))
        )
      ),
    ];

    const enrollments = batchIds.length
      ? await Enrollment.find({ batchId: { $in: batchIds }, status: 'active' }).select('studentId').lean()
      : [];
    const allowedStudentIds = [...new Set(enrollments.map((e) => String(e.studentId)))];

    // Match students by name / username / admissionNo ONLY (never email/phone/dob/address!)
    const [students, linkedStudentDocs, batches, courses, subjects] = await Promise.all([
      allowedStudentIds.length
        ? User.find({
            _id: { $in: allowedStudentIds },
            role: 'student',
            $or: [{ name: rx }, { username: rx }, { 'studentProfile.admissionNo': rx }],
          })
            .select('_id name username status studentProfile.admissionNo')
            .limit(LIMIT)
            .lean()
        : [],
      allowedStudentIds.length
        ? User.find({ _id: { $in: allowedStudentIds }, role: 'student' })
            .select('studentProfile.parentIds')
            .lean()
        : [],
      Batch.find({ _id: { $in: batchIds }, $or: [{ name: rx }, { academicYear: rx }] })
        .select('_id name academicYear status courseId')
        .populate('courseId', 'name stream medium')
        .limit(LIMIT)
        .lean(),
      courseIds.length
        ? Course.find({ _id: { $in: courseIds }, $or: [{ name: rx }, { stream: rx }, { medium: rx }] })
            .select('_id name stream medium status')
            .limit(LIMIT)
            .lean()
        : [],
      taughtSubjectIds.length
        ? Subject.find({ _id: { $in: taughtSubjectIds }, name: rx })
            .select('_id name status courseId')
            .populate('courseId', 'name stream medium')
            .limit(LIMIT)
            .lean()
        : [],
    ]);

    const allowedParentIds = [
      ...new Set(
        linkedStudentDocs.flatMap((s) => (s.studentProfile?.parentIds || []).map(String))
      ),
    ];
    // Teachers see parent NAME only (NO phone, NO email, NO username details beyond display label)
    const parents = allowedParentIds.length
      ? await User.find({ _id: { $in: allowedParentIds }, role: 'parent', name: rx })
          .select('_id name')
          .limit(LIMIT)
          .lean()
      : [];

    return sendSuccess(res, {
      q,
      students: students.map((u) => ({
        id: String(u._id),
        name: u.name,
        username: u.username,
        admissionNo: u.studentProfile?.admissionNo || '',
        status: u.status,
      })),
      parents: parents.map((u) => ({
        id: String(u._id),
        name: u.name,
      })),
      teachers: [],
      batches: batches.map((b) => ({
        id: String(b._id),
        name: b.name,
        academicYear: b.academicYear,
        courseName: b.courseId?.name || '',
        medium: b.courseId?.medium || 'English',
        status: b.status,
      })),
      courses: courses.map((c) => ({
        id: String(c._id),
        name: c.name,
        stream: c.stream || '',
        medium: c.medium || 'English',
        status: c.status,
      })),
      subjects: subjects.map((s) => ({
        id: String(s._id),
        name: s.name,
        courseName: s.courseId?.name || '',
        medium: s.courseId?.medium || 'English',
        status: s.status,
      })),
    });
  })
);

export default router;
