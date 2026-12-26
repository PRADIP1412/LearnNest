import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { createFeePlan, listFeePlans, updateFeePlan } from './feePlans.service.js';

export const listFeePlansController = asyncHandler(async (req, res) => {
  const { feePlans, meta } = await listFeePlans(req.validated.query);
  return sendSuccess(res, { feePlans }, { meta });
});

export const createFeePlanController = asyncHandler(async (req, res) => {
  const feePlan = await createFeePlan({
    actorId: req.user._id,
    data: req.validated.body,
  });
  return sendSuccess(res, { feePlan }, { statusCode: 201 });
});

export const updateFeePlanController = asyncHandler(async (req, res) => {
  const feePlan = await updateFeePlan({
    actorId: req.user._id,
    feePlanId: req.validated.params.id,
    data: req.validated.body,
  });
  return sendSuccess(res, { feePlan });
});
