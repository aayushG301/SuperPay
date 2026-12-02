import type pg from 'pg';
import { logger } from '../runtime.js';

export async function withAdvisoryLock<T>(
  pool: pg.Pool,
  jobName: string,
  fn: () => Promise<T>,
): Promise<{ acquired: boolean; result?: T }> {
  const client = await pool.connect();
  const startedAt = Date.now();
  let acquired = false;
  try {
    const res = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS acquired',
      [jobName],
    );
    acquired = res.rows[0]?.acquired === true;
    if (!acquired) {
      return { acquired: false };
    }
    const result = await fn();
    logger.debug(
      { job: jobName, duration_ms: Date.now() - startedAt },
      'Worker job completed',
    );
    return { acquired: true, result };
  } catch (err) {
    logger.error({ err, job: jobName, duration_ms: Date.now() - startedAt }, 'Worker job failed');
    throw err;
  } finally {
    if (acquired) {
      await client
        .query('SELECT pg_advisory_unlock(hashtext($1))', [jobName])
        .catch((err: unknown) => {
          logger.error({ err, job: jobName }, 'Failed to release advisory lock');
        });
    }
    client.release();
  }
}

