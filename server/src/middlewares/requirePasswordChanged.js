import { AppError } from './errorHandler.js';

/**
 * Blocks access to protected routes until the user changes a temporary password.
 * Allowed while mustChangePassword is true: /me, /auth/change-password, /auth/logout-all.
 */
export function requirePasswordChanged(req, _res, next) {
  if (req.user?.mustChangePassword) {
    return next(
      new AppError('You must change your password before continuing.', {
        statusCode: 403,
        code: 'MUST_CHANGE_PASSWORD',
      })
    );
  }
  return next();
}
