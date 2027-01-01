import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  approveQuestion,
  createQuestion,
  getQuestionsCsvTemplate,
  getStaffQuestionImageUrl,
  importQuestionsFromCsv,
  listQuestions,
  retireQuestion,
  updateQuestion,
} from '../../services/questions.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });

const imageSchema = z
  .object({
    publicId: z.string().trim().min(1).max(300),
    name: z.string().trim().max(200).optional(),
  })
  .nullable()
  .optional();

const optionInput = z.union([
  z.string().trim().min(1).max(500),
  z.object({
    _id: objectId.optional(),
    text: z.string().trim().min(1).max(500),
  }),
]);

const QUESTION_TYPE_ENUM = z.enum([
  'single',
  'multiple',
  'truefalse',
  'numerical',
  'fillblank',
  'descriptive',
]);

const listQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  subjectId: objectId.optional(),
  topicId: objectId.optional(),
  type: QUESTION_TYPE_ENUM.optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  status: z.enum(['active', 'retired']).optional(),
  approved: z.enum(['true', 'false']).optional(),
  source: z.enum(['manual', 'csv', 'ai']).optional(),
  search: z.string().trim().max(120).optional(),
});

const createBody = z.object({
  subjectId: objectId,
  topicId: objectId,
  type: QUESTION_TYPE_ENUM,
  text: z.string().trim().min(2).max(4000),
  options: z.array(optionInput).max(6).optional(),
  correctIndices: z.array(z.number().int().min(0).max(5)).optional(),
  correctIds: z.array(objectId).optional(),
  numericalAnswer: z.string().trim().max(20).nullable().optional(),
  numericalTolerance: z.string().trim().max(20).nullable().optional(),
  acceptedAnswers: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  caseSensitive: z.boolean().optional(),
  modelAnswer: z.string().trim().max(4000).optional(),
  maxLength: z.coerce.number().int().min(100).max(5000).optional(),
  image: imageSchema,
  explanation: z.string().trim().max(4000).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
});

const updateBody = z.object({
  subjectId: objectId.optional(),
  topicId: objectId.optional(),
  type: QUESTION_TYPE_ENUM.optional(),
  text: z.string().trim().min(2).max(4000).optional(),
  options: z.array(optionInput).max(6).optional(),
  correctIndices: z.array(z.number().int().min(0).max(5)).optional(),
  correctIds: z.array(objectId).optional(),
  numericalAnswer: z.string().trim().max(20).nullable().optional(),
  numericalTolerance: z.string().trim().max(20).nullable().optional(),
  acceptedAnswers: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  caseSensitive: z.boolean().optional(),
  modelAnswer: z.string().trim().max(4000).optional(),
  maxLength: z.coerce.number().int().min(100).max(5000).optional(),
  image: imageSchema,
  explanation: z.string().trim().max(4000).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
});

const importBody = z.object({
  subjectId: objectId,
  csvText: z.string().min(1).max(900000),
  mode: z.enum(['preview', 'commit']).default('preview'),
});

const idParams = z.object({ id: objectId });

const router = Router();
// Strict: Students and Parents NEVER access the question bank (Correction #6)!
router.use(auth, requirePasswordChanged, requireRole('admin', 'teacher'));

router.get('/template', (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="questions-template.csv"');
  return res.status(200).send(getQuestionsCsvTemplate());
});

router.post(
  '/import',
  validate({ body: importBody }),
  asyncHandler(async (req, res) => {
    const result = await importQuestionsFromCsv({
      actor: req.user,
      ...req.validated.body,
    });
    return sendSuccess(res, result);
  })
);

router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listQuestions({
      actor: req.user,
      query: req.validated.query,
    });
    return sendSuccess(res, items, { meta });
  })
);

router.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const question = await createQuestion({
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, { question }, { statusCode: 201 });
  })
);

router.get(
  '/:id/image',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getStaffQuestionImageUrl({
      actor: req.user,
      questionId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.patch(
  '/:id',
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const data = await updateQuestion({
      actor: req.user,
      questionId: req.validated.params.id,
      data: req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/approve',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await approveQuestion({
      actor: req.user,
      questionId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

router.delete(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await retireQuestion({
      actor: req.user,
      questionId: req.validated.params.id,
    });
    return sendSuccess(res, data);
  })
);

export default router;
