import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { parseMongoTarget } from './testDb.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const optionalString = z
  .string()
  .optional()
  .transform((val) => (val === '' ? undefined : val));

function hasMongoDbName(uri) {
  try {
    return Boolean(parseMongoTarget(uri).dbName);
  } catch {
    return false;
  }
}

const mongoUriWithDbSchema = (name) =>
  z
    .string({ error: `${name} is required` })
    .min(1, { error: `${name} is required` })
    .refine(hasMongoDbName, {
      error: `${name} must include a database name (for example /learnnest or /learnnest_test)`,
    });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_URL: z.url({ error: 'CLIENT_URL must be a valid URL' }),
  MONGODB_URI: mongoUriWithDbSchema('MONGODB_URI'),
  MONGODB_URI_TEST: optionalString.refine(
    (val) => !val || hasMongoDbName(val),
    {
      error:
        'MONGODB_URI_TEST must include a database name (for example /learnnest_test)',
    }
  ),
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

  // Automatic encrypted database backup (Prompt 9.7 FE10)
  BACKUP_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((v) => v === 'true'),
  BACKUP_ENCRYPTION_KEY: optionalString.refine(
    (val) => {
      if (!val) return true;
      return /^[0-9a-fA-F]{64}$/.test(val);
    },
    {
      error:
        'BACKUP_ENCRYPTION_KEY must be a 64-character hex string (32 random bytes)',
    }
  ),
  BACKUP_RETENTION_COUNT: z.coerce.number().int().min(1).max(30).default(7),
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
