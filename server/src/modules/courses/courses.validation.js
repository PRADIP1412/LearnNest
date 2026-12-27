import { z } from 'zod';
import { ARCHIVABLE_STATUSES, COURSE_MEDIUMS } from '../../models/Course.js';
import {
  makeAcademicEntityNameSchema,
  makeOptionalStreamSchema,
} from '../../utils/academics.js';

export const courseIdParamsSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid course ID' }),
});

export const listCoursesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(20),
  status: z.enum(ARCHIVABLE_STATUSES).optional(),
  medium: z.enum(COURSE_MEDIUMS).optional(),
  search: z.string().trim().max(100).optional(),
});

export const createCourseSchema = z
  .object({
    name: makeAcademicEntityNameSchema('Course name'),
    stream: makeOptionalStreamSchema().optional().default(''),
    medium: z.enum(COURSE_MEDIUMS).optional().default('English'),
  })
  .strict();

export const updateCourseSchema = z
  .object({
    name: makeAcademicEntityNameSchema('Course name').optional(),
    stream: makeOptionalStreamSchema().optional(),
    medium: z.enum(COURSE_MEDIUMS).optional(),
    status: z.enum(ARCHIVABLE_STATUSES).optional(),
  })
  .strict();
