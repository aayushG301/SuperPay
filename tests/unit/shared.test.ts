import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  formatINR,
  isValidPin,
  maskPhone,
  normalizePhone,
} from '@superpay/shared';

describe('shared utilities', () => {
  it('normalizes Indian phone numbers to E.164', () => {
    expect(normalizePhone('9876543210')).toBe('+919876543210');
    expect(normalizePhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalizePhone('123')).toBeNull();
  });

  it('rejects trivial PINs and accepts strong 6-digit PINs', () => {
    expect(isValidPin('111111')).toBe(false);
    expect(isValidPin('123456')).toBe(false);
    expect(isValidPin('654321')).toBe(false);
    expect(isValidPin('12345')).toBe(false);
    expect(isValidPin('847291')).toBe(true);
  });

  it('formats INR amounts with Indian grouping', () => {
    expect(formatINR(100000)).toBe('₹1,00,000');
  });

  it('masks phones and produces canonical JSON', () => {
    expect(maskPhone('+919876543210')).toBe('+91****3210');
    expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
  });
});

