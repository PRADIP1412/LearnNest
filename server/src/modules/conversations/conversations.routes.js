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
  getChatMessageFileUrl,
  listConversationMessages,
  listEligibleChatContacts,
  listReportedMessages,
  listUserConversations,
  markConversationRead,
  openOrCreateConversation,
  reportConversationMessage,
  resolveReportedMessage,
  sendConversationMessage,
  toggleBatchChatMute,
  updateBatchChatSettings,
} from '../../services/chat.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const convIdParams = z.object({ id: objectId });
const msgParams = z.object({ id: objectId, messageId: objectId });
const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  before: objectId.optional(),
  after: objectId.optional(),
});
const openBody = z.object({
  kind: z.enum(['batch', 'direct']),
  batchId: objectId.optional(),
  targetUserId: objectId.optional(),
  studentId: objectId.optional(),
});
const sendBody = z.object({
  text: z.string().trim().max(1000).optional(),
  file: z
    .object({
      publicId: z.string().trim().min(1).max(300),
      name: z.string().trim().max(200).optional(),
    })
    .nullable()
    .optional(),
});

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student', 'parent'));

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await listUserConversations({ actor: req.user });
    return sendSuccess(res, items);
  })
);

router.get(
  '/contacts',
  asyncHandler(async (req, res) => {
    const data = await listEligibleChatContacts({ actor: req.user });
    return sendSuccess(res, data);
  })
);

// Correction #5: strictly ADMIN ONLY! Teachers can never see or close reports!
router.get(
  '/reports',
  requireRole('admin'),
  validate({ query: z.object({ status: z.enum(['open', 'dismissed', 'actioned']).optional() }) }),
  asyncHandler(async (req, res) => {
    const items = await listReportedMessages({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items);
  })
);

router.patch(
  '/reports/:messageId',
  requireRole('admin'),
  validate({
    params: z.object({ messageId: objectId }),
    body: z.object({ action: z.enum(['dismiss', 'delete']) }),
  }),
  asyncHandler(async (req, res) => {
    const data = await resolveReportedMessage({
      actor: req.user,
      messageId: req.validated.params.messageId,
      action: req.validated.body.action,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/',
  validate({ body: openBody }),
  asyncHandler(async (req, res) => {
    const conversation = await openOrCreateConversation({
      actor: req.user,
      ...req.validated.body,
    });
    return sendSuccess(res, { conversation }, { statusCode: 201 });
  })
);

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
      file: req.validated.body.file,
      actor: req.user,
    });
    return sendSuccess(res, { message }, { statusCode: 201 });
  })
);

router.post(
  '/:id/read',
  validate({ params: convIdParams }),
  asyncHandler(async (req, res) => {
    const data = await markConversationRead({
      conversationId: req.validated.params.id,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/settings',
  validate({ params: convIdParams, body: z.object({ teachersOnly: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    const data = await updateBatchChatSettings({
      conversationId: req.validated.params.id,
      teachersOnly: req.validated.body.teachersOnly,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/mute',
  validate({
    params: convIdParams,
    body: z.object({ studentId: objectId, muted: z.boolean() }),
  }),
  asyncHandler(async (req, res) => {
    const data = await toggleBatchChatMute({
      conversationId: req.validated.params.id,
      studentId: req.validated.body.studentId,
      muted: req.validated.body.muted,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/messages/:messageId/report',
  validate({
    params: msgParams,
    body: z.object({ reason: z.string().trim().min(2).max(500) }),
  }),
  asyncHandler(async (req, res) => {
    const data = await reportConversationMessage({
      conversationId: req.validated.params.id,
      messageId: req.validated.params.messageId,
      reason: req.validated.body.reason,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/messages/:messageId/file',
  validate({ params: msgParams }),
  asyncHandler(async (req, res) => {
    const data = await getChatMessageFileUrl({
      conversationId: req.validated.params.id,
      messageId: req.validated.params.messageId,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.delete(
  '/:id/messages/:messageId',
  validate({ params: msgParams }),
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
