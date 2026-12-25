import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createBatchController,
  getBatchByIdController,
  getBatchProgressController,
  listBatchesController,
  saveBatchPreviouslyCoveredController,
  saveBatchSlotsController,
  saveBatchSubjectTargetsController,
  updateBatchController,
} from './batches.controller.js';
import {
  batchIdParamsSchema,
  batchProgressQuerySchema,
  createBatchSchema,
  listBatchesQuerySchema,
  saveBatchSlotsSchema,
  savePreviouslyCoveredSchema,
  saveSubjectTargetsSchema,
  updateBatchSchema,
} from './batches.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listBatchesQuerySchema }), listBatchesController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createBatchSchema }),
  createBatchController
);
router.get('/:id', validate({ params: batchIdParamsSchema }), getBatchByIdController);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: updateBatchSchema }),
  updateBatchController
);
router.put(
  '/:id/slots',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: saveBatchSlotsSchema }),
  saveBatchSlotsController
);
router.get(
  '/:id/progress',
  validate({ params: batchIdParamsSchema, query: batchProgressQuerySchema }),
  getBatchProgressController
);
router.put(
  '/:id/previously-covered',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: savePreviouslyCoveredSchema }),
  saveBatchPreviouslyCoveredController
);
router.put(
  '/:id/subject-targets',
  requireRole('admin'),
  validate({ params: batchIdParamsSchema, body: saveSubjectTargetsSchema }),
  saveBatchSubjectTargetsController
);

export default router;
