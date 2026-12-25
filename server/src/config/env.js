import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const optionalString = z
  .string()
  .optional()
  .transform((val) => (val === '' ? undefined : val));

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_URL: z.url({ error: 'CLIENT_URL must be a valid URL' }),
  MONGODB_URI: z.string({ error: 'MONGODB_URI is required' }).min(1, {
    error: 'MONGODB_URI is required',
  }),
  MONGODB_URI_TEST: optionalString,
  JWT_SECRET: z.string({ error: 'JWT_SECRET is required' }).min(16, {
    error: 'JWT_SECRET must be at least 16 characters',
  }),

  // Seed / initial admin (used in later sections)
  ADMIN_USERNAME: optionalString,
  ADMIN_PASSWORD: optionalString,
  ADMIN_EMAIL: optionalString,

  // External services (optional at startup until used)
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
  RAZORPAY_KEY_ID: optionalString,
  RAZORPAY_KEY_SECRET: optionalString,
  RAZORPAY_WEBHOOK_SECRET: optionalString,
  BREVO_API_KEY: optionalString,
  MAIL_FROM: optionalString,
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,
  LIVEKIT_URL: optionalString,
  LIVEKIT_API_KEY: optionalString,
  LIVEKIT_API_SECRET: optionalString,
});

export function parseEnv(rawEnv = process.env) {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const missingOrInvalid = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.')}: ${issue.message}`
    );
    const error = new Error(
      `Invalid or missing environment configuration:\n${missingOrInvalid.join('\n')}`
    );
    error.code = 'ENV_VALIDATION_ERROR';
    error.issues = result.error.issues;
    throw error;
  }

  return Object.freeze(result.data);
}

let cachedEnv = null;

export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function loadEnvOrExit() {
  try {
    return getEnv();
  } catch (err) {
    console.error(`[config] ${err.message}`);
    process.exit(1);
  }
}
