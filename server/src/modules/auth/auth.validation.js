import { z } from 'zod';

const passwordSchema = z
  .string({ error: 'Password is required' })
  .min(8, { error: 'Password must be at least 8 characters' })
  .max(128, { error: 'Password must be at most 128 characters' });

export const loginSchema = z.object({
  username: z
    .string({ error: 'Username is required' })
    .trim()
    .min(1, { error: 'Username is required' }),
  password: z
    .string({ error: 'Password is required' })
    .min(1, { error: 'Password is required' }),
});

export const forgotPasswordSchema = z.object({
  identifier: z
    .string({ error: 'Username or email is required' })
    .trim()
    .min(1, { error: 'Username or email is required' })
    .max(200, { error: 'Identifier is too long' }),
});

export const resetPasswordSchema = z.object({
  token: z
    .string({ error: 'Reset token is required' })
    .trim()
    .min(1, { error: 'Reset token is required' }),
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string({ error: 'Current password is required' })
    .min(1, { error: 'Current password is required' }),
  newPassword: passwordSchema,
});
