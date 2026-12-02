import pino from 'pino';
import { env } from '../config/env.js';
import { REDACT_PATHS } from './redact.js';

export { REDACT_PATHS };

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: REDACT_PATHS,
    censor: '[REDACTED]',
  },
  base: {
    service: 'superpay-api',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
