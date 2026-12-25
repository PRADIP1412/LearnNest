import { z } from 'zod';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const topicInputSchema = z
  .object({
    _id: objectIdSchema.optional(),
    name: z
      .string({ error: 'Topic name is required' })
      .trim()
      .min(1, { error: 'Topic name is required' })
      .max(120),
    order: z.coerce.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const subjectIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listSubjectsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  courseId: objectIdSchema.optional(),
  status: z.enum(['active', 'archived']).optional(),
  search: z.string().trim().max(100).optional(),
});

export const createSubjectSchema = z
  .object({
    courseId: objectIdSchema,
    name: z
      .string({ error: 'Subject name is required' })
      .trim()
      .min(2, { error: 'Subject name must be at least 2 characters' })
      .max(100),
    topics: z.array(topicInputSchema).max(200).optional().default([]),
  })
  .strict();

export const updateSubjectSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: 'Subject name must be at least 2 characters' })
      .max(100)
      .optional(),
    topics: z.array(topicInputSchema).max(200).optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict();
