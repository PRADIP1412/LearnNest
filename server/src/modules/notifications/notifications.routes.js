import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  getUnreadNotificationCount,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/notification.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  validate({
    query: z.object({
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
      unreadOnly: z.enum(['true', 'false']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const result = await listUserNotifications({
      userId: req.user._id,
      query: req.validated.query,
    });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const unreadCount = await getUnreadNotificationCount(req.user._id);
    return sendSuccess(res, { unreadCount });
  })
);

router.post(
  '/read',
  validate({
    body: z
      .object({
        ids: z.array(objectId).max(100).optional(),
      })
      .optional(),
  }),
  asyncHandler(async (req, res) => {
    const data = await markAllNotificationsRead({
      userId: req.user._id,
      ids: req.validated.body?.ids || [],
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/read',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await markNotificationRead({
      userId: req.user._id,
      notificationId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

export default router;
