import { z } from 'zod';
import {
  COVERAGE_STATUSES,
  LECTURE_STATUSES,
  NO_NEW_TOPIC_KINDS,
} from '../../models/Lecture.js';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

export const lectureIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listLecturesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  batchId: objectIdSchema.optional(),
  subjectId: objectIdSchema.optional(),
  teacherId: objectIdSchema.optional(),
  status: z.enum(LECTURE_STATUSES).optional(),
  date: dateSchema.optional(),
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
  unloggedOnly: z.coerce.boolean().optional(),
  pendingCancelRequests: z.coerce.boolean().optional(),
});

export const createExtraLectureSchema = z
  .object({
    batchId: objectIdSchema,
    subjectId: objectIdSchema,
    date: dateSchema,
    startMin: z.coerce.number().int().min(0).max(1439),
    endMin: z.coerce.number().int().min(1).max(1440),
    title: z.string().trim().max(120).optional().default(''),
  })
  .strict()
  .refine((val) => val.endMin > val.startMin, {
    error: 'Class must end after it starts on the same day',
    path: ['endMin'],
  });

export const updateLectureSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('reschedule'),
      date: dateSchema,
      startMin: z.coerce.number().int().min(0).max(1439),
      endMin: z.coerce.number().int().min(1).max(1440),
      reason: z.string().trim().max(240).optional().default(''),
    })
    .strict()
    .refine((val) => val.endMin > val.startMin, {
      error: 'Class must end after it starts on the same day',
      path: ['endMin'],
    }),
  z
    .object({
      action: z.literal('cancel'),
      reason: z.string().trim().max(240).optional().default('Cancelled by admin'),
      confirmSyllabusEffect: z.boolean().optional().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal('restore'),
      confirmSyllabusEffect: z.boolean().optional().default(false),
    })
    .strict(),
]);

export const logCoverageSchema = z
  .object({
    noNewTopic: z.boolean().optional().default(false),
    noNewTopicKind: z.enum(NO_NEW_TOPIC_KINDS).nullable().optional().default(null),
    coverageNote: z.string().trim().max(500).optional().default(''),
    topics: z
      .array(
        z
          .object({
            topicId: objectIdSchema,
            status: z.enum(COVERAGE_STATUSES),
          })
          .strict()
      )
      .max(50)
      .optional()
      .default([]),
  })
  .strict();

export const reportCancelledSchema = z
  .object({
    reason: z
      .string({ error: 'Please explain why the class did not happen' })
      .trim()
      .min(3, { error: 'Reason must be at least 3 characters' })
      .max(300),
  })
  .strict();

export const confirmCancelRequestSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
  })
  .strict();

export const needsCoverQuerySchema = z.object({
  fromDate: dateSchema.optional(),
  toDate: dateSchema.optional(),
});

export const coverActionSchema = z
  .object({
    action: z.enum(['assign_substitute', 'remove_substitute', 'cancel']),
    substituteTeacherId: objectIdSchema.optional(),
    reason: z.string().trim().max(240).optional().default(''),
  })
  .strict();

export const bulkCoverSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            lectureId: objectIdSchema.optional(),
            batchId: objectIdSchema.optional(),
            slotId: objectIdSchema.optional(),
            date: dateSchema.optional(),
            action: z.enum(['assign_substitute', 'remove_substitute', 'cancel']),
            substituteTeacherId: objectIdSchema.optional(),
            reason: z.string().trim().max(240).optional().default(''),
          })
          .strict()
      )
      .min(1)
      .max(50),
  })
  .strict();

export const saveAttendanceSchema = z
  .object({
    expectedRevision: z.number().int().min(0),
    records: z
      .array(
        z
          .object({
            studentId: objectIdSchema,
            status: z.enum(['present', 'absent']),
          })
          .strict()
      )
      .max(500),
  })
  .strict();

