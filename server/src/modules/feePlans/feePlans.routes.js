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

// Admin only — teachers get 403 on all fee endpoints!
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get('/', validate({ query: listFeePlansQuerySchema }), listFeePlansController);
router.post('/', validate({ body: createFeePlanSchema }), createFeePlanController);
router.patch(
  '/:id',
  validate({ params: feePlanIdParamsSchema, body: updateFeePlanSchema }),
  updateFeePlanController
);

export default router;
