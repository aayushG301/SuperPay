import type pg from 'pg';
import { logger } from '../runtime.js';

export async function runCleanup(pool: pg.Pool): Promise<{
  deletedIdempotencyKeys: number;
  deletedSessions: number;
}> {
  const idemRes = await pool.query('DELETE FROM idempotency_keys WHERE expires_at < now()');
  const sessRes = await pool.query(
    `DELETE FROM sessions
     WHERE expires_at < now() - interval '7 days'
        OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')`,
  );

  const deletedIdempotencyKeys = idemRes.rowCount ?? 0;
  const deletedSessions = sessRes.rowCount ?? 0;

  if (deletedIdempotencyKeys > 0 || deletedSessions > 0) {
    logger.info({ deletedIdempotencyKeys, deletedSessions }, 'Cleanup completed');
  }

  return { deletedIdempotencyKeys, deletedSessions };
}
