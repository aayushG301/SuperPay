import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, ERROR_CODES, MAX_PAGE_SIZE } from '@superpay/shared';
import { AppError } from './errors.js';

export interface KeysetCursor {
  created_at: string;
  id: string;
}

const cursorSchema = z
  .object({
    created_at: z.string().datetime({ offset: true }),
    id: z.string().uuid(),
  })
  .strict();

export function encodeCursor(createdAt: Date | string, id: string): string {
  const iso =
    createdAt instanceof Date ? createdAt.toISOString() : new Date(createdAt).toISOString();
  return Buffer.from(JSON.stringify({ created_at: iso, id }), 'utf8').toString('base64url');
}

export function decodeCursor(raw?: string): KeysetCursor | null {
  if (!raw) return null;
  try {
    const decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    const parsed = cursorSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid pagination cursor');
    }
    return parsed.data;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid pagination cursor');
  }
}

export function parsePageLimit(raw?: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_PAGE_SIZE;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) {
    throw new AppError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      `limit must be an integer between 1 and ${MAX_PAGE_SIZE}`,
    );
  }
  return n;
}
