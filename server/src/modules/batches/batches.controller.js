import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createBatch,
  getBatchById,
  getBatchProgress,
  listBatches,
  saveBatchPreviouslyCovered,
  saveBatchSlots,
  saveBatchSubjectTargets,
  updateBatch,
} from './batches.service.js';

export const listBatchesController = asyncHandler(async (req, res) => {
  const { batches, meta } = await listBatches({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { batches }, { meta });
});

export const getBatchByIdController = asyncHandler(async (req, res) => {
  const batch = await getBatchById({
    batchId: req.validated.params.id,
    user: req.user,
  });
  return sendSuccess(res, { batch });
});

export const createBatchController = asyncHandler(async (req, res) => {
  const batch = await createBatch({
    actorId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, { batch }, { statusCode: 201 });
});

export const updateBatchController = asyncHandler(async (req, res) => {
  const batch = await updateBatch({
    actorId: req.user._id,
    batchId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { batch });
});

export const saveBatchSlotsController = asyncHandler(async (req, res) => {
  const result = await saveBatchSlots({
    actorId: req.user._id,
    batchId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, result);
});

export const getBatchProgressController = asyncHandler(async (req, res) => {
  const progress = await getBatchProgress({
    batchId: req.validated.params.id,
    subjectId: req.validated.query.subjectId,
    user: req.user,
  });
  return sendSuccess(res, { progress });
});

export const saveBatchPreviouslyCoveredController = asyncHandler(async (req, res) => {
  const batch = await saveBatchPreviouslyCovered({
    actorId: req.user._id,
    batchId: req.validated.params.id,
    items: req.body.items,
  });
  return sendSuccess(res, { batch });
});

export const saveBatchSubjectTargetsController = asyncHandler(async (req, res) => {
  const batch = await saveBatchSubjectTargets({
    actorId: req.user._id,
    batchId: req.validated.params.id,
    targets: req.body.targets,
  });
  return sendSuccess(res, { batch });
});
