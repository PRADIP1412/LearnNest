import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createBookmark,
  deleteBookmark,
  listBookmarks,
} from '../../services/bookmarks.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const listQuery = z.object({
  kind: z.enum(['question', 'video']).optional(),
  refId: objectId.optional(),
});
const createBody = z.object({
  kind: z.enum(['question', 'video']),
  refId: objectId,
  youtubeId: z.string().trim().max(40).optional(),
  positionSec: z.coerce.number().min(0).max(86400).optional(),
  note: z.string().trim().max(500).optional(),
});
const idParams = z.object({ id: objectId });

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student'));

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const items = await listBookmarks({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items);
  })
);

router.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const bookmark = await createBookmark({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { bookmark }, { statusCode: 201 });
  })
);

router.delete(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteBookmark({ actor: req.user, bookmarkId: req.validated.params.id });
    return sendSuccess(res, data);
  })
);

export default router;
