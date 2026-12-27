import { z } from 'zod';
import { isValidDateString } from '../../utils/date.js';
import {
  isValidAcademicYear,
  makeAcademicEntityNameSchema,
} from '../../utils/academics.js';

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

const requiredDateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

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
  limit: z.coerce.number().int().min(1).max(500).default(20),
  courseId: objectIdSchema.optional(),
  medium: z.enum(['English', 'Gujarati']).optional(),
  standard: z.string().trim().max(60).optional(),
  academicYear: z.string().trim().max(20).optional(),
  status: z.enum(['active', 'archived']).optional(),
  search: z.string().trim().max(100).optional(),
  studentId: objectIdSchema.optional(),
});

export const createBatchSchema = z
  .object({
    courseId: objectIdSchema,
    name: makeAcademicEntityNameSchema('Batch name'),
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
    name: makeAcademicEntityNameSchema('Batch name').optional(),
    academicYear: academicYearSchema.optional(),
    capacity: z.coerce.number().int().min(1).max(1000).optional(),
    startDate: dateStringSchema,
    endDate: dateStringSchema,
    status: z.enum(['active', 'archived']).optional(),
    teaching: z.array(teachingEntrySchema).max(50).optional(),
  })
  .strict();

const slotInputSchema = z
  .object({
    _id: objectIdSchema.optional(),
    day: z.coerce.number().int().min(1).max(7),
    startMin: z.coerce.number().int().min(0).max(1439),
    endMin: z.coerce.number().int().min(1).max(1440),
    subjectId: objectIdSchema,
  })
  .strict()
  .refine((val) => val.endMin > val.startMin, {
    error: 'Slot must end after it starts on the same day',
    path: ['endMin'],
  });

export const saveBatchSlotsSchema = z
  .object({
    expectedRevision: z.coerce.number().int().min(0),
    effectiveFrom: requiredDateSchema.optional(),
    slots: z.array(slotInputSchema).max(100),
  })
  .strict();

export const savePreviouslyCoveredSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            subjectId: objectIdSchema,
            topicId: objectIdSchema,
            coveredBefore: dateStringSchema,
            note: z.string().trim().max(300).optional().default(''),
          })
          .strict()
      )
      .max(500),
  })
  .strict();

export const saveSubjectTargetsSchema = z
  .object({
    targets: z
      .array(
        z
          .object({
            subjectId: objectIdSchema,
            targetDate: z.union([
              z.literal(''),
              z.null(),
              requiredDateSchema,
            ]),
          })
          .strict()
      )
      .max(50),
  })
  .strict();

export const batchProgressQuerySchema = z.object({
  subjectId: objectIdSchema.optional(),
});
