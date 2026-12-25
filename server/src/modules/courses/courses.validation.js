import { z } from 'zod';
import { ARCHIVABLE_STATUSES } from '../../models/Course.js';

export const courseIdParamsSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid course ID' }),
});

export const listCoursesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(ARCHIVABLE_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});

export const createCourseSchema = z
  .object({
    name: z
      .string({ error: 'Course name is required' })
      .trim()
      .min(2, { error: 'Course name must be at least 2 characters' })
      .max(100),
    stream: z.string().trim().max(100).optional().default(''),
  })
  .strict();

export const updateCourseSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: 'Course name must be at least 2 characters' })
      .max(100)
      .optional(),
    stream: z.string().trim().max(100).optional(),
    status: z.enum(ARCHIVABLE_STATUSES).optional(),
  })
  .strict();
