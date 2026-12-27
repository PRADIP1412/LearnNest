import rateLimit from 'express-rate-limit';
import { sendError } from '../utils/response.js';

function rateLimitHandler(_req, res) {
  return sendError(res, {
    statusCode: 429,
    code: 'RATE_LIMITED',
    message: 'Too many requests. Please try again later.',
  });
}

export function createApiRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 300,
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });
}

/**
 * Login rate limiter keyed by client IP AND normalized username together,
 * so one user's failed attempts never lock out other users on the same network.
 */
export function createLoginRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 10,
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      const username = String(req.body?.username || '').trim().toLowerCase() || '_blank';
      return `login:${ip}:${username}`;
    },
    handler: (_req, res) =>
      sendError(res, {
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many login attempts for this account. Please try again later.',
      }),
  });
}

export function createForgotPasswordRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 5,
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      return `forgot:${ip}`;
    },
    handler: (_req, res) =>
      sendError(res, {
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many password reset requests. Please try again later.',
      }),
  });
}

export function createPublicTicketRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 5,
} = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      return `pub_ticket:${ip}`;
    },
    handler: (_req, res) =>
      sendError(res, {
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many submissions from this network. Please try again later.',
      }),
  });
}
