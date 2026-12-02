import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACT_PATHS } from '../../apps/api/src/lib/redact.js';

describe('pino redaction', () => {
  it('redacts sensitive fields from logs', () => {
    const chunks: string[] = [];
    const dest = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(String(chunk));
        callback();
      },
    });

    const testLogger = pino(
      {
        redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      },
      dest,
    );

    testLogger.info(
      {
        req: { headers: { authorization: 'Bearer spk_secret', cookie: 'superpay_sid=abc' } },
        body: { pin: '847291', transaction_pin: '592841', amount: 500 },
        api_key: 'spk_test_secret',
      },
      'sensitive log check',
    );

    const output = chunks.join('');
    expect(output).not.toContain('spk_secret');
    expect(output).not.toContain('superpay_sid=abc');
    expect(output).not.toContain('847291');
    expect(output).not.toContain('592841');
    expect(output).not.toContain('spk_test_secret');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('500');
  });
});

