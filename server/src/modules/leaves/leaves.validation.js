import { z } from 'zod';
import { LEAVE_STATUSES } from '../../models/TeacherLeave.js';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

export const leaveIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listLeavesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(LEAVE_STATUSES).optional(),
  teacherId: objectIdSchema.optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
});

export const createLeaveSchema = z
  .object({
    teacherId: objectIdSchema.optional(),
    fromDate: dateSchema,
    toDate: dateSchema,
    reason: z
      .string({ error: 'Reason is required' })
      .trim()
      .min(3, { error: 'Reason must be at least 3 characters' })
      .max(400),
    autoApprove: z.boolean().optional().default(false),
  })
  .strict();

export const decideLeaveSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'cancel']),
    restoreCancelledClasses: z.boolean().optional().default(false),
  })
  .strict();
