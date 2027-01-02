import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createFeePlanController,
  listFeePlansController,
  updateFeePlanController,
} from './feePlans.controller.js';
import {
  createFeePlanSchema,
  feePlanIdParamsSchema,
  listFeePlansQuerySchema,
  updateFeePlanSchema,
} from './feePlans.validation.js';

const router = Router();

// Admin full access; accountant read-only; teachers get 403.
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'accountant'),
  validate({ query: listFeePlansQuerySchema }),
  listFeePlansController
);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createFeePlanSchema }),
  createFeePlanController
);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: feePlanIdParamsSchema, body: updateFeePlanSchema }),
  updateFeePlanController
);

export default router;
