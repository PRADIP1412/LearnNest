import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  confirmCancelRequest,
  createExtraLecture,
  getLectureById,
  getLectureStudents,
  listLectures,
  logLectureCoverage,
  reportLectureCancelled,
  updateLecture,
} from './lectures.service.js';
import {
  applyBulkCoverActions,
  applyCoverAction,
  getNeedsCoverList,
} from '../../services/cover.service.js';
import {
  getLectureAttendanceView,
  saveLectureAttendance,
} from '../../services/attendance.service.js';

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

export const getNeedsCoverController = asyncHandler(async (req, res) => {
  const data = await getNeedsCoverList(req.validated.query);
  return sendSuccess(res, data);
});

export const applyCoverActionController = asyncHandler(async (req, res) => {
  const result = await applyCoverAction({
    actorId: req.user._id,
    lectureId: req.validated.params.id,
    action: req.body.action,
    substituteTeacherId: req.body.substituteTeacherId || null,
    reason: req.body.reason || '',
  });
  return sendSuccess(res, result);
});

export const applyBulkCoverController = asyncHandler(async (req, res) => {
  const results = await applyBulkCoverActions({
    actorId: req.user._id,
    items: req.body.items,
  });
  return sendSuccess(res, { results });
});

export const getLectureStudentsController = asyncHandler(async (req, res) => {
  const data = await getLectureStudents({
    lectureId: req.validated.params.id,
    user: req.user,
  });
  return sendSuccess(res, data);
});

export const getLectureAttendanceController = asyncHandler(async (req, res) => {
  const data = await getLectureAttendanceView({
    actor: req.user,
    lectureId: req.validated.params.id,
  });
  return sendSuccess(res, data);
});

export const saveLectureAttendanceController = asyncHandler(async (req, res) => {
  const data = await saveLectureAttendance({
    actor: req.user,
    lectureId: req.validated.params.id,
    data: req.validated.body,
  });
  return sendSuccess(res, data);
});
