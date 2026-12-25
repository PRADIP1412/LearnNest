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
  confirmSyllabusSchema,
  createSubjectSchema,
  extractSyllabusSchema,
  listSubjectsQuerySchema,
  saveSyllabusDraftSchema,
  subjectIdParamsSchema,
  updateSubjectSchema,
} from './subjects.validation.js';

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

export default router;
