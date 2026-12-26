import { z } from 'zod';
import { ENROLLMENT_STATUSES } from '../../models/Enrollment.js';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateStringSchema = z
  .string()
  .refine((val) => isValidDateString(val), {
    error: 'Date must be a valid YYYY-MM-DD value',
  })
  .optional();

export const enrollmentIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listEnrollmentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  batchId: objectIdSchema.optional(),
  studentId: objectIdSchema.optional(),
  academicYear: z.string().trim().max(20).optional(),
  status: z.enum(ENROLLMENT_STATUSES).optional(),
});

export const createEnrollmentSchema = z
  .object({
    studentId: objectIdSchema,
    batchId: objectIdSchema,
    from: dateStringSchema,
    concessionPercent: z.coerce.number().min(0).max(100).default(0),
    subjectIds: z.array(objectIdSchema).max(50).optional().default([]),
  })
  .strict();

export const moveEnrollmentSchema = z
  .object({
    mode: z.enum(['transfer', 'promote'], {
      error: 'Mode must be transfer or promote',
    }),
    targetBatchId: objectIdSchema,
    date: dateStringSchema,
    reason: z.string().trim().max(300).optional(),
    subjectIds: z.array(objectIdSchema).max(50).optional(),
    concessionPercent: z.coerce.number().min(0).max(100).optional(),
    confirmConcession: z.boolean().optional(),
  })
  .strict();

export const feeImpactQuerySchema = z.object({
  date: dateStringSchema,
});

export const closeEnrollmentSchema = z
  .object({
    date: dateStringSchema,
    reason: z
      .string({ error: 'Withdrawal reason is required' })
      .trim()
      .min(2, { error: 'Withdrawal reason is required' })
      .max(300),
  })
  .strict();
