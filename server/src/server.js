import http from 'node:http';
import { loadEnvOrExit } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { initSocket } from './sockets/index.js';
import { startFeeReminderJob, stopFeeReminderJob } from './jobs/feeReminder.job.js';
import { startLiveClassJobs, stopLiveClassJobs } from './jobs/liveClass.job.js';
import { startStudyJobs, stopStudyJobs } from './jobs/studyReminders.job.js';
import { runStartupCatchUp } from './jobs/startupCatchUp.js';

async function bootstrap() {
  const env = loadEnvOrExit();

  try {
    await connectDB(env.MONGODB_URI);
    console.log('[db] Connected to MongoDB');
  } catch (err) {
    console.error('[db] Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }

  const app = createApp({ clientUrl: env.CLIENT_URL });
  const server = http.createServer(app);
  initSocket(server, { clientUrl: env.CLIENT_URL });
  startFeeReminderJob();
  startLiveClassJobs();
  startStudyJobs();

  server.listen(env.PORT, () => {
    console.log(
      `[server] LearnNest API running on http://localhost:${env.PORT} (${env.NODE_ENV})`
    );
    if (env.NODE_ENV !== 'test') {
      // Catch up missed daily jobs after sleep (excludes orphan file cleanup; DB-locked once/day).
      const catchUpTimer = setTimeout(() => {
        runStartupCatchUp().catch((err) => {
          console.error('[startup-catchup] unexpected error:', err?.message || err);
        });
      }, 15_000);
      catchUpTimer.unref?.();
    }
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopFeeReminderJob();
    stopLiveClassJobs();
    stopStudyJobs();
    console.log(`[server] Received ${signal}. Shutting down gracefully...`);

    server.close(async () => {
      try {
        await disconnectDB();
        console.log('[db] Disconnected');
        process.exit(0);
      } catch (err) {
        console.error('[server] Error during shutdown:', err.message);
        process.exit(1);
      }
    });

    setTimeout(() => {
      console.error('[server] Forced shutdown after timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
