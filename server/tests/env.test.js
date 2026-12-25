import { describe, it, expect } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const baseValidEnv = {
  PORT: '5000',
  NODE_ENV: 'test',
  CLIENT_URL: 'http://localhost:5173',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/learnnest_test',
  JWT_SECRET: 'test_secret_with_enough_length_1234',
};

describe('env config loader', () => {
  it('accepts valid required variables even when optional service vars are absent', () => {
    const parsed = parseEnv(baseValidEnv);
    expect(parsed.PORT).toBe(5000);
    expect(parsed.NODE_ENV).toBe('test');
    expect(parsed.CLOUDINARY_API_KEY).toBeUndefined();
    expect(parsed.RAZORPAY_WEBHOOK_SECRET).toBeUndefined();
  });

  it('throws on missing required variables', () => {
    expect(() => parseEnv({})).toThrow(/Invalid or missing environment configuration/);
    expect(() => parseEnv({ ...baseValidEnv, CLIENT_URL: 'not-a-url' })).toThrow(/CLIENT_URL/);
    expect(() => parseEnv({ ...baseValidEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('throws with a clear message when MONGODB_URI or MONGODB_URI_TEST omits a database name', () => {
    expect(() =>
      parseEnv({
        ...baseValidEnv,
        MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/',
      })
    ).toThrow(/MONGODB_URI must include a database name/);

    expect(() =>
      parseEnv({
        ...baseValidEnv,
        MONGODB_URI_TEST: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/?retryWrites=true',
      })
    ).toThrow(/MONGODB_URI_TEST must include a database name/);
  });
});
