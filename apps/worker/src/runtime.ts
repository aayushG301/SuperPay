import pino from 'pino';
import pg from 'pg';
import { Redis } from 'ioredis';
import { workerEnv } from './config.js';

pg.types.setTypeParser(pg.types.builtins.INT8, (value: string) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`int8 overflow for value: ${value}`);
  }
  return parsed;
});
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

export const logger = pino({
  level: workerEnv.LOG_LEVEL,
  redact: {
    paths: ['*.secret', '*.webhook_secret', '*.token', '*.pin', 'secret', 'token'],
    censor: '[REDACTED]',
  },
  base: { service: 'superpay-worker' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export const pool = new pg.Pool({
  connectionString: workerEnv.DATABASE_URL,
  max: 20,
  connectionTimeoutMillis: 5000,
});

export const redis = new Redis(workerEnv.REDIS_URL, {
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: true,
});

redis.on('error', (err) => {
  logger.error({ err }, 'Worker Redis error');
});

