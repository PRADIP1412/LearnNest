import { z } from 'zod';
import { EVENT_KINDS } from '../../models/Event.js';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

export const eventIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listEventsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  kind: z.enum(EVENT_KINDS).optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
  batchId: objectIdSchema.optional(),
});

export const createEventSchema = z
  .object({
    title: z
      .string({ error: 'Event title is required' })
      .trim()
      .min(2, { error: 'Title must be at least 2 characters' })
      .max(120),
    kind: z.enum(EVENT_KINDS, { error: 'Kind must be holiday, exam, or event' }),
    blocksClasses: z.boolean().optional().default(false),
    fromDate: dateSchema,
    toDate: dateSchema,
    batchIds: z.array(objectIdSchema).max(100).optional().default([]),
    description: z.string().trim().max(500).optional().default(''),
  })
  .strict();

export const updateEventSchema = z
  .object({
    title: z.string().trim().min(2).max(120).optional(),
    kind: z.enum(EVENT_KINDS).optional(),
    blocksClasses: z.boolean().optional(),
    fromDate: dateSchema.optional(),
    toDate: dateSchema.optional(),
    batchIds: z.array(objectIdSchema).max(100).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .strict();
