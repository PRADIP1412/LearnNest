import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { getMeProfile, updateMeProfile } from './me.service.js';

export const getMeController = asyncHandler(async (req, res) => {
  const user = await getMeProfile(req.user._id);
  return sendSuccess(res, { user });
});

export const patchMeController = asyncHandler(async (req, res) => {
  const user = await updateMeProfile({
    userId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, { user });
});
