import rateLimit from 'express-rate-limit';
import { sendError } from '../utils/response.js';

export function createApiRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 300,
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) =>
      sendError(res, {
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please try again later.',
      }),
  });
}
