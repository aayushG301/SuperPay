import { z } from 'zod';

const boolFromEnv = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: z.string().url(),
    API_PUBLIC_URL: z.string().url(),
    SESSION_COOKIE_NAME: z.string().min(1).default('superpay_sid'),
    WEBAUTHN_RP_ID: z.string().min(1),
    WEBAUTHN_RP_NAME: z.string().min(1),
    WEBAUTHN_ORIGIN: z.string().url(),
    WEBHOOK_SECRET_ENC_KEY: z.string().refine((val) => {
      try {
        return Buffer.from(val, 'base64').length === 32;
      } catch {
        return false;
      }
    }, 'WEBHOOK_SECRET_ENC_KEY must be 32 bytes base64-encoded'),
    API_KEY_PEPPER: z.string().min(32),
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

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
