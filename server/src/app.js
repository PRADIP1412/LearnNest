import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { getDBStatus } from './config/db.js';
import { createApiRateLimiter } from './middlewares/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { sendSuccess } from './utils/response.js';
import { getISTToday, nowUTC } from './utils/date.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import meRoutes from './modules/me/me.routes.js';
import uploadsRoutes from './modules/uploads/uploads.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import activityLogsRoutes from './modules/activityLogs/activityLogs.routes.js';
import coursesRoutes from './modules/courses/courses.routes.js';
import subjectsRoutes from './modules/subjects/subjects.routes.js';
import batchesRoutes from './modules/batches/batches.routes.js';
import enrollmentsRoutes from './modules/enrollments/enrollments.routes.js';
import eventsRoutes from './modules/events/events.routes.js';
import lecturesRoutes from './modules/lectures/lectures.routes.js';
import liveClassRoutes from './modules/lectures/liveClass.routes.js';
import recordingsAndPollsRoutes from './modules/lectures/recordingsAndPolls.routes.js';
import bookmarksRoutes from './modules/bookmarks/bookmarks.routes.js';
import materialsRoutes from './modules/materials/materials.routes.js';
import assignmentsRoutes from './modules/assignments/assignments.routes.js';
import submissionsRoutes from './modules/submissions/submissions.routes.js';
import questionsRoutes from './modules/questions/questions.routes.js';
import testsRoutes from './modules/tests/tests.routes.js';
import attemptsRoutes from './modules/attempts/attempts.routes.js';
import performanceRoutes from './modules/performance/performance.routes.js';
import doubtsRoutes from './modules/doubts/doubts.routes.js';
import conversationsRoutes from './modules/conversations/conversations.routes.js';
import announcementsRoutes from './modules/announcements/announcements.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import { createTicketsRouter } from './modules/tickets/tickets.routes.js';
import publicRoutes from './modules/public/public.routes.js';
import aiRoutes from './modules/ai/ai.routes.js';
import revisionRoutes from './modules/revision/revision.routes.js';
import leavesRoutes from './modules/leaves/leaves.routes.js';
import teachersRoutes from './modules/teachers/teachers.routes.js';
import salariesRoutes from './modules/salaries/salaries.routes.js';
import feePlansRoutes from './modules/feePlans/feePlans.routes.js';
import invoicesRoutes from './modules/invoices/invoices.routes.js';
import paymentsRoutes from './modules/payments/payments.routes.js';
import refundsRoutes from './modules/payments/refunds.routes.js';
import backupsRoutes from './modules/backups/backups.routes.js';
import { webhookController } from './modules/payments/payments.controller.js';
import feesRoutes from './modules/fees/fees.routes.js';
import reportsRoutes from './modules/reports/reports.routes.js';
import attendanceRoutes from './modules/attendance/attendance.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import gamificationRoutes from './modules/gamification/gamification.routes.js';
import competitionsRoutes from './modules/competitions/competitions.routes.js';
import ptmRoutes from './modules/ptm/ptm.routes.js';
import idCardsRoutes from './modules/idCards/idCards.routes.js';
import { Lecture } from './models/Lecture.js';
import { Batch } from './models/Batch.js';
import { Question } from './models/Question.js';
import { Doubt } from './models/Doubt.js';
import { registerSyllabusUsageChecker } from './services/syllabusUsage.service.js';

registerSyllabusUsageChecker('lectures', async ({ topicId, session }) => {
  if (!topicId) return false;
  const q = Lecture.exists({ 'topics.topicId': topicId });
  if (session) q.session(session);
  return Boolean(await q);
});

registerSyllabusUsageChecker('batch_previously_covered', async ({ topicId, session }) => {
  if (!topicId) return false;
  const q = Batch.exists({ 'previouslyCovered.topicId': topicId });
  if (session) q.session(session);
  return Boolean(await q);
});

