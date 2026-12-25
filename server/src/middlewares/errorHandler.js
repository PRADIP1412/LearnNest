import { ZodError } from 'zod';
import { sendError } from '../utils/response.js';

export class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', fields = null } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export function formatZodFields(zodError) {
  const fields = {};
  const issues = Array.isArray(zodError?.issues) ? zodError.issues : [];
  for (const issue of issues) {
    const key = Array.isArray(issue.path) && issue.path.length
      ? issue.path.map(String).join('.')
      : '_root';
    if (!fields[key]) {
      fields[key] = issue.message;
    }
  }
  return fields;
}

export function notFoundHandler(req, _res, next) {
  next(
    new AppError(`Route not found: ${req.method} ${req.originalUrl}`, {
      statusCode: 404,
      code: 'NOT_FOUND',
    })
  );
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.isOperational ? err.message : 'Something went wrong';
  let fields = err.fields || null;

  if (err instanceof ZodError) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Invalid request data';
    fields = formatZodFields(err);
  } else if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON in request body';
  } else if (err.type === 'entity.too.large') {
    statusCode = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request payload exceeds size limit';
  } else if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    fields = {};
    for (const [key, detail] of Object.entries(err.errors)) {
      fields[key] = detail.message;
    }
  } else if (err.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = `Invalid value for ${err.path}`;
  } else if (err.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_KEY';
    const dupFields = Object.keys(err.keyPattern || err.keyValue || {});
    message = dupFields.length
      ? `A record with this ${dupFields.join(', ')} already exists`
      : 'Duplicate record';
    fields = dupFields.length
      ? Object.fromEntries(dupFields.map((f) => [f, 'Already exists']))
      : null;
  } else if (err.message === 'CORS_NOT_ALLOWED') {
    statusCode = 403;
    code = 'CORS_FORBIDDEN';
    message = 'Origin not allowed by CORS policy';
  } else if (statusCode >= 500) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[error]', err.message);
    }
    code = 'INTERNAL_ERROR';
    message = 'Internal server error';
    fields = null;
  }

  return sendError(res, { statusCode, code, message, fields });
}
