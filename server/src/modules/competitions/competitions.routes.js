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
  cancelCompetition,
  createCompetition,
  finaliseCompetition,
  getCompetitionById,
  listCompetitions,
} from '../../services/gamification.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const dateStr = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(['active', 'finalised', 'cancelled']).optional(),
  courseId: objectId.optional(),
});

const createBody = z.object({
  title: z.string().trim().min(2).max(120),
  courseId: objectId,
  batchIds: z.array(objectId).min(2).max(50),
  startDate: dateStr,
  endDate: dateStr,
});

const cancelBody = z.object({
  reason: z.string().trim().max(500).optional(),
});

const router = Router();
// Strict: parents cannot access batch competitions!
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student'));

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listCompetitions({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items, { meta });
  })
);

router.post(
  '/',
  requireRole('admin'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const created = await createCompetition({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, created, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getCompetitionById({
      actor: req.user,
      competitionId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/finalise',
  requireRole('admin'),
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await finaliseCompetition({
      actor: req.user,
      competitionId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/cancel',
  requireRole('admin'),
  validate({ params: z.object({ id: objectId }), body: cancelBody }),
  asyncHandler(async (req, res) => {
    const data = await cancelCompetition({
      actor: req.user,
      competitionId: req.validated.params.id,
      reason: req.validated.body.reason,
    });
    return sendSuccess(res, data);
  })
);

export default router;
