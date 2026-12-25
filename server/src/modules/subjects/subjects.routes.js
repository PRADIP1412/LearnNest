import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createSubjectController,
  listSubjectsController,
  updateSubjectController,
} from './subjects.controller.js';
import {
  createSubjectSchema,
  listSubjectsQuerySchema,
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
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: subjectIdParamsSchema, body: updateSubjectSchema }),
  updateSubjectController
);

export default router;
