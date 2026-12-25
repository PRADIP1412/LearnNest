import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createLeave,
  decideOrCancelLeave,
  getLeaveById,
  listLeaves,
} from './leaves.service.js';

export const listLeavesController = asyncHandler(async (req, res) => {
  const { leaves, meta } = await listLeaves({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { leaves }, { meta });
});

export const getLeaveByIdController = asyncHandler(async (req, res) => {
  const result = await getLeaveById({
    leaveId: req.validated.params.id,
    user: req.user,
  });
  return sendSuccess(res, result);
});

export const createLeaveController = asyncHandler(async (req, res) => {
  const result = await createLeave({
    actor: req.user,
    data: req.body,
  });
  return sendSuccess(res, result, { statusCode: 201 });
});

export const decideLeaveController = asyncHandler(async (req, res) => {
  const result = await decideOrCancelLeave({
    actor: req.user,
    leaveId: req.validated.params.id,
    action: req.body.action,
    restoreCancelledClasses: req.body.restoreCancelledClasses,
  });
  return sendSuccess(res, result);
});
