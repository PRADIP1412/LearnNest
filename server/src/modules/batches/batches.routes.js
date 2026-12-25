import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createBatchController,
  getBatchByIdController,
  listBatchesController,
  updateBatchController,
} from './batches.controller.js';
import {
  batchIdParamsSchema,
  createBatchSchema,
  listBatchesQuerySchema,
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

export default router;
