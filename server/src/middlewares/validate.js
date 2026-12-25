import { AppError, formatZodFields } from './errorHandler.js';

/**
 * Zod validation middleware.
 * Accepts schemas for { body, query, params }.
 * Stores parsed values on req.validated (Express 5 req.query is read-only).
 */
export function validate(schemas = {}) {
  return function validateMiddleware(req, _res, next) {
    const combinedFields = {};
    const validated = {};

    for (const section of ['params', 'query', 'body']) {
      const schema = schemas[section];
      if (!schema) continue;

      const result = schema.safeParse(req[section] ?? {});
      if (!result.success) {
        const sectionFields = formatZodFields(result.error);
        for (const [key, msg] of Object.entries(sectionFields)) {
          const fullKey = section === 'body' ? key : `${section}.${key}`;
          combinedFields[fullKey] = msg;
        }
      } else {
        validated[section] = result.data;
        if (section === 'body') {
          req.body = result.data;
        }
      }
    }

    if (Object.keys(combinedFields).length > 0) {
      return next(
        new AppError('Invalid request data', {
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          fields: combinedFields,
        })
      );
    }

    req.validated = validated;
    return next();
  };
}
