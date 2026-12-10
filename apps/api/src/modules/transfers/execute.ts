import type pg from 'pg';
import {
  AUDIT_ACTIONS,
  ERROR_CODES,
  MAX_TOPUP_AMOUNT,
  type FailureReason,
  type TransferStatus,
  type TransferType,
} from '@superpay/shared';
import { pool as defaultPool } from '../../db/pool.js';
import { writeAuditLog } from '../../lib/audit.js';
import { AppError } from '../../lib/errors.js';

export interface ExecuteTransferInput {
  type: TransferType;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  idempotencyKey: string;
  requestHash: string;
  initiatedBy: string;
  actorRole: 'USER' | 'MERCHANT' | 'ADMIN' | 'WORKER';
  reference?: string | null;
  reversesTransferId?: string | null;
  ip?: string | null;
  requestId?: string | null;
}

export interface TransferResultDto {
  id: string;
  type: TransferType;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  status: TransferStatus;
  failure_reason: FailureReason | null;
  failure_details?: Record<string, unknown>;
  reverses_transfer_id: string | null;
  idempotency_key: string;
  reference: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExecuteTransferOutcome {
  statusCode: 200 | 201;
  replayed: boolean;
  transfer: TransferResultDto;
}

interface TransferRow {
  id: string;
  type: TransferType;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  status: TransferStatus;
  failure_reason: FailureReason | null;
  reverses_transfer_id: string | null;
  idempotency_key: string;
  request_hash: string;
  reference: string | null;
  created_at: Date;
  updated_at: Date;
}

interface AccountLockRow {
  id: string;
  type: 'USER' | 'MERCHANT' | 'SYSTEM';
  balance: number;
  daily_send_limit: number | null;
  status: 'ACTIVE' | 'BLOCKED';
}

function toDto(row: TransferRow, failureDetails?: Record<string, unknown>): TransferResultDto {
  return {
    id: row.id,
    type: row.type,
    from_account_id: row.from_account_id,
    to_account_id: row.to_account_id,
    amount: row.amount,
    status: row.status,
    failure_reason: row.failure_reason,
    ...(failureDetails ? { failure_details: failureDetails } : {}),
    reverses_transfer_id: row.reverses_transfer_id,
    idempotency_key: row.idempotency_key,
    reference: row.reference,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function isRetryablePgError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const code = (err as { code: string }).code;
  return code === '40P01' || code === '40001';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadReplayOutcome(
  pool: pg.Pool,
  fromAccountId: string,
  idempotencyKey: string,
  requestHash: string,
): Promise<ExecuteTransferOutcome> {
  const deadline = Date.now() + 5000;

  for (;;) {
    const res = await pool.query<TransferRow>(
      `SELECT id, type, from_account_id, to_account_id, amount, status, failure_reason,
              reverses_transfer_id, idempotency_key, request_hash, reference, created_at, updated_at
       FROM transfers
       WHERE from_account_id = $1 AND idempotency_key = $2`,
      [fromAccountId, idempotencyKey],
    );
    const existing = res.rows[0];
    if (!existing) {
      throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Conflicting transfer vanished');
    }

    if (existing.request_hash !== requestHash) {
      throw new AppError(
        422,
        ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
        'Idempotency-Key was already used for a different request',
      );
    }

    if (existing.status === 'SUCCESSFUL' || existing.status === 'FAILED') {
      const cacheRes = await pool.query<{ response_body: TransferResultDto | null }>(
        `SELECT response_body
         FROM idempotency_keys
         WHERE account_id = $1 AND key = $2`,
        [fromAccountId, idempotencyKey],
      );
      const cached = cacheRes.rows[0]?.response_body;
      return {
        statusCode: 200,
        replayed: true,
        transfer: cached ?? toDto(existing),
      };
    }

    if (Date.now() >= deadline) {
      throw new AppError(
        409,
        ERROR_CODES.REQUEST_IN_PROGRESS,
        'A transfer with this Idempotency-Key is currently in progress',
        { retry_after_seconds: 2 },
      );
    }

    await sleep(100);
  }
}

async function recordAttempt(
  pool: pg.Pool,
  input: ExecuteTransferInput,
): Promise<{ won: true; transferId: string } | { won: false; outcome: ExecuteTransferOutcome }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO transfers
         (type, from_account_id, to_account_id, amount, status, reverses_transfer_id,
          idempotency_key, request_hash, initiated_by, reference)
       VALUES ($1, $2, $3, $4, 'CREATED', $5, $6, $7, $8, $9)
       ON CONFLICT (from_account_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        input.type,
        input.fromAccountId,
        input.toAccountId,
        input.amount,
        input.reversesTransferId ?? null,
        input.idempotencyKey,
        input.requestHash,
        input.initiatedBy,
        input.reference ?? null,
      ],
    );

    const inserted = insertRes.rows[0];
    if (!inserted) {
      await client.query('ROLLBACK');
      const outcome = await loadReplayOutcome(
        pool,
        input.fromAccountId,
        input.idempotencyKey,
        input.requestHash,
      );
      return { won: false, outcome };
    }

    await client.query(
      `INSERT INTO idempotency_keys (account_id, key, request_hash, transfer_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (account_id, key) DO UPDATE
         SET request_hash = EXCLUDED.request_hash,
             transfer_id = EXCLUDED.transfer_id,
             response_status = NULL,
             response_body = NULL,
             expires_at = now() + interval '24 hours'`,
      [input.fromAccountId, input.idempotencyKey, input.requestHash, inserted.id],
    );

    await client.query(
      `INSERT INTO transfer_events (transfer_id, from_status, to_status)
       VALUES ($1, NULL, 'CREATED')`,
      [inserted.id],
    );

    await client.query('COMMIT');
    return { won: true, transferId: inserted.id };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function runExecutionOnce(
  pool: pg.Pool,
  transferId: string,
  input: ExecuteTransferInput,
): Promise<ExecuteTransferOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');

    // Lock both account rows in deterministic lowest-UUID order to prevent deadlocks
    const accRes = await client.query<AccountLockRow>(
      `SELECT id, type, balance, daily_send_limit, status
       FROM accounts
       WHERE id IN ($1, $2)
       ORDER BY id
       FOR UPDATE`,
      [input.fromAccountId, input.toAccountId],
    );

    const fromAcc = accRes.rows.find((a) => a.id === input.fromAccountId);
    const toAcc = accRes.rows.find((a) => a.id === input.toAccountId);
    if (!fromAcc || !toAcc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found during execution');
    }

    const tRes = await client.query<TransferRow>(
      `SELECT id, type, from_account_id, to_account_id, amount, status, failure_reason,
              reverses_transfer_id, idempotency_key, request_hash, reference, created_at, updated_at
       FROM transfers
       WHERE id = $1
       FOR UPDATE`,
      [transferId],
    );
    const tRow = tRes.rows[0];
    if (!tRow) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Transfer not found');
    }
    if (tRow.status !== 'CREATED') {
      await client.query('ROLLBACK');
      return await loadReplayOutcome(
        pool,
        input.fromAccountId,
        input.idempotencyKey,
        input.requestHash,
      );
    }

