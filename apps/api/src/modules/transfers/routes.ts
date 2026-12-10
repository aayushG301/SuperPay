import { Router } from 'express';
import { z } from 'zod';
import {
  ERROR_CODES,
  TRANSFER_STATUSES,
  TRANSFER_TYPES,
  canonicalJson,
  createTransferSchema,
  idempotencyKeySchema,
} from '@superpay/shared';
import { pool } from '../../db/pool.js';
import { sha256Hex } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { decodeCursor, encodeCursor, parsePageLimit } from '../../lib/pagination.js';
import { rateLimitMiddleware } from '../../lib/rateLimit.js';
import { getAuth, requireAuth, requireRole } from '../../middleware/auth.js';
import { verifyUserPinWithLockout } from '../auth/pinLockout.js';
import { executeTransfer } from './execute.js';

export const transfersRouter = Router();

const transferRateLimit = rateLimitMiddleware({
  name: 'transfers_create',
  limit: 30,
  windowSeconds: 60,
  keyFn: (_req, res) => res.locals.auth?.accountId ?? null,
});

transfersRouter.post(
  '/transfers',
  requireAuth,
  requireRole('USER', 'MERCHANT'),
  transferRateLimit,
  async (req, res, next) => {
    try {
      const auth = getAuth(res);
      if (!auth.accountId) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'User does not own an account');
      }

      const rawIdemKey = req.header('idempotency-key');
      if (!rawIdemKey) {
        throw new AppError(
          400,
          ERROR_CODES.IDEMPOTENCY_KEY_MISSING,
          'Idempotency-Key header is required',
        );
      }
      const idempotencyKeyParsed = idempotencyKeySchema.safeParse(rawIdemKey);
      if (!idempotencyKeyParsed.success) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Idempotency-Key must be 8-128 chars of [A-Za-z0-9_-]',
        );
      }
      const idempotencyKey = idempotencyKeyParsed.data;

      const body = createTransferSchema.parse(req.body);

      const ip = req.ip ?? req.socket.remoteAddress ?? null;
      const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : null;

      await verifyUserPinWithLockout({
        userId: auth.userId,
        pinType: 'transaction',
        pin: body.transaction_pin,
        ip,
        requestId,
      });

      if (body.to_account_id === auth.accountId) {
        throw new AppError(400, ERROR_CODES.SELF_TRANSFER, 'Cannot transfer to your own account');
      }

      const recipientRes = await pool.query<{ id: string; type: 'USER' | 'MERCHANT' | 'SYSTEM' }>(
        'SELECT id, type FROM accounts WHERE id = $1',
        [body.to_account_id],
      );
      const recipient = recipientRes.rows[0];
      if (!recipient) {
        throw new AppError(404, ERROR_CODES.RECIPIENT_NOT_FOUND, 'Recipient account not found');
      }
      if (recipient.type === 'SYSTEM') {
        throw new AppError(
          400,
          ERROR_CODES.TRANSFER_TO_SYSTEM_NOT_ALLOWED,
          'Cannot transfer to the system account',
        );
      }

      const transferType = recipient.type === 'MERCHANT' ? 'MERCHANT_PAYMENT' : 'P2P';
      const requestHash = sha256Hex(
        canonicalJson({
          type: transferType,
          to_account_id: body.to_account_id,
          amount: body.amount,
          reference: body.reference ?? null,
          checkout_session_id: body.checkout_session_id ?? null,
        }),
      );

      const outcome = await executeTransfer({
        type: transferType,
        fromAccountId: auth.accountId,
        toAccountId: body.to_account_id,
        amount: body.amount,
        idempotencyKey,
        requestHash,
        initiatedBy: auth.userId,
        actorRole: auth.role === 'MERCHANT' ? 'MERCHANT' : 'USER',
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
  },
);

const listTransfersQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  type: z.enum(TRANSFER_TYPES).optional(),
  status: z.enum(TRANSFER_STATUSES).optional(),
  min_amount: z.coerce.number().int().positive().optional(),
  max_amount: z.coerce.number().int().positive().optional(),
  counterparty: z.string().uuid().optional(),
  direction: z.enum(['in', 'out']).optional(),
  idempotency_key: z.string().min(1).max(128).optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
});

transfersRouter.get(
  '/transfers',
  requireAuth,
  requireRole('USER', 'MERCHANT'),
  async (req, res, next) => {
    try {
      const auth = getAuth(res);
      if (!auth.accountId) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'User does not own an account');
      }

      const q = listTransfersQuerySchema.parse(req.query);
      const limit = parsePageLimit(q.limit);
      const cursor = decodeCursor(q.cursor);

      const conditions: string[] = [];
      const params: unknown[] = [auth.accountId];
      let idx = 2;

      if (q.direction === 'out') {
        conditions.push('t.from_account_id = $1');
      } else if (q.direction === 'in') {
        conditions.push('t.to_account_id = $1');
      } else {
        conditions.push('(t.from_account_id = $1 OR t.to_account_id = $1)');
      }

      if (q.type) {
        conditions.push(`t.type = $${idx++}`);
        params.push(q.type);
      }
      if (q.status) {
        conditions.push(`t.status = $${idx++}`);
        params.push(q.status);
      }
      if (q.min_amount !== undefined) {
        conditions.push(`t.amount >= $${idx++}`);
        params.push(q.min_amount);
      }
      if (q.max_amount !== undefined) {
        conditions.push(`t.amount <= $${idx++}`);
        params.push(q.max_amount);
      }
      if (q.counterparty) {
        conditions.push(`(t.from_account_id = $${idx} OR t.to_account_id = $${idx})`);
        idx++;
        params.push(q.counterparty);
      }
      if (q.from) {
        conditions.push(`(t.created_at AT TIME ZONE 'Asia/Kolkata')::date >= $${idx++}::date`);
        params.push(q.from);
      }
      if (q.to) {
        conditions.push(`(t.created_at AT TIME ZONE 'Asia/Kolkata')::date <= $${idx++}::date`);
        params.push(q.to);
      }
      if (q.idempotency_key) {
        conditions.push(`t.from_account_id = $1 AND t.idempotency_key = $${idx++}`);
        params.push(q.idempotency_key);
      }
      if (cursor) {
        conditions.push(`(t.created_at, t.id) < ($${idx}::timestamptz, $${idx + 1}::uuid)`);
        idx += 2;
        params.push(cursor.created_at, cursor.id);
      }

      params.push(limit + 1);
      const sqlQuery = `
        SELECT
          t.id, t.type, t.from_account_id, t.to_account_id, t.amount, t.status,
          t.failure_reason, t.reverses_transfer_id, t.idempotency_key, t.reference,
          t.created_at, t.updated_at,
          fu.name AS from_name,
          tu.name AS to_name,
          fa.type AS from_type,
          ta.type AS to_type,
          EXISTS (
            SELECT 1 FROM transfers r
            WHERE r.reverses_transfer_id = t.id AND r.type = 'REFUND' AND r.status = 'SUCCESSFUL'
          ) AS reversed
        FROM transfers t
        JOIN accounts fa ON fa.id = t.from_account_id
        LEFT JOIN users fu ON fu.id = fa.user_id
        JOIN accounts ta ON ta.id = t.to_account_id
        LEFT JOIN users tu ON tu.id = ta.user_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT $${idx}
      `;

      const result = await pool.query<{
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
        from_name: string | null;
        to_name: string | null;
        from_type: string;
        to_type: string;
        reversed: boolean;
      }>(sqlQuery, params);

      const hasMore = result.rows.length > limit;
      const items = hasMore ? result.rows.slice(0, limit) : result.rows;
      const last = items[items.length - 1];
      const nextCursor = hasMore && last ? encodeCursor(last.created_at, last.id) : null;

      res.status(200).json({
        transfers: items.map((r) => ({
          id: r.id,
          type: r.type,
          from_account_id: r.from_account_id,
          to_account_id: r.to_account_id,
          from_name: r.from_type === 'SYSTEM' ? 'SuperPay System' : (r.from_name ?? 'Account'),
          to_name: r.to_name ?? 'Account',
          direction: r.from_account_id === auth.accountId ? 'OUT' : 'IN',
          amount: r.amount,
          status: r.status,
          failure_reason: r.failure_reason,
          reverses_transfer_id: r.reverses_transfer_id,
          idempotency_key: r.idempotency_key,
          reference: r.reference,
          reversed: r.reversed,
          created_at: r.created_at.toISOString(),
          updated_at: r.updated_at.toISOString(),
        })),
        next_cursor: nextCursor,
      });
    } catch (err) {
      next(err);
    }
  },
);

