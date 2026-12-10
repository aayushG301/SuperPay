import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson } from '@superpay/shared';
import { sha256Hex } from '../../apps/api/src/lib/crypto.js';
import { executeTransfer } from '../../apps/api/src/modules/transfers/execute.js';
import { runSweeper } from '../../apps/worker/src/jobs/sweeper.js';
import { startTestInfra, type TestInfra } from './helpers/containers.js';

function must<T>(row: T | undefined, label = 'row'): T {
  if (!row) throw new Error(`Missing expected ${label}`);
  return row;
}

describe('Phase 1 concurrency, idempotency, limits, and crash recovery', () => {
  let infra: TestInfra;
  let sysAccId: string;
  let adminId: string;

  beforeAll(async () => {
    infra = await startTestInfra();

    const sys = await infra.appPool.query<{ id: string }>(
      "INSERT INTO accounts (user_id, type, balance, daily_send_limit) VALUES (NULL, 'SYSTEM', 0, NULL) RETURNING id",
    );
    sysAccId = must(sys.rows[0]).id;

    const adm = await infra.appPool.query<{ id: string }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash, biometric_required)
       VALUES ('+919000000099', 'Test Admin', 'ADMIN', 'h1', 'h2', true) RETURNING id`,
    );
    adminId = must(adm.rows[0]).id;
  }, 120_000);

  afterAll(async () => {
    await infra.stop();
  });

  async function createFundedUser(phone: string, name: string, amount: number, limit = 100_000) {
    const u = await infra.appPool.query<{ id: string }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash)
       VALUES ($1, $2, 'USER', 'h1', 'h2') RETURNING id`,
      [phone, name],
    );
    const userId = must(u.rows[0]).id;
    const a = await infra.appPool.query<{ id: string }>(
      `INSERT INTO accounts (user_id, type, balance, daily_send_limit)
       VALUES ($1, 'USER', 0, $2) RETURNING id`,
      [userId, limit],
    );
    const accountId = must(a.rows[0]).id;

    if (amount > 0) {
      await executeTransfer(
        {
          type: 'TOP_UP',
          fromAccountId: sysAccId,
          toAccountId: accountId,
          amount,
          idempotencyKey: `topup-${crypto.randomUUID()}`,
          requestHash: sha256Hex(canonicalJson({ type: 'TOP_UP', accountId, amount })),
          initiatedBy: adminId,
          actorRole: 'ADMIN',
        },
        infra.appPool,
      );
    }

    return { userId, accountId };
  }

  it('allows exactly 10 of 50 simultaneous ₹100 payments from a ₹1,000 account', async () => {
    const sender = await createFundedUser('+919811111101', 'Sender50', 1000);
    const receiver = await createFundedUser('+919811111102', 'Receiver50', 0);

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        executeTransfer(
          {
            type: 'P2P',
            fromAccountId: sender.accountId,
            toAccountId: receiver.accountId,
            amount: 100,
            idempotencyKey: `race50-${i}-${crypto.randomUUID()}`,
            requestHash: sha256Hex(
              canonicalJson({
                type: 'P2P',
                to_account_id: receiver.accountId,
                amount: 100,
                reference: null,
                checkout_session_id: null,
              }),
            ),
            initiatedBy: sender.userId,
            actorRole: 'USER',
          },
          infra.appPool,
        ),
      ),
    );

    const succeeded = results.filter((r) => r.transfer.status === 'SUCCESSFUL');
    const failed = results.filter((r) => r.transfer.status === 'FAILED');

    expect(succeeded).toHaveLength(10);
    expect(failed).toHaveLength(40);
    expect(failed.every((r) => r.transfer.failure_reason === 'INSUFFICIENT_FUNDS')).toBe(true);

    const balRes = await infra.appPool.query<{ id: string; balance: number }>(
      'SELECT id, balance FROM accounts WHERE id IN ($1, $2)',
      [sender.accountId, receiver.accountId],
    );
    const sBal = balRes.rows.find((r) => r.id === sender.accountId)?.balance;
    const rBal = balRes.rows.find((r) => r.id === receiver.accountId)?.balance;
    expect(sBal).toBe(0);
    expect(rBal).toBe(1000);
  });

  it('handles 100 simultaneous A->B and B->A transfers with zero deadlocks and zero-sum ledger', async () => {
    const alice = await createFundedUser('+919822222201', 'AliceSwap', 50_000, 1_000_000);
    const bob = await createFundedUser('+919822222202', 'BobSwap', 50_000, 1_000_000);

    const jobs = Array.from({ length: 100 }, (_, i) => {
      const aToB = i % 2 === 0;
      const from = aToB ? alice : bob;
      const to = aToB ? bob : alice;
      return executeTransfer(
        {
          type: 'P2P',
          fromAccountId: from.accountId,
          toAccountId: to.accountId,
          amount: 10,
          idempotencyKey: `swap-${i}-${crypto.randomUUID()}`,
          requestHash: sha256Hex(canonicalJson({ i, aToB })),
          initiatedBy: from.userId,
          actorRole: 'USER',
        },
        infra.appPool,
      );
    });

    const outcomes = await Promise.all(jobs);
    expect(outcomes.every((o) => o.transfer.status === 'SUCCESSFUL')).toBe(true);

    const sumRes = await infra.appPool.query<{ total: number }>(
      'SELECT SUM(balance)::bigint AS total FROM accounts',
    );
    expect(sumRes.rows[0]?.total).toBe(0);

    const ledgerSum = await infra.appPool.query<{ total: number }>(
      'SELECT SUM(amount)::bigint AS total FROM ledger_entries',
    );
    expect(ledgerSum.rows[0]?.total).toBe(0);
  });

  it('enforces idempotency across 20 parallel requests, different-body misuse, and expired cache', async () => {
    const sender = await createFundedUser('+919833333301', 'IdemSender', 5000);
    const receiver = await createFundedUser('+919833333302', 'IdemReceiver', 0);

    const key = `idem-20-${crypto.randomUUID()}`;
    const hash = sha256Hex(
      canonicalJson({
        type: 'P2P',
        to_account_id: receiver.accountId,
        amount: 250,
        reference: 'once',
        checkout_session_id: null,
      }),
    );

    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () =>
        executeTransfer(
          {
            type: 'P2P',
            fromAccountId: sender.accountId,
            toAccountId: receiver.accountId,
            amount: 250,
            idempotencyKey: key,
            requestHash: hash,
            initiatedBy: sender.userId,
            actorRole: 'USER',
            reference: 'once',
          },
          infra.appPool,
        ),
      ),
    );

    const uniqueIds = new Set(outcomes.map((o) => o.transfer.id));
    expect(uniqueIds.size).toBe(1);
    expect(outcomes.filter((o) => !o.replayed)).toHaveLength(1);
    expect(outcomes.filter((o) => o.replayed)).toHaveLength(19);

    // Same key with different amount -> 422 IDEMPOTENCY_KEY_REUSED
    await expect(
      executeTransfer(
        {
          type: 'P2P',
          fromAccountId: sender.accountId,
          toAccountId: receiver.accountId,
          amount: 500,
          idempotencyKey: key,
          requestHash: sha256Hex('different-body'),
          initiatedBy: sender.userId,
          actorRole: 'USER',
        },
        infra.appPool,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });

    // Delete idempotency_keys cache row and replay -> still returns existing transfer, no second debit
    await infra.appPool.query(
      'DELETE FROM idempotency_keys WHERE account_id = $1 AND key = $2',
      [sender.accountId, key],
    );
    const lateReplay = await executeTransfer(
      {
        type: 'P2P',
        fromAccountId: sender.accountId,
        toAccountId: receiver.accountId,
        amount: 250,
        idempotencyKey: key,
        requestHash: hash,
        initiatedBy: sender.userId,
        actorRole: 'USER',
        reference: 'once',
      },
      infra.appPool,
    );
    expect(lateReplay.replayed).toBe(true);
    expect(lateReplay.transfer.id).toBe(outcomes[0]?.transfer.id);

    const balRes = await infra.appPool.query<{ balance: number }>(
      'SELECT balance FROM accounts WHERE id = $1',
      [sender.accountId],
    );
    expect(balRes.rows[0]?.balance).toBe(4750);
  });

  it('enforces daily sending limit under concurrent race and checks IST day boundary', async () => {
    const sender = await createFundedUser('+919844444401', 'LimitSender', 10_000, 1000);
    const receiver = await createFundedUser('+919844444402', 'LimitReceiver', 0);

    // 10 parallel sends of 300 with daily limit 1000 -> at most 3 succeed (900 <= 1000)
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        executeTransfer(
          {
            type: 'P2P',
            fromAccountId: sender.accountId,
            toAccountId: receiver.accountId,
            amount: 300,
            idempotencyKey: `lim-${i}-${crypto.randomUUID()}`,
            requestHash: sha256Hex(canonicalJson({ i })),
            initiatedBy: sender.userId,
            actorRole: 'USER',
          },
          infra.appPool,
        ),
      ),
    );

    const succ = results.filter((r) => r.transfer.status === 'SUCCESSFUL');
    const fail = results.filter((r) => r.transfer.status === 'FAILED');
    expect(succ).toHaveLength(3);
    expect(fail).toHaveLength(7);
    expect(fail.every((r) => r.transfer.failure_reason === 'DAILY_LIMIT_EXCEEDED')).toBe(true);

    const usage = await infra.appPool.query<{ total_sent: number }>(
      'SELECT total_sent FROM daily_usage WHERE account_id = $1',
      [sender.accountId],
    );
    expect(usage.rows[0]?.total_sent).toBe(900);

    // Verify IST boundary: 18:29:59 UTC vs 18:30:00 UTC belong to consecutive IST dates
    const boundary = await infra.appPool.query<{ d1: string; d2: string }>(
      `SELECT
         ((timestamptz '2026-06-15 18:29:59+00') AT TIME ZONE 'Asia/Kolkata')::date::text AS d1,
         ((timestamptz '2026-06-15 18:30:00+00') AT TIME ZONE 'Asia/Kolkata')::date::text AS d2`,
    );
    expect(boundary.rows[0]?.d1).toBe('2026-06-15');
    expect(boundary.rows[0]?.d2).toBe('2026-06-16');
  });

  it('recovers crashed CREATED/PENDING transfers via sweeper with TIMEOUT and zero balance change', async () => {
    const sender = await createFundedUser('+919855555501', 'CrashSender', 2000);
    const receiver = await createFundedUser('+919855555502', 'CrashReceiver', 0);

    const ins = await infra.appPool.query<{ id: string }>(
      `INSERT INTO transfers (type, from_account_id, to_account_id, amount, status, idempotency_key, request_hash, initiated_by, created_at, updated_at)
       VALUES ('P2P', $1, $2, 500, 'CREATED', 'crash-sim-1', 'h', $3, now() - interval '3 minutes', now() - interval '3 minutes') RETURNING id`,
      [sender.accountId, receiver.accountId, sender.userId],
    );
    const transferId = must(ins.rows[0]).id;

    const swept = await runSweeper(infra.appPool);
    expect(swept.timedOutTransfers).toBeGreaterThanOrEqual(1);

    const tAfter = await infra.appPool.query<{ status: string; failure_reason: string | null }>(
      'SELECT status, failure_reason FROM transfers WHERE id = $1',
      [transferId],
    );
    expect(tAfter.rows[0]?.status).toBe('FAILED');
    expect(tAfter.rows[0]?.failure_reason).toBe('TIMEOUT');

    const balAfter = await infra.appPool.query<{ balance: number }>(
      'SELECT balance FROM accounts WHERE id = $1',
      [sender.accountId],
    );
    expect(balAfter.rows[0]?.balance).toBe(2000);
  });
});
