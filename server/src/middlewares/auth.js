import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';
import { isAccountantRouteAllowed } from '../config/accountantAllowlist.js';
import { User } from '../models/User.js';
import { AppError } from './errorHandler.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export function signAuthToken(user) {
  const env = getEnv();
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tv: user.tokenVersion ?? 0,
    },
    env.JWT_SECRET,
    { expiresIn: '1d' }
  );
}

export const auth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw new AppError('Authentication required.', {
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
  }

  const token = header.slice(7).trim();
  if (!token) {
    throw new AppError('Authentication required.', {
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
  }

  const env = getEnv();
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    throw new AppError('Invalid or expired session. Please sign in again.', {
      statusCode: 401,
      code: 'TOKEN_INVALID',
    });
  }

  const user = await User.findById(payload.sub)
    .select('role username name email phone avatar status mustChangePassword tokenVersion notificationPrefs studentProfile teacherProfile createdAt updatedAt')
    .lean();

  if (!user) {
    throw new AppError('Session is no longer valid.', {
      statusCode: 401,
      code: 'TOKEN_INVALID',
    });
  }

  if (user.status !== 'active') {
    throw new AppError('Account is inactive. Contact the administrator.', {
      statusCode: 403,
      code: 'ACCOUNT_INACTIVE',
    });
  }

  if ((payload.tv ?? -1) !== (user.tokenVersion ?? 0)) {
    throw new AppError('Session has been invalidated. Please sign in again.', {
      statusCode: 401,
      code: 'TOKEN_REVOKED',
    });
  }

  // Central deny-by-default guard for accountant (covers ALL current & future routes).
  if (user.role === 'accountant' && !isAccountantRouteAllowed(req.method, req.originalUrl)) {
    throw new AppError('Accountants do not have access to this resource.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  req.user = user;
  req.authToken = token;
  next();
});
