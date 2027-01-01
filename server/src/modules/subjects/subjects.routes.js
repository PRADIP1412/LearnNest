import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  compareSyllabusController,
  confirmSyllabusController,
  createSubjectController,
  discardSyllabusDraftController,
  extractSyllabusController,
  getSubjectByIdController,
  listSubjectsController,
  saveSyllabusDraftController,
  updateSubjectController,
} from './subjects.controller.js';
import {
  addSubjectBookSchema,
  bookFileParamsSchema,
  confirmSyllabusSchema,
  createSubjectSchema,
  extractSyllabusSchema,
  listSubjectsQuerySchema,
  saveSyllabusDraftSchema,
  subjectIdParamsSchema,
  unitFileParamsSchema,
  updateSubjectSchema,
} from './subjects.validation.js';
import {
  addSubjectBook,
  deleteSubjectBook,
  getSubjectBookFileUrl,
  getSubjectUnitFileUrl,
} from './subjects.service.js';
import { getSubjectLearningPath } from '../../services/learningPath.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listSubjectsQuerySchema }), listSubjectsController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createSubjectSchema }),
  createSubjectController
);
router.get(
  '/:id',
  validate({ params: subjectIdParamsSchema }),
  getSubjectByIdController
);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: updateSubjectSchema }),
  updateSubjectController
);

// Smart syllabus admin workflow
router.post(
  '/:id/syllabus/extract',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: extractSyllabusSchema }),
  extractSyllabusController
);
router.put(
  '/:id/syllabus/draft',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: saveSyllabusDraftSchema }),
  saveSyllabusDraftController
);
router.get(
  '/:id/syllabus/compare',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema }),
  compareSyllabusController
);
router.post(
  '/:id/syllabus/confirm',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: confirmSyllabusSchema }),
  confirmSyllabusController
);
router.delete(
  '/:id/syllabus/draft',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema }),
  discardSyllabusDraftController
);

// Unit PDFs & Subject Books (private short-lived links)
router.get(
  '/:id/learning-path',
  requireRole('student'),
  validate({ params: subjectIdParamsSchema }),
  asyncHandler(async (req, res) => {
    const data = await getSubjectLearningPath({
      actor: req.user,
      subjectId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/units/:unitId/file',
  validate({ params: unitFileParamsSchema }),
  asyncHandler(async (req, res) => {
    const data = await getSubjectUnitFileUrl({
      subjectId: req.validated.params.id,
      unitId: req.validated.params.unitId,
      user: req.user,
    });
    return sendSuccess(res, data);
  })
);
router.get(
  '/:id/books/:bookId/file',
  validate({ params: bookFileParamsSchema }),
  asyncHandler(async (req, res) => {
    const data = await getSubjectBookFileUrl({
      subjectId: req.validated.params.id,
      bookId: req.validated.params.bookId,
      user: req.user,
    });
    return sendSuccess(res, data);
  })
);
router.post(
  '/:id/books',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: addSubjectBookSchema }),
  asyncHandler(async (req, res) => {
    const book = await addSubjectBook({
      actorId: req.user._id,
      subjectId: req.validated.params.id,
      ...req.validated.body,
    });
    return sendSuccess(res, { book }, { statusCode: 201 });
  })
);
router.delete(
  '/:id/books/:bookId',
  requireRole('admin'),
  validate({ params: bookFileParamsSchema }),
  asyncHandler(async (req, res) => {
    const data = await deleteSubjectBook({
      actorId: req.user._id,
      subjectId: req.validated.params.id,
      bookId: req.validated.params.bookId,
    });
    return sendSuccess(res, data);
  })
);

export default router;
