import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createLeaveController,
  decideLeaveController,
  getLeaveByIdController,
  listLeavesController,
} from './leaves.controller.js';
import {
  createLeaveSchema,
  decideLeaveSchema,
  leaveIdParamsSchema,
  listLeavesQuerySchema,
} from './leaves.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher'));

router.get('/', validate({ query: listLeavesQuerySchema }), listLeavesController);
router.post('/', validate({ body: createLeaveSchema }), createLeaveController);
router.get('/:id', validate({ params: leaveIdParamsSchema }), getLeaveByIdController);
router.patch(
  '/:id',
  validate({ params: leaveIdParamsSchema, body: decideLeaveSchema }),
  decideLeaveController
);

export default router;
