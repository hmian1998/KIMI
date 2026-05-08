import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { app } from './app.js';
import { startCustomReportScheduleWorker, stopCustomReportScheduleWorker } from './modules/reports/custom-report-deliveries.js';
import { startPlatformBackupScheduleWorker, stopPlatformBackupScheduleWorker } from './utils/platform-backup-scheduler.js';

const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`API server running on ${env.HOST}:${env.PORT} in ${env.APP_MODE} mode`);
  startCustomReportScheduleWorker();
  startPlatformBackupScheduleWorker();
});

async function shutdown() {
  stopCustomReportScheduleWorker();
  stopPlatformBackupScheduleWorker();
  await prisma.$disconnect();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
