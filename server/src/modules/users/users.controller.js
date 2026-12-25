import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  addStudentRemark,
  adminResetUserPassword,
  createUser,
  getUserById,
  listUsers,
  updateUser,
} from './users.service.js';

export const listUsersController = asyncHandler(async (req, res) => {
  const { users, meta } = await listUsers(req.validated.query, req.user);
  return sendSuccess(res, { users }, { meta });
});

export const createUserController = asyncHandler(async (req, res) => {
  const result = await createUser({
    actorId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, result, { statusCode: 201 });
});

export const getUserByIdController = asyncHandler(async (req, res) => {
  const user = await getUserById(req.validated.params.id, req.user);
  return sendSuccess(res, { user });
});

export const updateUserController = asyncHandler(async (req, res) => {
  const user = await updateUser({
    actorId: req.user._id,
    userId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { user });
});

export const resetUserPasswordController = asyncHandler(async (req, res) => {
  const result = await adminResetUserPassword({
    actorId: req.user._id,
    userId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});

export const addRemarkController = asyncHandler(async (req, res) => {
  const remark = await addStudentRemark({
    actor: req.user,
    studentId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { remark }, { statusCode: 201 });
});
