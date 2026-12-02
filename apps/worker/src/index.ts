import cron from 'node-cron';
import { logger, pool, redis } from './runtime.js';
import { withAdvisoryLock } from './lib/advisoryLock.js';

async function main(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  await pool.query('SELECT 1');
  logger.info('SuperPay worker connected to Postgres and Redis');

  const heartbeatTask = cron.schedule(
    '*/5 * * * *',
    () => {
      void withAdvisoryLock(pool, 'worker_heartbeat', () => {
        logger.debug('Worker heartbeat tick');
        return Promise.resolve();
      });
    },
    { timezone: 'Asia/Kolkata' },
  );

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down worker');
    heartbeatTask.stop();
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});

