import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  changePassword,
  loginUser,
  logoutAllDevices,
  requestPasswordReset,
  resetPassword,
} from './auth.service.js';

export const loginController = asyncHandler(async (req, res) => {
  const result = await loginUser(req.body);
  return sendSuccess(res, result);
});

export const forgotPasswordController = asyncHandler(async (req, res) => {
  const result = requestPasswordReset(req.body);
  return sendSuccess(res, result);
});

export const resetPasswordController = asyncHandler(async (req, res) => {
  const result = await resetPassword(req.body);
  return sendSuccess(res, result);
});

export const changePasswordController = asyncHandler(async (req, res) => {
  const result = await changePassword({
    userId: req.user._id,
    currentPassword: req.body.currentPassword,
    newPassword: req.body.newPassword,
  });
  return sendSuccess(res, result);
});

export const logoutAllController = asyncHandler(async (req, res) => {
  const result = await logoutAllDevices({ userId: req.user._id });
  return sendSuccess(res, result);
});
