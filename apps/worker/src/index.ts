import cron from 'node-cron';
import { logger, pool, redis } from './runtime.js';
import { withAdvisoryLock } from './lib/advisoryLock.js';
import { runSweeper } from './jobs/sweeper.js';
import { runCleanup } from './jobs/cleanup.js';

async function main(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  await pool.query('SELECT 1');
  logger.info('SuperPay worker connected to Postgres and Redis');

  const sweeperInterval = setInterval(() => {
    void withAdvisoryLock(pool, 'sweeper', () => runSweeper(pool)).catch((err: unknown) => {
      logger.error({ err }, 'Sweeper interval error');
    });
  }, 30_000);

  const cleanupTask = cron.schedule(
    '0 * * * *',
    () => {
      void withAdvisoryLock(pool, 'cleanup', () => runCleanup(pool)).catch((err: unknown) => {
        logger.error({ err }, 'Cleanup cron error');
      });
    },
    { timezone: 'Asia/Kolkata' },
  );

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutting down worker');
    clearInterval(sweeperInterval);
    cleanupTask.stop();
    void Promise.allSettled([pool.end(), redis.quit()]).then(() => {
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
