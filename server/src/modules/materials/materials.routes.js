import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createMaterial,
  getMaterialFileLink,
  hideMaterial,
  listMaterials,
  updateMaterial,
} from '../../services/materials.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const fileInput = z.object({
  publicId: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(160),
});

const listQuery = z.object({
  batchId: objectId.optional(),
  subjectId: objectId.optional(),
  topicId: objectId.optional(),
  kind: z.enum(['note', 'formula', 'pyq']).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createBody = z.object({
  title: z.string().trim().min(2).max(160),
  kind: z.enum(['note', 'formula', 'pyq']),
  subjectId: objectId,
  batchIds: z.array(objectId).min(1).max(50),
  unitId: objectId.nullable().optional(),
  topicId: objectId.nullable().optional(),
  files: z.array(fileInput).min(1).max(5),
});

const updateBody = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  kind: z.enum(['note', 'formula', 'pyq']).optional(),
  batchIds: z.array(objectId).min(1).max(50).optional(),
  unitId: objectId.nullable().optional(),
  topicId: objectId.nullable().optional(),
  files: z.array(fileInput).min(1).max(5).optional(),
});

const idParams = z.object({ id: objectId });
const fileParams = z.object({ id: objectId, index: z.coerce.number().int().min(0).max(4) });

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'teacher', 'student'),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const result = await listMaterials({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.post(
  '/',
  requireRole('admin', 'teacher'),
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const data = await createMaterial({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, data, { statusCode: 201 });
  })
);

router.patch(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const data = await updateMaterial({
      materialId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

router.delete(
  '/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await hideMaterial({ materialId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/files/:index',
  requireRole('admin', 'teacher', 'student'),
  validate({ params: fileParams }),
  asyncHandler(async (req, res) => {
    const data = await getMaterialFileLink({
      materialId: req.validated.params.id,
      fileIndex: req.validated.params.index,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

export default router;
