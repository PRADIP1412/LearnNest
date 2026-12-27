import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  generateQuestionDrafts,
  getAiStatusForUser,
  runStudentAiChat,
} from '../../services/ai.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

// STRICTLY reject client `system` messages (allow only `user` or `assistant`).
const chatHistoryTurnSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    text: z.string().trim().min(1).max(1500),
  })
  .strict();

const chatBodySchema = z
  .object({
    message: z.string().trim().min(1).max(1500),
    history: z.array(chatHistoryTurnSchema).max(10).optional(),
    subjectName: z.string().trim().max(80).optional(),
    topicName: z.string().trim().max(120).optional(),
  })
  .strict();

const questionGenSchema = z
  .object({
    subjectId: objectId,
    topicIds: z.array(objectId).min(1).max(5),
    type: z.enum(['single', 'multiple', 'truefalse']).default('single'),
    difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
    count: z.coerce.number().int().min(1).max(10).default(5),
  })
  .strict();

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/status',
  asyncHandler(async (req, res) => {
    const status = await getAiStatusForUser(req.user);
    return sendSuccess(res, status);
  })
);

router.post(
  '/chat',
  requireRole('student'),
  validate({ body: chatBodySchema }),
  asyncHandler(async (req, res) => {
    const data = await runStudentAiChat({
      user: req.user,
      ...req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/questions',
  requireRole('teacher', 'admin'),
  validate({ body: questionGenSchema }),
  asyncHandler(async (req, res) => {
    const data = await generateQuestionDrafts({
      actor: req.user,
      ...req.validated.body,
    });
    return sendSuccess(res, data, { statusCode: 201 });
  })
);

export default router;
