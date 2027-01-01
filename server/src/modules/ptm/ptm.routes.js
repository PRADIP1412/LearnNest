import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import {
  bookPtmSlot,
  cancelPtmSlot,
  completePtmSlot,
  createPtmSlot,
  deleteAvailablePtmSlot,
  listPtmSlots,
  listTeachersForParentChild,
} from '../../services/ptm.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const dateStr = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  date: dateStr.optional(),
  fromDate: dateStr.optional(),
  toDate: dateStr.optional(),
  teacherId: objectId.optional(),
  childId: objectId.optional(),
  status: z.enum(['available', 'booked', 'completed', 'cancelled']).optional(),
});

const createBody = z.object({
  teacherId: objectId.optional(),
  date: dateStr,
  startMin: z.coerce.number().int().min(0).max(1439),
  endMin: z.coerce.number().int().min(1).max(1440),
  mode: z.enum(['in_person', 'phone', 'online']),
  locationOrLink: z.string().trim().max(300).optional(),
});

const bookBody = z.object({
  studentId: objectId,
  note: z.string().trim().max(500).optional(),
});

const cancelBody = z.object({
  reason: z.string().trim().max(300).optional(),
});

const router = Router();
// Strict: students cannot access parent-teacher meetings!
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'parent'));

router.get(
  '/teachers',
  requireRole('parent'),
  validate({ query: z.object({ childId: objectId.optional() }) }),
  asyncHandler(async (req, res) => {
    const data = await listTeachersForParentChild({
      actor: req.user,
      childId: req.validated.query.childId || null,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/slots',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listPtmSlots({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items, { meta });
  })
);

router.post(
  '/slots',
  requireRole('admin', 'teacher'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const slot = await createPtmSlot({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, slot, { statusCode: 201 });
  })
);

router.post(
  '/slots/:id/book',
  requireRole('parent'),
  validate({ params: z.object({ id: objectId }), body: bookBody }),
  asyncHandler(async (req, res) => {
    const slot = await bookPtmSlot({
      actor: req.user,
      slotId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, slot);
  })
);

router.post(
  '/slots/:id/cancel',
  validate({ params: z.object({ id: objectId }), body: cancelBody }),
  asyncHandler(async (req, res) => {
    const data = await cancelPtmSlot({
      actor: req.user,
      slotId: req.validated.params.id,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/slots/:id/complete',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await completePtmSlot({
      actor: req.user,
      slotId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.delete(
  '/slots/:id',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await deleteAvailablePtmSlot({
      actor: req.user,
      slotId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

export default router;
