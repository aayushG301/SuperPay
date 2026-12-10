import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestInfra, type TestInfra } from './helpers/containers.js';

function must<T>(row: T | undefined, label = 'row'): T {
  if (!row) throw new Error(`Missing expected ${label}`);
  return row;
}

describe('Phase 1 database constraints, triggers, and privileges', () => {
  let infra: TestInfra;
  let sysAccId: string;
  let userAId: string;
  let accAId: string;
  let userBId: string;
  let accBId: string;

  beforeAll(async () => {
    infra = await startTestInfra();

    const sys = await infra.appPool.query<{ id: string }>(
      "INSERT INTO accounts (user_id, type, balance, daily_send_limit) VALUES (NULL, 'SYSTEM', 0, NULL) RETURNING id",
    );
    sysAccId = must(sys.rows[0]).id;

    const uA = await infra.appPool.query<{ id: string }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash)
       VALUES ('+919800000001', 'Alice', 'USER', 'h1', 'h2') RETURNING id`,
    );
    userAId = must(uA.rows[0]).id;
    const aA = await infra.appPool.query<{ id: string }>(
      `INSERT INTO accounts (user_id, type, balance, daily_send_limit)
       VALUES ($1, 'USER', 5000, 100000) RETURNING id`,
      [userAId],
    );
    accAId = must(aA.rows[0]).id;

    const uB = await infra.appPool.query<{ id: string }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash)
       VALUES ('+919800000002', 'Bob', 'USER', 'h1', 'h2') RETURNING id`,
    );
    userBId = must(uB.rows[0]).id;
    const aB = await infra.appPool.query<{ id: string }>(
      `INSERT INTO accounts (user_id, type, balance, daily_send_limit)
       VALUES ($1, 'USER', 1000, 100000) RETURNING id`,
      [userBId],
    );
    accBId = must(aB.rows[0]).id;
  }, 120_000);

  afterAll(async () => {
    await infra.stop();
  });

  it('rejects negative USER balance but allows negative SYSTEM balance', async () => {
    await expect(
      infra.appPool.query('UPDATE accounts SET balance = -1 WHERE id = $1', [accAId]),
    ).rejects.toThrow(/balance_non_negative/);

    await expect(
      infra.appPool.query('UPDATE accounts SET balance = -5000 WHERE id = $1', [sysAccId]),
    ).resolves.toBeDefined();
  });

  it('rejects a second SYSTEM account', async () => {
    await expect(
      infra.appPool.query(
        "INSERT INTO accounts (user_id, type, balance, daily_send_limit) VALUES (NULL, 'SYSTEM', 0, NULL)",
      ),
    ).rejects.toThrow(/one_system_account/);
  });

  it('forbids UPDATE/DELETE/TRUNCATE on append-only tables as both superpay_app and superpay_owner', async () => {
    const tId = crypto.randomUUID();
    await infra.appPool.query(
      `INSERT INTO transfers (id, type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
       VALUES ($1, 'P2P', $2, $3, 100, 'CREATED', 'db-test-append-1', 'hash', $4)`,
      [tId, accAId, accBId, userAId],
    );
    await infra.appPool.query(
      "INSERT INTO transfer_events (transfer_id, from_status, to_status) VALUES ($1, NULL, 'CREATED')",
      [tId],
    );
    await infra.appPool.query(
      "INSERT INTO audit_log (actor_user_id, actor_role, action) VALUES ($1, 'USER', 'LOGIN_SUCCESS')",
      [userAId],
    );

    // superpay_app lacks privileges
    await expect(
      infra.appPool.query("UPDATE transfer_events SET to_status = 'FAILED' WHERE transfer_id = $1", [tId]),
    ).rejects.toThrow();
    await expect(
      infra.appPool.query('DELETE FROM transfer_events WHERE transfer_id = $1', [tId]),
    ).rejects.toThrow();
    await expect(infra.appPool.query('DELETE FROM audit_log')).rejects.toThrow();
    await expect(infra.appPool.query('TRUNCATE audit_log')).rejects.toThrow();

    // superpay_owner is blocked by triggers
    await expect(
      infra.ownerPool.query("UPDATE transfer_events SET to_status = 'FAILED' WHERE transfer_id = $1", [tId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      infra.ownerPool.query('DELETE FROM audit_log'),
    ).rejects.toThrow(/append-only/);
    await expect(
      infra.ownerPool.query('TRUNCATE ledger_entries'),
    ).rejects.toThrow(/append-only/);
  });

  it('rejects unbalanced ledger entries and SUCCESSFUL transfer without two entries at commit', async () => {
    // Marking SUCCESSFUL without ledger entries fails at COMMIT
    const c1 = await infra.appPool.connect();
    try {
      await c1.query('BEGIN');
      const ins = await c1.query<{ id: string }>(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $2, 100, 'CREATED', 'db-test-no-ledger', 'hash', $3) RETURNING id`,
        [accAId, accBId, userAId],
      );
      const id = must(ins.rows[0]).id;
      await c1.query("UPDATE transfers SET status = 'PENDING' WHERE id = $1", [id]);
      await c1.query("UPDATE transfers SET status = 'SUCCESSFUL' WHERE id = $1", [id]);
      await expect(c1.query('COMMIT')).rejects.toThrow(/2 balanced ledger entries/);
    } finally {
      await c1.query('ROLLBACK').catch(() => undefined);
      c1.release();
    }

    // Unbalanced ledger entries fail at COMMIT
    const c2 = await infra.appPool.connect();
    try {
      await c2.query('BEGIN');
      const ins = await c2.query<{ id: string }>(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $2, 100, 'CREATED', 'db-test-unbalanced', 'hash', $3) RETURNING id`,
        [accAId, accBId, userAId],
      );
      const id = must(ins.rows[0]).id;
      await c2.query("UPDATE transfers SET status = 'PENDING' WHERE id = $1", [id]);
      await c2.query("UPDATE transfers SET status = 'SUCCESSFUL' WHERE id = $1", [id]);
      await c2.query(
        'INSERT INTO ledger_entries (transfer_id, account_id, amount, balance_after) VALUES ($1, $2, -100, 4900), ($1, $3, 50, 1050)',
        [id, accAId, accBId],
      );
      await expect(c2.query('COMMIT')).rejects.toThrow(/count=2, sum=-50/);
    } finally {
      await c2.query('ROLLBACK').catch(() => undefined);
      c2.release();
    }
  });

  it('rejects illegal status transitions and immutable column edits on transfers', async () => {
    const ins = await infra.appPool.query<{ id: string }>(
      `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
       VALUES ('P2P', $1, $2, 200, 'CREATED', 'db-test-transitions', 'hash', $3) RETURNING id`,
      [accAId, accBId, userAId],
    );
    const id = must(ins.rows[0]).id;

    // CREATED -> SUCCESSFUL is illegal
    await expect(
      infra.appPool.query("UPDATE transfers SET status = 'SUCCESSFUL' WHERE id = $1", [id]),
    ).rejects.toThrow(/Illegal transfer status transition/);

    // Editing amount is rejected by permissions / trigger
    await expect(
      infra.ownerPool.query('UPDATE transfers SET amount = 999 WHERE id = $1', [id]),
    ).rejects.toThrow(/Immutable columns/);
  });

  it('enforces at most one non-FAILED refund per original while allowing multiple FAILED refunds', async () => {
    // Create a genuine SUCCESSFUL transfer first
    const c = await infra.appPool.connect();
    let origId: string;
    try {
      await c.query('BEGIN');
      const ins = await c.query<{ id: string }>(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $2, 300, 'CREATED', 'db-test-refund-orig', 'hash', $3) RETURNING id`,
        [accAId, accBId, userAId],
      );
      origId = must(ins.rows[0]).id;
      await c.query("UPDATE transfers SET status = 'PENDING' WHERE id = $1", [origId]);
      await c.query("UPDATE transfers SET status = 'SUCCESSFUL' WHERE id = $1", [origId]);
      await c.query(
        'INSERT INTO ledger_entries (transfer_id, account_id, amount, balance_after) VALUES ($1, $2, -300, 4700), ($1, $3, 300, 1300)',
        [origId, accAId, accBId],
      );
      await c.query('COMMIT');
    } finally {
      c.release();
    }

    // First FAILED refund allowed
    const r1 = await infra.appPool.query<{ id: string }>(
      `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, reverses_transfer_id, idempotency_key, request_hash, initiated_by)
       VALUES ('REFUND', $1, $2, 300, 'CREATED', $3, 'refund-att-1', 'h', $4) RETURNING id`,
      [accBId, accAId, origId, userBId],
    );
    await infra.appPool.query(
      "UPDATE transfers SET status = 'FAILED', failure_reason = 'INSUFFICIENT_FUNDS' WHERE id = $1",
      [must(r1.rows[0]).id],
    );

    // Second FAILED refund allowed
    const r2 = await infra.appPool.query<{ id: string }>(
      `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, reverses_transfer_id, idempotency_key, request_hash, initiated_by)
       VALUES ('REFUND', $1, $2, 300, 'CREATED', $3, 'refund-att-2', 'h', $4) RETURNING id`,
      [accBId, accAId, origId, userBId],
    );
    await infra.appPool.query(
      "UPDATE transfers SET status = 'FAILED', failure_reason = 'INSUFFICIENT_FUNDS' WHERE id = $1",
      [must(r2.rows[0]).id],
    );

    // Live (CREATED) refund allowed once
    await infra.appPool.query(
      `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, reverses_transfer_id, idempotency_key, request_hash, initiated_by)
       VALUES ('REFUND', $1, $2, 300, 'CREATED', $3, 'refund-att-3', 'h', $4)`,
      [accBId, accAId, origId, userBId],
    );

    // Second live refund rejected
    await expect(
      infra.appPool.query(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, reverses_transfer_id, idempotency_key, request_hash, initiated_by)
         VALUES ('REFUND', $1, $2, 300, 'CREATED', $3, 'refund-att-4', 'h', $4)`,
        [accBId, accAId, origId, userBId],
      ),
    ).rejects.toThrow(/one_live_refund_per_original/);
  });

  it('rejects self-transfer, non-positive amount, reason without FAILED, and REFUND without target', async () => {
    await expect(
      infra.appPool.query(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $1, 100, 'CREATED', 'bad-self-1', 'h', $2)`,
        [accAId, userAId],
      ),
    ).rejects.toThrow(/no_self_transfer/);

    await expect(
      infra.appPool.query(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $2, 0, 'CREATED', 'bad-amt-0', 'h', $3)`,
        [accAId, accBId, userAId],
      ),
    ).rejects.toThrow(/transfers_amount_check/);

    await expect(
      infra.appPool.query(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, failure_reason, idempotency_key, request_hash, initiated_by)
         VALUES ('P2P', $1, $2, 100, 'CREATED', 'INSUFFICIENT_FUNDS', 'bad-reason-1', 'h', $3)`,
        [accAId, accBId, userAId],
      ),
    ).rejects.toThrow(/reason_iff_failed/);

    await expect(
      infra.appPool.query(
        `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by)
         VALUES ('REFUND', $1, $2, 100, 'CREATED', 'bad-refund-1', 'h', $3)`,
        [accAId, accBId, userAId],
      ),
    ).rejects.toThrow(/Original transfer .* not found|refund_has_target/);
  });
});
