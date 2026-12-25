import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { createSubject, listSubjects, updateSubject } from './subjects.service.js';

export const listSubjectsController = asyncHandler(async (req, res) => {
  const { subjects, meta } = await listSubjects({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { subjects }, { meta });
});

export const createSubjectController = asyncHandler(async (req, res) => {
  const subject = await createSubject({ actorId: req.user._id, data: req.body });
  return sendSuccess(res, { subject }, { statusCode: 201 });
});

export const updateSubjectController = asyncHandler(async (req, res) => {
  const subject = await updateSubject({
    actorId: req.user._id,
    subjectId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { subject });
});
