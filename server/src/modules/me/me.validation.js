import { z } from 'zod';

const avatarInputSchema = z
  .object({
    publicId: z
      .string({ error: 'Avatar publicId is required' })
      .trim()
      .min(1, { error: 'Avatar publicId is required' })
      .max(250, { error: 'Invalid avatar identifier' }),
    name: z.string().trim().max(120).optional(),
  })
  .strict();

export const updateMeSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { error: 'Name must be at least 2 characters' })
      .max(100, { error: 'Name must be at most 100 characters' })
      .optional(),
    email: z
      .union([z.literal(''), z.email({ error: 'Enter a valid email address' })])
      .optional(),
    phone: z
      .string()
      .trim()
      .max(20, { error: 'Phone number is too long' })
      .optional(),
    notificationPrefs: z
      .object({
        email: z.boolean().optional(),
        inApp: z.boolean().optional(),
        categories: z
          .object({
            announcements: z.boolean().optional(),
            classes: z.boolean().optional(),
            attendance: z.boolean().optional(),
            study: z.boolean().optional(),
            tests: z.boolean().optional(),
            fees: z.boolean().optional(),
            doubts: z.boolean().optional(),
            chat: z.boolean().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    avatar: avatarInputSchema.nullable().optional(),
  })
  .strict();
