import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createDppFromWeakTopics,
  createRevisionQuiz,
  getRevisionOverview,
} from '../../services/revision.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('student', 'teacher', 'admin'),
  validate({
    query: z.object({
      batchId: objectId.optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const data = await getRevisionOverview({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, data);
  })
);

router.post(
  '/quiz',
  requireRole('student'),
  validate({
    body: z
      .object({
        topicIds: z.array(objectId).max(10).optional(),
      })
      .optional(),
  }),
  asyncHandler(async (req, res) => {
    const data = await createRevisionQuiz({
      student: req.user,
      topicIds: req.validated.body?.topicIds || [],
    });
    return sendSuccess(res, data, { statusCode: data.created ? 201 : 200 });
  })
);

router.post(
  '/dpp',
  requireRole('teacher', 'admin'),
  validate({
    body: z.object({
      batchId: objectId,
      subjectId: objectId,
      topicIds: z.array(objectId).max(10).optional(),
      count: z.coerce.number().int().min(1).max(20).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const data = await createDppFromWeakTopics({
      actor: req.user,
      ...req.validated.body,
    });
    return sendSuccess(res, data, { statusCode: 201 });
  })
);

export default router;
