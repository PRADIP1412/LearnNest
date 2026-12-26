import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  deleteConversationMessage,
  listConversationMessages,
  sendConversationMessage,
} from '../../services/chat.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const convIdParams = z.object({ id: objectId });
const msgDeleteParams = z.object({ id: objectId, messageId: objectId });
const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const sendBody = z.object({
  text: z.string().trim().min(1, { error: 'Message cannot be empty' }).max(1000),
});

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student', 'parent'));

router.get(
  '/:id/messages',
  validate({ params: convIdParams, query: listQuery }),
  asyncHandler(async (req, res) => {
    const result = await listConversationMessages({
      conversationId: req.validated.params.id,
      query: req.validated.query,
      actor: req.user,
    });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.post(
  '/:id/messages',
  validate({ params: convIdParams, body: sendBody }),
  asyncHandler(async (req, res) => {
    const message = await sendConversationMessage({
      conversationId: req.validated.params.id,
      text: req.validated.body.text,
      actor: req.user,
    });
    return sendSuccess(res, { message }, { statusCode: 201 });
  })
);

router.delete(
  '/:id/messages/:messageId',
  validate({ params: msgDeleteParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteConversationMessage({
      conversationId: req.validated.params.id,
      messageId: req.validated.params.messageId,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

export default router;
