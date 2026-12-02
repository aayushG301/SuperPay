import { parsePhoneNumberFromString } from 'libphonenumber-js';

const E164_REGEX = /^\+[1-9][0-9]{7,14}$/;

export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parsePhoneNumberFromString(trimmed, 'IN');
  if (!parsed || !parsed.isValid()) {
    return null;
  }
  const e164 = parsed.number;
  return E164_REGEX.test(e164) ? e164 : null;
}

