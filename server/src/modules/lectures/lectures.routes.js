import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  confirmCancelRequestController,
  createExtraLectureController,
  getLectureByIdController,
  listLecturesController,
  logLectureCoverageController,
  reportLectureCancelledController,
  updateLectureController,
} from './lectures.controller.js';
import {
  confirmCancelRequestSchema,
  createExtraLectureSchema,
  lectureIdParamsSchema,
  listLecturesQuerySchema,
  logCoverageSchema,
  reportCancelledSchema,
  updateLectureSchema,
} from './lectures.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listLecturesQuerySchema }), listLecturesController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createExtraLectureSchema }),
  createExtraLectureController
);
router.get(
  '/:id',
  validate({ params: lectureIdParamsSchema }),
  getLectureByIdController
);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: lectureIdParamsSchema, body: updateLectureSchema }),
  updateLectureController
);
router.put(
  '/:id/coverage',
  requireRole('admin', 'teacher'),
  validate({ params: lectureIdParamsSchema, body: logCoverageSchema }),
  logLectureCoverageController
);
router.post(
  '/:id/report-cancelled',
  requireRole('teacher'),
  validate({ params: lectureIdParamsSchema, body: reportCancelledSchema }),
  reportLectureCancelledController
);
router.post(
  '/:id/confirm-cancel-request',
  requireRole('admin'),
  validate({ params: lectureIdParamsSchema, body: confirmCancelRequestSchema }),
  confirmCancelRequestController
);

export default router;
