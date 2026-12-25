import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { listActivityLogsController } from './activityLogs.controller.js';
import { listActivityLogsQuerySchema } from './activityLogs.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged, requireRole('admin'));
router.get('/', validate({ query: listActivityLogsQuerySchema }), listActivityLogsController);

export default router;
