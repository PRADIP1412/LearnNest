import { z } from 'zod';
import { USER_ROLES, USER_STATUSES } from '../../models/User.js';
import { isValidDateString } from '../../utils/date.js';
import { isReservedStudentIdFormat } from '../../services/counter.service.js';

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

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, { error: 'Username must be at least 3 characters' })
  .max(40, { error: 'Username must be at most 40 characters' })
  .regex(/^[a-z0-9._-]+$/, {
    error: 'Username may only contain letters, numbers, dots, underscores, and hyphens',
  });

const optionalEmailSchema = z
  .union([z.literal(''), z.email({ error: 'Enter a valid email address' })])
  .optional();

const newParentSchema = z
  .object({
    username: usernameSchema,
    name: z
      .string({ error: 'Parent name is required' })
      .trim()
      .min(2, { error: 'Parent name must be at least 2 characters' })
      .max(100, { error: 'Parent name must be at most 100 characters' }),
    email: optionalEmailSchema,
    phone: z.string().trim().max(20, { error: 'Phone number is too long' }).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (isReservedStudentIdFormat(data.username)) {
      ctx.addIssue({
        code: 'custom',
        path: ['username'],
        message: 'Username cannot use the reserved student ID format (e.g. LN2026-0001)',
      });
    }
  });

const availabilitySlotSchema = z
  .object({
    day: z.coerce.number().int().min(1).max(7),
    startMin: z.coerce.number().int().min(0).max(1439),
    endMin: z.coerce.number().int().min(1).max(1440),
  })
  .strict()
  .refine((slot) => slot.endMin > slot.startMin, {
    error: 'End time must be after start time',
    path: ['endMin'],
  });

const teacherProfileInputSchema = z
  .object({
    qualification: z.string().trim().max(150).optional(),
    experience: z.string().trim().max(100).optional(),
    joinDate: dateStringSchema,
    subjectIds: z.array(objectIdSchema).max(50).optional(),
    availability: z.array(availabilitySlotSchema).max(50).optional(),
  })
  .strict();

export const addRemarkSchema = z
  .object({
    text: z
      .string({ error: 'Remark text is required' })
      .trim()
      .min(2, { error: 'Remark must be at least 2 characters' })
      .max(1000, { error: 'Remark must be at most 1000 characters' }),
    visibleToParent: z.boolean().default(false),
  })
  .strict();

const studentDocumentInputSchema = z
  .object({
    label: z
      .string({ error: 'Document label is required' })
      .trim()
      .min(1, { error: 'Document label is required' })
      .max(80, { error: 'Document label is too long' }),
    publicId: z
      .string({ error: 'Document publicId is required' })
      .trim()
      .min(1, { error: 'Document publicId is required' })
      .max(250),
    name: z.string().trim().max(120).optional(),
  })
  .strict();

export const userIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  batchId: objectIdSchema.optional(),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['newest', 'oldest', 'name', 'username']).default('newest'),
});

export const createUserSchema = z
  .object({
    role: z.enum(USER_ROLES, { error: 'Valid role is required' }),
    username: usernameSchema.optional(),
    name: z
      .string({ error: 'Full name is required' })
      .trim()
      .min(2, { error: 'Name must be at least 2 characters' })
      .max(100, { error: 'Name must be at most 100 characters' }),
    email: optionalEmailSchema,
    phone: z.string().trim().max(20, { error: 'Phone number is too long' }).optional(),

    // Student fields
    dob: dateStringSchema,
    gender: z.enum(['', 'male', 'female', 'other']).optional(),
    address: z.string().trim().max(300).optional(),
    parentIds: z.array(objectIdSchema).max(5).optional(),
    newParent: newParentSchema.optional(),

    // Teacher fields
    teacherProfile: teacherProfileInputSchema.optional(),

    // Confirmation flags
    confirmDuplicate: z.boolean().optional(),
    confirmNewParent: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role !== 'student' && !data.username) {
      ctx.addIssue({
        code: 'custom',
        path: ['username'],
        message: 'Username is required for admin, teacher, and parent accounts',
      });
    }

    if (data.username && isReservedStudentIdFormat(data.username)) {
      ctx.addIssue({
        code: 'custom',
        path: ['username'],
        message: 'Username cannot use the reserved student ID format (e.g. LN2026-0001)',
      });
    }
  });

export const updateUserSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: 'Name must be at least 2 characters' })
      .max(100, { error: 'Name must be at most 100 characters' })
      .optional(),
    email: optionalEmailSchema,
    phone: z.string().trim().max(20, { error: 'Phone number is too long' }).optional(),
    status: z.enum(USER_STATUSES).optional(),

    // Student editable fields
    dob: dateStringSchema,
    gender: z.enum(['', 'male', 'female', 'other']).optional(),
    address: z.string().trim().max(300).optional(),
    parentIds: z.array(objectIdSchema).max(5).optional(),
    clearConsentOnParentRemoval: z.boolean().optional(),
    guardianConsent: z
      .object({
        byId: objectIdSchema,
      })
      .strict()
      .nullable()
      .optional(),
    addDocument: studentDocumentInputSchema.optional(),
    removeDocumentPublicId: z.string().trim().min(1).max(250).optional(),

    // Teacher editable fields
    teacherProfile: teacherProfileInputSchema.optional(),
  })
  .strict();
