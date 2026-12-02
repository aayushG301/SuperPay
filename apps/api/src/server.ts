import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { redis } from './lib/redis.js';
import { createApp } from './app.js';

async function main(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const app = createApp();
  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, env: env.NODE_ENV }, 'SuperPay API listening');
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutting down API');
    server.close(() => {
      void Promise.allSettled([pool.end(), redis.quit()]).then(() => {
        process.exit(0);
      });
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
  logger.fatal({ err }, 'Failed to start SuperPay API');
  process.exit(1);
});

