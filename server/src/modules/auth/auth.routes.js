import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import {
  createForgotPasswordRateLimiter,
  createLoginRateLimiter,
} from '../../middlewares/rateLimiter.js';
import {
  changePasswordController,
  forgotPasswordController,
  loginController,
  logoutAllController,
  resetPasswordController,
} from './auth.controller.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from './auth.validation.js';

export function createAuthRouter({
  loginRateLimitOptions,
  forgotPasswordRateLimitOptions,
  enableAuthRateLimit = true,
} = {}) {
  const router = Router();

  const loginLimiter = enableAuthRateLimit
    ? createLoginRateLimiter(loginRateLimitOptions)
    : (_req, _res, next) => next();

  const forgotLimiter = enableAuthRateLimit
    ? createForgotPasswordRateLimiter(forgotPasswordRateLimitOptions)
    : (_req, _res, next) => next();

  router.post('/login', loginLimiter, validate({ body: loginSchema }), loginController);
  router.post(
    '/forgot-password',
    forgotLimiter,
    validate({ body: forgotPasswordSchema }),
    forgotPasswordController
  );
  router.post('/reset-password', validate({ body: resetPasswordSchema }), resetPasswordController);

  // Allowed even while mustChangePassword is true:
  router.post(
    '/change-password',
    auth,
    validate({ body: changePasswordSchema }),
    changePasswordController
  );
  router.post('/logout-all', auth, logoutAllController);

  return router;
}
