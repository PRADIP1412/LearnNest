import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  closeEnrollment,
  createEnrollment,
  listEnrollments,
  moveEnrollment,
} from './enrollments.service.js';

export const listEnrollmentsController = asyncHandler(async (req, res) => {
  const { enrollments, meta } = await listEnrollments(req.validated.query);
  return sendSuccess(res, { enrollments }, { meta });
});

export const createEnrollmentController = asyncHandler(async (req, res) => {
  const enrollment = await createEnrollment({
    actorId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, { enrollment }, { statusCode: 201 });
});

export const moveEnrollmentController = asyncHandler(async (req, res) => {
  const enrollment = await moveEnrollment({
    actorId: req.user._id,
    enrollmentId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { enrollment });
});

export const closeEnrollmentController = asyncHandler(async (req, res) => {
  const enrollment = await closeEnrollment({
    actorId: req.user._id,
    enrollmentId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { enrollment });
});
