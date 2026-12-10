import { Router } from 'express';
import { z } from 'zod';
import {
  AUDIT_ACTIONS,
  ERROR_CODES,
  MAX_TOPUP_AMOUNT,
  adminTopUpSchema,
  blockAccountSchema,
  canonicalJson,
  idempotencyKeySchema,
  updateLimitSchema,
} from '@superpay/shared';
import { pool } from '../../db/pool.js';
import { writeAuditLog } from '../../lib/audit.js';
import { sha256Hex } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { decodeCursor, encodeCursor, parsePageLimit } from '../../lib/pagination.js';
import {
  getAuth,
  requireAuth,
  requireBiometricSession,
  requireRole,
} from '../../middleware/auth.js';
import { revokeAllUserSessions } from '../auth/repo.js';
import { verifyUserPinWithLockout } from '../auth/pinLockout.js';
import { executeTransfer } from '../transfers/execute.js';

export const adminRouter = Router();

adminRouter.use('/admin', requireAuth, requireRole('ADMIN'), requireBiometricSession);

adminRouter.get('/admin/overview', async (_req, res, next) => {
  try {
    const sysRes = await pool.query<{ balance: number }>(
      "SELECT balance FROM accounts WHERE type = 'SYSTEM'",
    );
    const systemBalance = sysRes.rows[0]?.balance ?? 0;

    res.status(200).json({
      overview: {
        system_balance: systemBalance,
        money_in_circulation: -systemBalance,
        open_reversal_requests: 0,
        open_log_requests: 0,
        open_flags: 0,
        last_reconciliation: null,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/admin/accounts', async (req, res, next) => {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = parsePageLimit(req.query.limit);
    const cursor = decodeCursor(
      typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
    );

    const conditions: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    if (search) {
      const uuidValid = z.string().uuid().safeParse(search).success;
      if (uuidValid) {
        conditions.push(`a.id = $${idx++}::uuid`);
        params.push(search);
      } else {
        conditions.push(`(u.phone ILIKE $${idx} OR u.name ILIKE $${idx} OR a.type ILIKE $${idx})`);
        params.push(`%${search}%`);
        idx++;
      }
    }
    if (cursor) {
      conditions.push(`(a.created_at, a.id) < ($${idx}::timestamptz, $${idx + 1}::uuid)`);
      idx += 2;
      params.push(cursor.created_at, cursor.id);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit + 1);

    const result = await pool.query<{
      id: string;
      user_id: string | null;
      type: 'USER' | 'MERCHANT' | 'SYSTEM';
      balance: number;
      daily_send_limit: number | null;
      status: 'ACTIVE' | 'BLOCKED';
      blocked_reason: string | null;
      blocked_at: Date | null;
      created_at: Date;
      owner_name: string | null;
      owner_phone: string | null;
    }>(
      `SELECT
         a.id, a.user_id, a.type, a.balance, a.daily_send_limit, a.status,
         a.blocked_reason, a.blocked_at, a.created_at,
         u.name AS owner_name, u.phone AS owner_phone
       FROM accounts a
       LEFT JOIN users u ON u.id = a.user_id
       ${where}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $${idx}`,
      params,
    );

    const hasMore = result.rows.length > limit;
    const items = hasMore ? result.rows.slice(0, limit) : result.rows;
    const last = items[items.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

    res.status(200).json({
      accounts: items.map((a) => ({
        id: a.id,
        user_id: a.user_id,
        type: a.type,
        balance: a.balance,
        daily_send_limit: a.daily_send_limit,
        status: a.status,
        blocked_reason: a.blocked_reason,
        blocked_at: a.blocked_at ? a.blocked_at.toISOString() : null,
        owner_name: a.type === 'SYSTEM' ? 'SuperPay System' : a.owner_name,
        owner_phone: a.owner_phone,
        created_at: a.created_at.toISOString(),
      })),
      next_cursor: nextCursor,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/admin/accounts/:id', async (req, res, next) => {
  try {
    const accountId = z.string().uuid().parse(req.params.id);
    const accRes = await pool.query<{
      id: string;
      user_id: string | null;
      type: 'USER' | 'MERCHANT' | 'SYSTEM';
      balance: number;
      daily_send_limit: number | null;
      status: 'ACTIVE' | 'BLOCKED';
      blocked_reason: string | null;
      blocked_at: Date | null;
      created_at: Date;
      owner_name: string | null;
      owner_phone: string | null;
      used_today: number;
    }>(
      `SELECT
         a.id, a.user_id, a.type, a.balance, a.daily_send_limit, a.status,
         a.blocked_reason, a.blocked_at, a.created_at,
         u.name AS owner_name, u.phone AS owner_phone,
         COALESCE(d.total_sent, 0) AS used_today
       FROM accounts a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN daily_usage d
         ON d.account_id = a.id
        AND d.usage_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
       WHERE a.id = $1`,
      [accountId],
    );

    const acc = accRes.rows[0];
    if (!acc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found');
    }

    const histRes = await pool.query<{
      id: string;
      type: string;
      from_account_id: string;
      to_account_id: string;
      amount: number;
      status: string;
      failure_reason: string | null;
      reference: string | null;
      created_at: Date;
    }>(
      `SELECT id, type, from_account_id, to_account_id, amount, status, failure_reason, reference, created_at
       FROM transfers
       WHERE from_account_id = $1 OR to_account_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
      [accountId],
    );

    res.status(200).json({
      account: {
        id: acc.id,
        user_id: acc.user_id,
        type: acc.type,
        balance: acc.balance,
        daily_send_limit: acc.daily_send_limit,
        used_today: acc.used_today,
        status: acc.status,
        blocked_reason: acc.blocked_reason,
        blocked_at: acc.blocked_at ? acc.blocked_at.toISOString() : null,
        owner_name: acc.type === 'SYSTEM' ? 'SuperPay System' : acc.owner_name,
        owner_phone: acc.owner_phone,
        created_at: acc.created_at.toISOString(),
      },
      transfers: histRes.rows.map((t) => ({
        ...t,
        created_at: t.created_at.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/admin/accounts/:id/block', async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const accountId = z.string().uuid().parse(req.params.id);
    const body = blockAccountSchema.parse(req.body);

    const accRes = await pool.query<{ id: string; user_id: string | null; type: string }>(
      'SELECT id, user_id, type FROM accounts WHERE id = $1',
      [accountId],
    );
    const acc = accRes.rows[0];
    if (!acc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found');
    }
    if (acc.type === 'SYSTEM') {
      throw new AppError(400, ERROR_CODES.FORBIDDEN, 'Cannot block the SYSTEM account');
    }

    await pool.query(
      `UPDATE accounts
       SET status = 'BLOCKED', blocked_reason = $2, blocked_at = now()
       WHERE id = $1`,
      [accountId, body.reason],
    );

    if (acc.user_id) {
      await revokeAllUserSessions(acc.user_id);
    }

    await writeAuditLog(pool, {
      actor_user_id: auth.userId,
      actor_role: 'ADMIN',
      action: AUDIT_ACTIONS.ACCOUNT_BLOCKED,
      target_type: 'account',
      target_id: accountId,
      metadata: { reason: body.reason },
      ip: req.ip ?? null,
      request_id: typeof res.locals.requestId === 'string' ? res.locals.requestId : null,
    });

    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/admin/accounts/:id/unblock', async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const accountId = z.string().uuid().parse(req.params.id);

    const accRes = await pool.query<{ id: string; type: string }>(
      'SELECT id, type FROM accounts WHERE id = $1',
      [accountId],
    );
    const acc = accRes.rows[0];
    if (!acc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found');
    }
    if (acc.type === 'SYSTEM') {
      throw new AppError(400, ERROR_CODES.FORBIDDEN, 'Cannot unblock the SYSTEM account');
    }

    await pool.query(
      `UPDATE accounts
       SET status = 'ACTIVE', blocked_reason = NULL, blocked_at = NULL
       WHERE id = $1`,
      [accountId],
    );

    await writeAuditLog(pool, {
      actor_user_id: auth.userId,
      actor_role: 'ADMIN',
      action: AUDIT_ACTIONS.ACCOUNT_UNBLOCKED,
      target_type: 'account',
      target_id: accountId,
      ip: req.ip ?? null,
      request_id: typeof res.locals.requestId === 'string' ? res.locals.requestId : null,
    });

    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/admin/accounts/:id/limit', async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const accountId = z.string().uuid().parse(req.params.id);
    const body = updateLimitSchema.parse(req.body);

    const accRes = await pool.query<{ id: string; type: string; daily_send_limit: number | null }>(
      'SELECT id, type, daily_send_limit FROM accounts WHERE id = $1',
      [accountId],
    );
    const acc = accRes.rows[0];
    if (!acc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found');
    }
    if (acc.type === 'SYSTEM') {
      throw new AppError(400, ERROR_CODES.FORBIDDEN, 'SYSTEM account limit cannot be set');
    }

    await pool.query('UPDATE accounts SET daily_send_limit = $2 WHERE id = $1', [
      accountId,
      body.daily_send_limit,
    ]);

    await writeAuditLog(pool, {
      actor_user_id: auth.userId,
      actor_role: 'ADMIN',
      action: AUDIT_ACTIONS.ACCOUNT_LIMIT_UPDATED,
      target_type: 'account',
      target_id: accountId,
      metadata: {
        previous_limit: acc.daily_send_limit,
        new_limit: body.daily_send_limit,
      },
      ip: req.ip ?? null,
      request_id: typeof res.locals.requestId === 'string' ? res.locals.requestId : null,
    });

    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/admin/top-ups', async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const rawIdemKey = req.header('idempotency-key');
    if (!rawIdemKey) {
      throw new AppError(
        400,
        ERROR_CODES.IDEMPOTENCY_KEY_MISSING,
        'Idempotency-Key header is required',
      );
    }
    const idempotencyKey = idempotencyKeySchema.parse(rawIdemKey);
    const body = adminTopUpSchema.parse(req.body);

    if (body.amount > MAX_TOPUP_AMOUNT) {
      throw new AppError(
        400,
        ERROR_CODES.TOPUP_LIMIT_EXCEEDED,
        `Top-up amount cannot exceed ${MAX_TOPUP_AMOUNT}`,
      );
    }

    const ip = req.ip ?? req.socket.remoteAddress ?? null;
    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : null;

    await verifyUserPinWithLockout({
      userId: auth.userId,
      pinType: 'transaction',
      pin: body.transaction_pin,
      ip,
      requestId,
    });

    const sysRes = await pool.query<{ id: string }>(
      "SELECT id FROM accounts WHERE type = 'SYSTEM'",
    );
    const sysAcc = sysRes.rows[0];
    if (!sysAcc) {
      throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'SYSTEM account is not initialized');
    }

    const targetRes = await pool.query<{ id: string; type: string }>(
      'SELECT id, type FROM accounts WHERE id = $1',
      [body.target_account_id],
    );
    const targetAcc = targetRes.rows[0];
    if (!targetAcc) {
      throw new AppError(404, ERROR_CODES.RECIPIENT_NOT_FOUND, 'Target account not found');
    }
    if (targetAcc.type === 'SYSTEM') {
      throw new AppError(
        400,
        ERROR_CODES.TRANSFER_TO_SYSTEM_NOT_ALLOWED,
        'Cannot top up the SYSTEM account',
      );
    }

    const requestHash = sha256Hex(
      canonicalJson({
        type: 'TOP_UP',
        target_account_id: body.target_account_id,
        amount: body.amount,
        reference: body.reference ?? null,
      }),
    );

    const outcome = await executeTransfer({
      type: 'TOP_UP',
      fromAccountId: sysAcc.id,
      toAccountId: targetAcc.id,
      amount: body.amount,
      idempotencyKey,
      requestHash,
      initiatedBy: auth.userId,
      actorRole: 'ADMIN',
      reference: body.reference ?? null,
      ip,
      requestId,
    });

    if (outcome.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(outcome.statusCode).json({ transfer: outcome.transfer });
  } catch (err) {
    next(err);
  }
});