transfersRouter.get(
  '/transfers/:id',
  requireAuth,
  requireRole('USER', 'MERCHANT'),
  async (req, res, next) => {
    try {
      const auth = getAuth(res);
      if (!auth.accountId) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'User does not own an account');
      }
      const transferId = z.string().uuid().parse(req.params.id);

      const tRes = await pool.query<{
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
        from_name: string | null;
        to_name: string | null;
        from_type: string;
        to_type: string;
        reversed: boolean;
      }>(
        `SELECT
           t.id, t.type, t.from_account_id, t.to_account_id, t.amount, t.status,
           t.failure_reason, t.reverses_transfer_id, t.idempotency_key, t.reference,
           t.created_at, t.updated_at,
           fu.name AS from_name,
           tu.name AS to_name,
           fa.type AS from_type,
           ta.type AS to_type,
           EXISTS (
             SELECT 1 FROM transfers r
             WHERE r.reverses_transfer_id = t.id AND r.type = 'REFUND' AND r.status = 'SUCCESSFUL'
           ) AS reversed
         FROM transfers t
         JOIN accounts fa ON fa.id = t.from_account_id
         LEFT JOIN users fu ON fu.id = fa.user_id
         JOIN accounts ta ON ta.id = t.to_account_id
         LEFT JOIN users tu ON tu.id = ta.user_id
         WHERE t.id = $1 AND (t.from_account_id = $2 OR t.to_account_id = $2)`,
        [transferId, auth.accountId],
      );

      const t = tRes.rows[0];
      if (!t) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Transfer not found');
      }

      const evRes = await pool.query<{
        id: string;
        from_status: string | null;
        to_status: string;
        reason: string | null;
        created_at: Date;
      }>(
        `SELECT id, from_status, to_status, reason, created_at
         FROM transfer_events
         WHERE transfer_id = $1
         ORDER BY seq ASC`,
        [t.id],
      );

      const withinDisputeWindow = Date.now() - t.created_at.getTime() <= 7 * 24 * 60 * 60 * 1000;
      const canDispute =
        t.from_account_id === auth.accountId &&
        t.status === 'SUCCESSFUL' &&
        (t.type === 'P2P' || t.type === 'MERCHANT_PAYMENT') &&
        !t.reversed &&
        withinDisputeWindow;

      res.status(200).json({
        transfer: {
          id: t.id,
          type: t.type,
          from_account_id: t.from_account_id,
          to_account_id: t.to_account_id,
          from_name: t.from_type === 'SYSTEM' ? 'SuperPay System' : (t.from_name ?? 'Account'),
          to_name: t.to_name ?? 'Account',
          direction: t.from_account_id === auth.accountId ? 'OUT' : 'IN',
          amount: t.amount,
          status: t.status,
          failure_reason: t.failure_reason,
          reverses_transfer_id: t.reverses_transfer_id,
          idempotency_key: t.idempotency_key,
          reference: t.reference,
          reversed: t.reversed,
          can_dispute: canDispute,
          created_at: t.created_at.toISOString(),
          updated_at: t.updated_at.toISOString(),
        },
        events: evRes.rows.map((e) => ({
          id: e.id,
          from_status: e.from_status,
          to_status: e.to_status,
          reason: e.reason,
          created_at: e.created_at.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);