    const finalizeFailure = async (
      fromStatus: 'CREATED' | 'PENDING',
      reason: FailureReason,
      failureDetails?: Record<string, unknown>,
    ): Promise<ExecuteTransferOutcome> => {
      const failRes = await client.query<TransferRow>(
        `UPDATE transfers
         SET status = 'FAILED', failure_reason = $2
         WHERE id = $1
         RETURNING id, type, from_account_id, to_account_id, amount, status, failure_reason,
                   reverses_transfer_id, idempotency_key, request_hash, reference, created_at, updated_at`,
        [transferId, reason],
      );
      const failedRow = failRes.rows[0];
      if (!failedRow) throw new Error('Failed updating transfer to FAILED');

      await client.query(
        `INSERT INTO transfer_events (transfer_id, from_status, to_status, reason)
         VALUES ($1, $2, 'FAILED', $3)`,
        [transferId, fromStatus, reason],
      );

      await writeAuditLog(client, {
        actor_user_id: input.initiatedBy,
        actor_role: input.actorRole,
        action: AUDIT_ACTIONS.TRANSFER_FAILED,
        target_type: 'transfer',
        target_id: transferId,
        metadata: {
          type: input.type,
          amount: input.amount,
          failure_reason: reason,
          ...(failureDetails ?? {}),
        },
        ip: input.ip ?? null,
        request_id: input.requestId ?? null,
      });

      const dto = toDto(failedRow, failureDetails);
      await client.query(
        `UPDATE idempotency_keys
         SET response_status = 201, response_body = $3::jsonb
         WHERE account_id = $1 AND key = $2`,
        [input.fromAccountId, input.idempotencyKey, JSON.stringify(dto)],
      );

      await client.query('COMMIT');
      return { statusCode: 201, replayed: false, transfer: dto };
    };

    // Immediate blocked-sender check (refunds bypass blocked check)
    if (input.type !== 'REFUND' && fromAcc.status === 'BLOCKED') {
      return await finalizeFailure('CREATED', 'SENDER_BLOCKED');
    }

    // Move CREATED -> PENDING
    await client.query(`UPDATE transfers SET status = 'PENDING' WHERE id = $1`, [transferId]);
    await client.query(
      `INSERT INTO transfer_events (transfer_id, from_status, to_status)
       VALUES ($1, 'CREATED', 'PENDING')`,
      [transferId],
    );

    if (input.type === 'TOP_UP' && input.amount > MAX_TOPUP_AMOUNT) {
      throw new AppError(400, ERROR_CODES.TOPUP_LIMIT_EXCEEDED, 'Top-up exceeds maximum limit');
    }

    // Balance check for non-SYSTEM senders
    if (fromAcc.type !== 'SYSTEM' && fromAcc.balance < input.amount) {
      return await finalizeFailure('PENDING', 'INSUFFICIENT_FUNDS');
    }

