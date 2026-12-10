import { Router } from 'express';
import { ERROR_CODES, maskPhone, normalizePhone } from '@superpay/shared';
import { pool } from '../../db/pool.js';
import { AppError } from '../../lib/errors.js';
import { rateLimitMiddleware } from '../../lib/rateLimit.js';
import { getAuth, requireAuth, requireRole } from '../../middleware/auth.js';

export const accountsRouter = Router();

const lookupRateLimit = rateLimitMiddleware({
  name: 'recipient_lookup',
  limit: 20,
  windowSeconds: 60,
  keyFn: (_req, res) => res.locals.auth?.accountId ?? res.locals.auth?.userId ?? null,
});

accountsRouter.get(
  '/me/account',
  requireAuth,
  requireRole('USER', 'MERCHANT'),
  async (_req, res, next) => {
    try {
      const auth = getAuth(res);
      const result = await pool.query<{
        id: string;
        type: 'USER' | 'MERCHANT';
        balance: number;
        daily_send_limit: number | null;
        status: 'ACTIVE' | 'BLOCKED';
        created_at: Date;
        used_today: number;
      }>(
        `SELECT
           a.id,
           a.type,
           a.balance,
           a.daily_send_limit,
           a.status,
           a.created_at,
           COALESCE(d.total_sent, 0) AS used_today
         FROM accounts a
         LEFT JOIN daily_usage d
           ON d.account_id = a.id
          AND d.usage_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
         WHERE a.user_id = $1`,
        [auth.userId],
      );
      const account = result.rows[0];
      if (!account) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Account not found');
      }

      const remainingToday =
        account.daily_send_limit === null
          ? null
          : Math.max(0, account.daily_send_limit - account.used_today);

      res.status(200).json({
        account: {
          id: account.id,
          type: account.type,
          balance: account.balance,
          daily_send_limit: account.daily_send_limit,
          used_today: account.used_today,
          remaining_today: remainingToday,
          status: account.status,
          created_at: account.created_at.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

accountsRouter.get(
  '/recipients/lookup',
  requireAuth,
  requireRole('USER', 'MERCHANT'),
  lookupRateLimit,
  async (req, res, next) => {
    try {
      const rawPhone = typeof req.query.phone === 'string' ? req.query.phone : '';
      if (!rawPhone) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'phone query parameter is required');
      }
      const normalized = normalizePhone(rawPhone);
      if (!normalized) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid phone number');
      }

      const result = await pool.query<{
        account_id: string;
        display_name: string;
        type: 'USER' | 'MERCHANT';
        phone: string;
      }>(
        `SELECT a.id AS account_id, u.name AS display_name, a.type, u.phone
         FROM users u
         JOIN accounts a ON a.user_id = u.id
         WHERE u.phone = $1 AND a.type IN ('USER', 'MERCHANT')`,
        [normalized],
      );
      const row = result.rows[0];
      if (!row) {
        throw new AppError(404, ERROR_CODES.RECIPIENT_NOT_FOUND, 'Recipient not found');
      }

      res.status(200).json({
        recipient: {
          account_id: row.account_id,
          display_name: row.display_name,
          type: row.type,
          masked_phone: maskPhone(row.phone),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
