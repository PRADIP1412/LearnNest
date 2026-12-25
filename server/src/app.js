import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { getDBStatus } from './config/db.js';
import { createApiRateLimiter } from './middlewares/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { sendSuccess } from './utils/response.js';
import { getISTToday, nowUTC } from './utils/date.js';

export function createApp({ clientUrl, enableRateLimit = true } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());

  const allowedOrigins = new Set(
    String(clientUrl || '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS_NOT_ALLOWED'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  if (enableRateLimit) {
    app.use('/api', createApiRateLimiter());
  }

  app.get('/api/v1/health', (_req, res) => {
    const db = getDBStatus();
    return sendSuccess(res, {
      status: 'ok',
      service: 'learnnest-api',
      uptimeSec: Math.floor(process.uptime()),
      timestampUtc: nowUTC().toISOString(),
      todayIst: getISTToday(),
      database: db.state,
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
