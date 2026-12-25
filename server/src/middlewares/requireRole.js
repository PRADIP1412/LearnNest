import { AppError } from './errorHandler.js';

export function requireRole(...allowedRoles) {
  return function roleGuard(req, _res, next) {
    if (!req.user) {
      return next(
        new AppError('Authentication required.', {
          statusCode: 401,
          code: 'UNAUTHORIZED',
        })
      );
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError('You do not have permission to perform this action.', {
          statusCode: 403,
          code: 'FORBIDDEN',
        })
      );
    }

    return next();
  };
}