    // Atomic IST daily limit check/increment for P2P and MERCHANT_PAYMENT
    if (input.type === 'P2P' || input.type === 'MERCHANT_PAYMENT') {
      await client.query('SAVEPOINT sp_daily_usage');
      await client.query(
        `INSERT INTO daily_usage (account_id, usage_date, total_sent)
         VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, 0)
         ON CONFLICT (account_id, usage_date) DO NOTHING`,
        [input.fromAccountId],
      );

      const usageRes = await client.query<{ total_sent: number }>(
        `UPDATE daily_usage
         SET total_sent = total_sent + $2
         WHERE account_id = $1
           AND usage_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
           AND ($3::bigint IS NULL OR total_sent + $2 <= $3)
         RETURNING total_sent`,
        [input.fromAccountId, input.amount, fromAcc.daily_send_limit],
      );

      if (usageRes.rows.length === 0) {
        const curRes = await client.query<{ total_sent: number }>(
          `SELECT total_sent
           FROM daily_usage
           WHERE account_id = $1
             AND usage_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
          [input.fromAccountId],
        );
        const used = curRes.rows[0]?.total_sent ?? 0;
        const limit = fromAcc.daily_send_limit ?? 0;
        const remaining = Math.max(0, limit - used);
        await client.query('ROLLBACK TO SAVEPOINT sp_daily_usage');
        return await finalizeFailure('PENDING', 'DAILY_LIMIT_EXCEEDED', {
          limit,
          used,
          remaining,
        });
      }
      await client.query('RELEASE SAVEPOINT sp_daily_usage');
    }

    // Success path: move money, write double-entry ledger, mark SUCCESSFUL
    const newFromBalance = fromAcc.balance - input.amount;
    const newToBalance = toAcc.balance + input.amount;

    await client.query('UPDATE accounts SET balance = $2 WHERE id = $1', [
      input.fromAccountId,
      newFromBalance,
    ]);
    await client.query('UPDATE accounts SET balance = $2 WHERE id = $1', [
      input.toAccountId,
      newToBalance,
    ]);

    const succRes = await client.query<TransferRow>(
      `UPDATE transfers
       SET status = 'SUCCESSFUL'
       WHERE id = $1
       RETURNING id, type, from_account_id, to_account_id, amount, status, failure_reason,
                 reverses_transfer_id, idempotency_key, request_hash, reference, created_at, updated_at`,
      [transferId],
    );
    const succRow = succRes.rows[0];
    if (!succRow) throw new Error('Failed updating transfer to SUCCESSFUL');

    await client.query(
      `INSERT INTO ledger_entries (transfer_id, account_id, amount, balance_after)
       VALUES ($1, $2, $3, $4), ($1, $5, $6, $7)`,
      [
        transferId,
        input.fromAccountId,
        -input.amount,
        newFromBalance,
        input.toAccountId,
        input.amount,
        newToBalance,
      ],
    );

    await client.query(
      `INSERT INTO transfer_events (transfer_id, from_status, to_status)
       VALUES ($1, 'PENDING', 'SUCCESSFUL')`,
      [transferId],
    );

    await writeAuditLog(client, {
      actor_user_id: input.initiatedBy,
      actor_role: input.actorRole,
      action:
        input.type === 'TOP_UP' ? AUDIT_ACTIONS.TOP_UP_CREATED : AUDIT_ACTIONS.TRANSFER_SUCCEEDED,
      target_type: 'transfer',
      target_id: transferId,
      metadata: {
        type: input.type,
        from_account_id: input.fromAccountId,
        to_account_id: input.toAccountId,
        amount: input.amount,
      },
      ip: input.ip ?? null,
      request_id: input.requestId ?? null,
    });

    const dto = toDto(succRow);
    await client.query(
      `UPDATE idempotency_keys
       SET response_status = 201, response_body = $3::jsonb
       WHERE account_id = $1 AND key = $2`,
      [input.fromAccountId, input.idempotencyKey, JSON.stringify(dto)],
    );

    await client.query('COMMIT');
    return { statusCode: 201, replayed: false, transfer: dto };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The ONLY function in the codebase allowed to mutate account balances or write ledger entries.
 */
export async function executeTransfer(
  input: ExecuteTransferInput,
  pool: pg.Pool = defaultPool,
): Promise<ExecuteTransferOutcome> {
  const attempt = await recordAttempt(pool, input);
  if (!attempt.won) {
    return attempt.outcome;
  }

  for (let attemptNum = 0; attemptNum < 3; attemptNum++) {
    try {
      return await runExecutionOnce(pool, attempt.transferId, input);
    } catch (err) {
      if (isRetryablePgError(err) && attemptNum < 2) {
        const jitterMs = 20 + Math.floor(Math.random() * 60);
        await sleep(jitterMs);
        continue;
      }
      throw err;
    }
  }

  throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Transfer execution exhausted retries');
}
