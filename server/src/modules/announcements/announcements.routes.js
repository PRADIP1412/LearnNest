import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementById,
  listAnnouncements,
  updateAnnouncement,
} from '../../services/announcements.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const createSchema = z.object({
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(2).max(4000),
  batchIds: z.array(objectId).max(50).optional(),
  roles: z.array(z.enum(['admin', 'teacher', 'student', 'parent'])).max(4).optional(),
  pinned: z.boolean().optional(),
  // Addition #3: off by default
  sendEmail: z.boolean().optional().default(false),
});

const updateSchema = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    body: z.string().trim().min(2).max(4000).optional(),
    pinned: z.boolean().optional(),
  })
  .strict();

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  validate({
    query: z.object({
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      batchId: objectId.optional(),
      search: z.string().trim().max(100).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const result = await listAnnouncements({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.get(
  '/:id',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getAnnouncementById({ actor: req.user, id: req.validated.params.id });
    return sendSuccess(res, data);
  })
);

router.post(
  '/',
  requireRole('admin', 'teacher'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const data = await createAnnouncement({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, data, { statusCode: 201 });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }), body: updateSchema }),
  asyncHandler(async (req, res) => {
    const announcement = await updateAnnouncement({
      actor: req.user,
      id: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { announcement });
  })
);

router.delete(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await deleteAnnouncement({ actor: req.user, id: req.validated.params.id });
    return sendSuccess(res, data);
  })
);

export default router;
