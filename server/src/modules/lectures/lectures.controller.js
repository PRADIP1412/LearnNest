import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  confirmCancelRequest,
  createExtraLecture,
  getLectureById,
  listLectures,
  logLectureCoverage,
  reportLectureCancelled,
  updateLecture,
} from './lectures.service.js';

export const listLecturesController = asyncHandler(async (req, res) => {
  const { lectures, meta } = await listLectures({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { lectures }, { meta });
});

export const getLectureByIdController = asyncHandler(async (req, res) => {
  const lecture = await getLectureById({
    lectureId: req.validated.params.id,
    user: req.user,
  });
  return sendSuccess(res, { lecture });
});

export const createExtraLectureController = asyncHandler(async (req, res) => {
  const result = await createExtraLecture({
    actorId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, result, { statusCode: 201 });
});

export const updateLectureController = asyncHandler(async (req, res) => {
  const result = await updateLecture({
    actorId: req.user._id,
    lectureId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, result);
});

export const logLectureCoverageController = asyncHandler(async (req, res) => {
  const lecture = await logLectureCoverage({
    actor: req.user,
    lectureId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { lecture });
});

export const reportLectureCancelledController = asyncHandler(async (req, res) => {
  const lecture = await reportLectureCancelled({
    actor: req.user,
    lectureId: req.validated.params.id,
    reason: req.body.reason,
  });
  return sendSuccess(res, { lecture });
});

export const confirmCancelRequestController = asyncHandler(async (req, res) => {
  const lecture = await confirmCancelRequest({
    actorId: req.user._id,
    lectureId: req.validated.params.id,
    decision: req.body.decision,
  });
  return sendSuccess(res, { lecture });
});
