const SIX_DIGITS_REGEX = /^[0-9]{6}$/;

/**
 * Validates a 6-digit numeric PIN.
 * Rejects all-same digits (e.g. 111111) and strict ascending/descending sequences (e.g. 123456, 654321).
 */
export function isValidPin(pin: string): boolean {
  if (!SIX_DIGITS_REGEX.test(pin)) {
    return false;
  }

  const digits: number[] = [];
  for (let i = 0; i < pin.length; i++) {
    digits.push(Number(pin.charAt(i)));
  }
  const first = digits[0];
  if (first === undefined) return false;

  const allSame = digits.every((d) => d === first);
  if (allSame) return false;

  let ascending = true;
  let descending = true;
  for (let i = 1; i < digits.length; i++) {
    const prev = digits[i - 1];
    const curr = digits[i];
    if (prev === undefined || curr === undefined) return false;
    if (curr !== prev + 1) ascending = false;
    if (curr !== prev - 1) descending = false;
  }

  return !ascending && !descending;
}

