import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../apps/api/src/config/schema.js';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://superpay_app:pass@localhost:5432/superpay',
  REDIS_URL: 'redis://localhost:6379',
  API_PORT: '4000',
  WEB_ORIGIN: 'http://localhost:3000',
  API_PUBLIC_URL: 'http://localhost:4000',
  SESSION_COOKIE_NAME: 'superpay_sid',
  WEBAUTHN_RP_ID: 'localhost',
  WEBAUTHN_RP_NAME: 'SuperPay',
  WEBAUTHN_ORIGIN: 'http://localhost:3000',
  WEBHOOK_SECRET_ENC_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
  API_KEY_PEPPER: 'dev_api_key_pepper_change_me_in_production_64_chars_minimum_ok',
  LOG_LEVEL: 'silent',
  DEV_SKIP_BIOMETRIC: 'false',
};

describe('env validation', () => {
  it('accepts valid configuration', () => {
    const parsed = loadEnv(baseEnv);
    expect(parsed.API_PORT).toBe(4000);
    expect(parsed.DEV_SKIP_BIOMETRIC).toBe(false);
  });

  it('refuses to boot if DEV_SKIP_BIOMETRIC is true in production', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        DEV_SKIP_BIOMETRIC: 'true',
      }),
    ).toThrow(/DEV_SKIP_BIOMETRIC/);
  });

  it('rejects invalid WEBHOOK_SECRET_ENC_KEY length', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        WEBHOOK_SECRET_ENC_KEY: 'c2hvcnQ=',
      }),
    ).toThrow(/WEBHOOK_SECRET_ENC_KEY/);
  });
});

