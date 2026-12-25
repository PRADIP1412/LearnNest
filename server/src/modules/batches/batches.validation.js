import { z } from 'zod';
import { isValidDateString } from '../../utils/date.js';
import { isValidAcademicYear } from '../../utils/academics.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateStringSchema = z
  .union([
    z.literal(''),
    z.string().refine((val) => isValidDateString(val), {
      error: 'Date must be a valid YYYY-MM-DD value',
    }),
  ])
  .optional();

const academicYearSchema = z
  .string({ error: 'Academic year is required' })
  .trim()
  .refine((val) => isValidAcademicYear(val), {
    error: 'Academic year must use consecutive YYYY-YY format (e.g. 2026-27)',
  });

const teachingEntrySchema = z
  .object({
    subjectId: objectIdSchema,
    teacherId: objectIdSchema,
  })
  .strict();

export const batchIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listBatchesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  courseId: objectIdSchema.optional(),
  academicYear: z.string().trim().max(20).optional(),
  status: z.enum(['active', 'archived']).optional(),
  search: z.string().trim().max(100).optional(),
  studentId: objectIdSchema.optional(),
});

export const createBatchSchema = z
  .object({
    courseId: objectIdSchema,
    name: z
      .string({ error: 'Batch name is required' })
      .trim()
      .min(2, { error: 'Batch name must be at least 2 characters' })
      .max(100),
    academicYear: academicYearSchema,
    capacity: z.coerce
      .number({ error: 'Capacity is required' })
      .int({ error: 'Capacity must be a whole number' })
      .min(1, { error: 'Capacity must be at least 1' })
      .max(1000),
    startDate: dateStringSchema,
    endDate: dateStringSchema,
    teaching: z.array(teachingEntrySchema).max(50).optional().default([]),
  })
  .strict();

export const updateBatchSchema = z
  .object({
    courseId: objectIdSchema.optional(),
    name: z
      .string()
      .trim()
      .min(2, { error: 'Batch name must be at least 2 characters' })
      .max(100)
      .optional(),
    academicYear: academicYearSchema.optional(),
    capacity: z.coerce.number().int().min(1).max(1000).optional(),
    startDate: dateStringSchema,
    endDate: dateStringSchema,
    status: z.enum(['active', 'archived']).optional(),
    teaching: z.array(teachingEntrySchema).max(50).optional(),
  })
  .strict();
