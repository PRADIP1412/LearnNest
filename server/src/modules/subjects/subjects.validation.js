import { z } from 'zod';
import {
  makeAcademicEntityNameSchema,
  makeSyllabusTitleSchema,
} from '../../utils/academics.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

export const subjectIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listSubjectsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(20),
  courseId: objectIdSchema.optional(),
  medium: z.enum(['English', 'Gujarati']).optional(),
  standard: z.string().trim().max(60).optional(),
  status: z.enum(['active', 'archived']).optional(),
  search: z.string().trim().max(100).optional(),
});

export const unitFileParamsSchema = z.object({
  id: objectIdSchema,
  unitId: objectIdSchema,
});

export const bookFileParamsSchema = z.object({
  id: objectIdSchema,
  bookId: objectIdSchema,
});

export const addSubjectBookSchema = z
  .object({
    title: makeSyllabusTitleSchema('Book title'),
    publicId: z.string().trim().min(1).max(300),
    fileName: z.string().trim().max(160).optional(),
  })
  .strict();

const draftTopicSchema = z
  .object({
    _id: objectIdSchema.optional(),
    mappedFromId: objectIdSchema.nullable().optional(),
    name: makeSyllabusTitleSchema('Topic name'),
    order: z.coerce.number().int().min(0).max(1000).optional(),
    estimatedClasses: z.coerce
      .number({ error: 'Estimated classes is required' })
      .int({ error: 'Estimated classes must be a whole number' })
      .min(1, { error: 'Estimated classes must be between 1 and 100' })
      .max(100, { error: 'Estimated classes must be between 1 and 100' })
      .default(1),
    printedHours: z.coerce.number().min(0).max(500).nullable().optional(),
    isSuggestion: z.boolean().optional(),
  })
  .strict();

const draftUnitSchema = z
  .object({
    _id: objectIdSchema.optional(),
    mappedFromId: objectIdSchema.nullable().optional(),
    title: makeSyllabusTitleSchema('Unit title'),
    order: z.coerce.number().int().min(0).max(1000).optional(),
    printedHours: z.coerce.number().min(0).max(500).nullable().optional(),
    topics: z.array(draftTopicSchema).max(300).default([]),
  })
  .strict();

export const createSubjectSchema = z
  .object({
    courseId: objectIdSchema,
    name: makeAcademicEntityNameSchema('Subject name'),
    units: z.array(draftUnitSchema).max(100).optional().default([]),
  })
  .strict();

export const updateSubjectSchema = z
  .object({
    name: makeAcademicEntityNameSchema('Subject name').optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .strict();

export const extractSyllabusSchema = z
  .object({
    publicId: z.string({ error: 'Uploaded PDF publicId is required' }).trim().min(1).max(300),
    fileName: z.string().trim().max(120).optional(),
  })
  .strict();

export const saveSyllabusDraftSchema = z
  .object({
    expectedRevision: z.coerce.number().int().min(0),
    units: z.array(draftUnitSchema).max(100),
  })
  .strict();

export const confirmSyllabusSchema = z
  .object({
    expectedRevision: z.coerce.number().int().min(0),
  })
  .strict();
