import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  createEventController,
  deleteEventController,
  listEventsController,
  updateEventController,
} from './events.controller.js';
import {
  createEventSchema,
  eventIdParamsSchema,
  listEventsQuerySchema,
  updateEventSchema,
} from './events.validation.js';

const router = Router();

router.use(auth, requirePasswordChanged);

router.get('/', validate({ query: listEventsQuerySchema }), listEventsController);
router.post(
  '/',
  requireRole('admin'),
  validate({ body: createEventSchema }),
  createEventController
);
router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: eventIdParamsSchema, body: updateEventSchema }),
  updateEventController
);
router.delete(
  '/:id',
  requireRole('admin'),
  validate({ params: eventIdParamsSchema }),
  deleteEventController
);

export default router;
