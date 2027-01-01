import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  addDoubtReply,
  createDoubt,
  findSimilarSharedDoubts,
  getDoubtById,
  getDoubtImageUrl,
  getDoubtReplyFileUrl,
  getDoubtResponseTimes,
  listDoubts,
  listSharedDoubts,
  resolveDoubt,
  shareDoubt,
  toggleReplyHelpful,
  unshareDoubt,
  unshareSharedDoubtById,
  updateDoubt,
} from '../../services/doubts.service.js';
import { isValidDateString } from '../../utils/date.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const dateStr = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const similarBody = z.object({
  subjectId: objectId,
  topicId: objectId.nullable().optional(),
  title: z.string().trim().max(200).optional(),
  text: z.string().trim().max(4000).optional(),
  excludeDoubtId: objectId.optional(),
});

const shareBody = z.object({
  title: z.string().trim().min(2).max(200),
  questionText: z.string().trim().min(2).max(4000),
  answerText: z.string().trim().min(2).max(4000),
});

const sharedListQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  subjectId: objectId.optional(),
  search: z.string().trim().max(120).optional(),
});

const responseTimesQuery = z.object({
  fromDate: dateStr.optional(),
  toDate: dateStr.optional(),
  subjectId: objectId.optional(),
  teacherId: objectId.optional(),
});

const fileRefSchema = z.object({
  publicId: z.string().trim().min(1).max(300),
  name: z.string().trim().max(200).optional(),
});

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(['pending', 'assigned', 'answered', 'resolved']).optional(),
  subjectId: objectId.optional(),
  batchId: objectId.optional(),
  search: z.string().trim().max(120).optional(),
  unansweredOnly: z.enum(['true', 'false']).optional(),
  onLeaveOnly: z.enum(['true', 'false']).optional(),
});

const createBody = z.object({
  subjectId: objectId,
  topicId: objectId.nullable().optional(),
  title: z.string().trim().min(2).max(200),
  text: z.string().trim().max(4000).optional(),
  images: z.array(fileRefSchema).max(3).optional(),
  sourceRef: z
    .object({
      kind: z.enum(['missed_topic', 'recording', 'test_question']),
      refId: objectId,
      label: z.string().trim().max(200).optional(),
    })
    .nullable()
    .optional(),
});

const updateBody = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  text: z.string().trim().max(4000).optional(),
  topicId: objectId.nullable().optional(),
  images: z.array(fileRefSchema).max(3).optional(),
  assignedTo: objectId.optional(),
});

const replyBody = z.object({
  text: z.string().trim().max(2000).optional(),
  file: fileRefSchema.nullable().optional(),
});

const helpfulBody = z.object({
  helpful: z.boolean(),
});

const router = Router();
// Strict: parents cannot access doubts!
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher', 'student'));

// Static routes MUST be registered BEFORE /:id (Addition #4)!
router.post(
  '/similar',
  validate({ body: similarBody }),
  asyncHandler(async (req, res) => {
    const items = await findSimilarSharedDoubts({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, items);
  })
);

router.get(
  '/shared',
  requireRole('admin', 'teacher'),
  validate({ query: sharedListQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listSharedDoubts({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items, { meta });
  })
);

router.delete(
  '/shared/:sharedId',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ sharedId: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await unshareSharedDoubtById({
      actor: req.user,
      sharedId: req.validated.params.sharedId,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/response-times',
  requireRole('admin', 'teacher'),
  validate({ query: responseTimesQuery }),
  asyncHandler(async (req, res) => {
    const data = await getDoubtResponseTimes({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, data);
  })
);

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listDoubts({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, items, { meta });
  })
);

router.post(
  '/',
  requireRole('student'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const doubt = await createDoubt({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, { doubt }, { statusCode: 201 });
  })
);

router.get(
  '/:id',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const doubt = await getDoubtById({ actor: req.user, doubtId: req.validated.params.id });
    return sendSuccess(res, { doubt });
  })
);

router.post(
  '/:id/share',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }), body: shareBody }),
  asyncHandler(async (req, res) => {
    const shared = await shareDoubt({
      actor: req.user,
      doubtId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { shared }, { statusCode: 201 });
  })
);

router.delete(
  '/:id/share',
  requireRole('admin', 'teacher'),
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await unshareDoubt({
      actor: req.user,
      doubtId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.patch(
  '/:id',
  validate({ params: z.object({ id: objectId }), body: updateBody }),
  asyncHandler(async (req, res) => {
    const doubt = await updateDoubt({
      actor: req.user,
      doubtId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { doubt });
  })
);

router.post(
  '/:id/replies',
  validate({ params: z.object({ id: objectId }), body: replyBody }),
  asyncHandler(async (req, res) => {
    const doubt = await addDoubtReply({
      actor: req.user,
      doubtId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, { doubt }, { statusCode: 201 });
  })
);

router.patch(
  '/:id/replies/:replyId',
  validate({ params: z.object({ id: objectId, replyId: objectId }), body: helpfulBody }),
  asyncHandler(async (req, res) => {
    const doubt = await toggleReplyHelpful({
      actor: req.user,
      doubtId: req.validated.params.id,
      replyId: req.validated.params.replyId,
      helpful: req.validated.body.helpful,
    });
    return sendSuccess(res, { doubt });
  })
);

router.post(
  '/:id/resolve',
  validate({ params: z.object({ id: objectId }) }),
  asyncHandler(async (req, res) => {
    const doubt = await resolveDoubt({ actor: req.user, doubtId: req.validated.params.id });
    return sendSuccess(res, { doubt });
  })
);

router.get(
  '/:id/images/:index',
  validate({ params: z.object({ id: objectId, index: z.coerce.number().int().min(0).max(2) }) }),
  asyncHandler(async (req, res) => {
    const data = await getDoubtImageUrl({
      actor: req.user,
      doubtId: req.validated.params.id,
      index: req.validated.params.index,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/replies/:replyId/file',
  validate({ params: z.object({ id: objectId, replyId: objectId }) }),
  asyncHandler(async (req, res) => {
    const data = await getDoubtReplyFileUrl({
      actor: req.user,
      doubtId: req.validated.params.id,
      replyId: req.validated.params.replyId,
    });
    return sendSuccess(res, data);
  })
);

export default router;
