import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  applyBulkCoverController,
  applyCoverActionController,
  confirmCancelRequestController,
  createExtraLectureController,
  getLectureAttendanceController,
  getLectureByIdController,
  getLectureStudentsController,
  getNeedsCoverController,
  listLecturesController,
  logLectureCoverageController,
  reportLectureCancelledController,
  saveLectureAttendanceController,
  updateLectureController,
} from './lectures.controller.js';
import {
  bulkCoverSchema,
  confirmCancelRequestSchema,
  coverActionSchema,
  createExtraLectureSchema,
  lectureIdParamsSchema,
  listLecturesQuerySchema,
  logCoverageSchema,
  needsCoverQuerySchema,
  reportCancelledSchema,
  saveAttendanceSchema,
  updateLectureSchema,
} from './lectures.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listLecturesQuerySchema }), listLecturesController);
router.get(
  '/needs-cover',
  requireRole('admin'),
  validate({ query: needsCoverQuerySchema }),
  getNeedsCoverController
);
router.post(
  '/cover/bulk',
  requireRole('admin'),
  validate({ body: bulkCoverSchema }),
  applyBulkCoverController
);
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
router.get(
  '/:id/students',
  requireRole('admin', 'teacher'),
  validate({ params: lectureIdParamsSchema }),
  getLectureStudentsController
);
router.get(
  '/:id/attendance',
  requireRole('admin', 'teacher'),
  validate({ params: lectureIdParamsSchema }),
  getLectureAttendanceController
);
router.put(
  '/:id/attendance',
  requireRole('admin', 'teacher'),
  validate({ params: lectureIdParamsSchema, body: saveAttendanceSchema }),
  saveLectureAttendanceController
);
router.post(
  '/:id/cover',
  requireRole('admin'),
  validate({ params: lectureIdParamsSchema, body: coverActionSchema }),
  applyCoverActionController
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
