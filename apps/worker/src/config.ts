import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

const boolFromEnv = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    WEBHOOK_SECRET_ENC_KEY: z.string().refine((val) => {
      try {
        return Buffer.from(val, 'base64').length === 32;
      } catch {
        return false;
      }
    }, 'WEBHOOK_SECRET_ENC_KEY must be 32 bytes base64-encoded'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DEV_SKIP_BIOMETRIC: boolFromEnv,
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.DEV_SKIP_BIOMETRIC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DEV_SKIP_BIOMETRIC'],
        message: 'DEV_SKIP_BIOMETRIC cannot be true in production',
      });
    }
  });

const parsed = workerEnvSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues
    .map((i) => `${i.path.join('.')}: ${i.message}`)
    .join('; ');
  throw new Error(`Invalid worker environment configuration: ${details}`);
}

export const workerEnv = parsed.data;