registerSyllabusUsageChecker('questions', async ({ topicId, session }) => {
  if (!topicId) return false;
  const q = Question.exists({ topicId });
  if (session) q.session(session);
  return Boolean(await q);
});

registerSyllabusUsageChecker('doubts', async ({ topicId, session }) => {
  if (!topicId) return false;
  const q = Doubt.exists({ topicId });
  if (session) q.session(session);
  return Boolean(await q);
});

export function createApp({
  clientUrl,
  enableRateLimit = true,
  enableAuthRateLimit = true,
  enablePublicRateLimit = true,
  loginRateLimitOptions,
  forgotPasswordRateLimitOptions,
  publicRateLimitOptions,
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  // Render sits behind a single reverse proxy hop; trust 1 proxy so req.ip is the real client IP.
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
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    })
  );

  // Razorpay webhook MUST receive raw body BEFORE express.json() AND is EXEMPT from normal rate limit (Addition #6).
  app.post(
    '/api/v1/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    webhookController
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

  app.use(
    '/api/v1/auth',
    createAuthRouter({
      enableAuthRateLimit,
      loginRateLimitOptions,
      forgotPasswordRateLimitOptions,
    })
  );
  app.use('/api/v1/me', meRoutes);
  app.use('/api/v1/uploads', uploadsRoutes);
  app.use('/api/v1/users', usersRoutes);
  app.use('/api/v1/activity-logs', activityLogsRoutes);
  app.use('/api/v1/courses', coursesRoutes);
  app.use('/api/v1/subjects', subjectsRoutes);
  app.use('/api/v1/batches', batchesRoutes);
  app.use('/api/v1/enrollments', enrollmentsRoutes);
  app.use('/api/v1/events', eventsRoutes);
  app.use('/api/v1/lectures', recordingsAndPollsRoutes);
  app.use('/api/v1/lectures', liveClassRoutes);
  app.use('/api/v1/lectures', lecturesRoutes);
  app.use('/api/v1/bookmarks', bookmarksRoutes);
  app.use('/api/v1/materials', materialsRoutes);
  app.use('/api/v1/assignments', assignmentsRoutes);
  app.use('/api/v1/submissions', submissionsRoutes);
  app.use('/api/v1/questions', questionsRoutes);
  app.use('/api/v1/tests', testsRoutes);
  app.use('/api/v1/attempts', attemptsRoutes);
  app.use('/api/v1/performance', performanceRoutes);
  app.use('/api/v1/doubts', doubtsRoutes);
  app.use('/api/v1/conversations', conversationsRoutes);
  app.use('/api/v1/announcements', announcementsRoutes);
  app.use('/api/v1/notifications', notificationsRoutes);
  app.use('/api/v1/public', publicRoutes);
  app.use('/api/v1/ai', aiRoutes);
  app.use('/api/v1/revision', revisionRoutes);
  app.use(
    '/api/v1/tickets',
    createTicketsRouter({ enablePublicRateLimit, publicRateLimitOptions })
  );
  app.use('/api/v1/leaves', leavesRoutes);
  app.use('/api/v1/teachers', teachersRoutes);
  app.use('/api/v1/salaries', salariesRoutes);
  app.use('/api/v1/fee-plans', feePlansRoutes);
  app.use('/api/v1/invoices', invoicesRoutes);
  app.use('/api/v1/payments', paymentsRoutes);
  app.use('/api/v1/refunds', refundsRoutes);
  app.use('/api/v1/backups', backupsRoutes);
  app.use('/api/v1/fees', feesRoutes);
  app.use('/api/v1/reports', reportsRoutes);
  app.use('/api/v1/attendance', attendanceRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);
  app.use('/api/v1/search', searchRoutes);
  app.use('/api/v1/settings', settingsRoutes);
  app.use('/api/v1/gamification', gamificationRoutes);
  app.use('/api/v1/competitions', competitionsRoutes);
  app.use('/api/v1/ptm', ptmRoutes);
  app.use('/api/v1/id-cards', idCardsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
