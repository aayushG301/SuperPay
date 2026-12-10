import type pg from 'pg';
import { AUDIT_ACTIONS } from '@superpay/shared';
import { logger } from '../runtime.js';

export async function runSweeper(pool: pg.Pool): Promise<{ timedOutTransfers: number }> {
  const client = await pool.connect();
  let timedOutTransfers = 0;

  try {
    await client.query('BEGIN');

    const stuckRes = await client.query<{
      id: string;
      from_account_id: string;
      idempotency_key: string;
      status: 'CREATED' | 'PENDING';
      type: string;
      amount: number;
    }>(
      `SELECT id, from_account_id, idempotency_key, status, type, amount
       FROM transfers
       WHERE status IN ('CREATED', 'PENDING')
         AND updated_at < now() - interval '2 minutes'
       ORDER BY updated_at ASC
       LIMIT 100
       FOR UPDATE SKIP LOCKED`,
    );

    for (const row of stuckRes.rows) {
      const updatedRes = await client.query<{
        id: string;
        type: string;
        from_account_id: string;
        to_account_id: string;
        amount: number;
        status: string;
        failure_reason: string | null;
        reverses_transfer_id: string | null;
        idempotency_key: string;
        reference: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `UPDATE transfers
         SET status = 'FAILED', failure_reason = 'TIMEOUT'
         WHERE id = $1 AND status IN ('CREATED', 'PENDING')
         RETURNING id, type, from_account_id, to_account_id, amount, status, failure_reason,
                   reverses_transfer_id, idempotency_key, reference, created_at, updated_at`,
        [row.id],
      );
      const updated = updatedRes.rows[0];
      if (!updated) continue;

      await client.query(
        `INSERT INTO transfer_events (transfer_id, from_status, to_status, reason)
         VALUES ($1, $2, 'FAILED', 'TIMEOUT')`,
        [row.id, row.status],
      );

      await client.query(
        `INSERT INTO audit_log
           (actor_user_id, actor_role, action, target_type, target_id, metadata)
         VALUES (NULL, 'WORKER', $1, 'transfer', $2, $3::jsonb)`,
        [
          AUDIT_ACTIONS.TRANSFER_FAILED,
          row.id,
          JSON.stringify({
            type: row.type,
            amount: row.amount,
            failure_reason: 'TIMEOUT',
            previous_status: row.status,
          }),
        ],
      );

      const responseBody = {
        id: updated.id,
        type: updated.type,
        from_account_id: updated.from_account_id,
        to_account_id: updated.to_account_id,
        amount: updated.amount,
        status: updated.status,
        failure_reason: updated.failure_reason,
        reverses_transfer_id: updated.reverses_transfer_id,
        idempotency_key: updated.idempotency_key,
        reference: updated.reference,
        created_at: updated.created_at.toISOString(),
        updated_at: updated.updated_at.toISOString(),
      };

      await client.query(
        `UPDATE idempotency_keys
         SET response_status = 201, response_body = $3::jsonb
         WHERE account_id = $1 AND key = $2`,
        [row.from_account_id, row.idempotency_key, JSON.stringify(responseBody)],
      );

      timedOutTransfers++;
    }

    await client.query('COMMIT');
    if (timedOutTransfers > 0) {
      logger.info({ timedOutTransfers }, 'Sweeper timed out stuck transfers');
    }
    return { timedOutTransfers };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
