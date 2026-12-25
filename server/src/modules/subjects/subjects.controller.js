import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  compareSyllabusDraft,
  confirmSyllabusDraft,
  createSubject,
  discardSyllabusDraft,
  extractSyllabusDraft,
  getSubjectById,
  listSubjects,
  saveSyllabusDraft,
  updateSubject,
} from './subjects.service.js';

export const listSubjectsController = asyncHandler(async (req, res) => {
  const { subjects, meta } = await listSubjects({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { subjects }, { meta });
});

export const getSubjectByIdController = asyncHandler(async (req, res) => {
  const subject = await getSubjectById({
    subjectId: req.validated.params.id,
    user: req.user,
  });
  return sendSuccess(res, { subject });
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

export const extractSyllabusController = asyncHandler(async (req, res) => {
  const result = await extractSyllabusDraft({
    actorId: req.user._id,
    subjectId: req.validated.params.id,
    publicId: req.body.publicId,
    fileName: req.body.fileName,
  });
  return sendSuccess(res, result);
});

export const saveSyllabusDraftController = asyncHandler(async (req, res) => {
  const result = await saveSyllabusDraft({
    actorId: req.user._id,
    subjectId: req.validated.params.id,
    expectedRevision: req.body.expectedRevision,
    units: req.body.units,
  });
  return sendSuccess(res, result);
});

export const compareSyllabusController = asyncHandler(async (req, res) => {
  const result = await compareSyllabusDraft({
    subjectId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});

export const confirmSyllabusController = asyncHandler(async (req, res) => {
  const subject = await confirmSyllabusDraft({
    actorId: req.user._id,
    subjectId: req.validated.params.id,
    expectedRevision: req.body.expectedRevision,
  });
  return sendSuccess(res, { subject });
});

export const discardSyllabusDraftController = asyncHandler(async (req, res) => {
  const result = await discardSyllabusDraft({
    actorId: req.user._id,
    subjectId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});
