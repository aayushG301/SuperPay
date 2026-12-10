import { AUDIT_ACTIONS, ERROR_CODES, PIN_LOCK_MINUTES, PIN_MAX_ATTEMPTS } from '@superpay/shared';
import { pool } from '../../db/pool.js';
import { writeAuditLog } from '../../lib/audit.js';
import { getDummyPinHash, verifyPin } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { redis } from '../../lib/redis.js';

const UNKNOWN_LOCK_SECONDS = PIN_LOCK_MINUTES * 60;

export async function handleUnknownPhoneAttempt(phone: string, pin: string): Promise<never> {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const lockKey = `pin_lock:unknown:${phone}`;
  const failKey = `pin_fail:unknown:${phone}`;

  const lockTtl = await redis.ttl(lockKey);
  // Always run argon2 verification against dummy hash to prevent timing enumeration
  await verifyPin(await getDummyPinHash(), pin);

  if (lockTtl > 0) {
    throw new AppError(
      423,
      ERROR_CODES.ACCOUNT_LOCKED,
      'Account temporarily locked due to failed PIN attempts',
      {
        retry_after_seconds: lockTtl,
      },
    );
  }

  const attempts = await redis.incr(failKey);
  if (attempts === 1) {
    await redis.expire(failKey, UNKNOWN_LOCK_SECONDS);
  }
  if (attempts >= PIN_MAX_ATTEMPTS) {
    await redis.set(lockKey, '1', 'EX', UNKNOWN_LOCK_SECONDS);
    await redis.del(failKey);
    throw new AppError(
      423,
      ERROR_CODES.ACCOUNT_LOCKED,
      'Account temporarily locked due to failed PIN attempts',
      {
        retry_after_seconds: UNKNOWN_LOCK_SECONDS,
      },
    );
  }

  throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid phone number or PIN');
}

interface UserLockRow {
  id: string;
  role: 'USER' | 'MERCHANT' | 'ADMIN';
  pin_hash: string;
  transaction_pin_hash: string;
  failed_pin_attempts: number;
  locked_until: Date | null;
}

export async function verifyUserPinWithLockout(params: {
  userId: string;
  pinType: 'login' | 'transaction';
  pin: string;
  ip: string | null;
  requestId: string | null;
}): Promise<void> {
  const res = await pool.query<UserLockRow>(
    `SELECT id, role, pin_hash, transaction_pin_hash, failed_pin_attempts, locked_until
     FROM users
     WHERE id = $1`,
    [params.userId],
  );
  const user = res.rows[0];
  if (!user) {
    throw new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'User not found');
  }

  const now = Date.now();
  if (user.locked_until && user.locked_until.getTime() > now) {
    const retryAfter = Math.max(1, Math.ceil((user.locked_until.getTime() - now) / 1000));
    throw new AppError(
      423,
      ERROR_CODES.ACCOUNT_LOCKED,
      'Account temporarily locked due to failed PIN attempts',
      {
        retry_after_seconds: retryAfter,
      },
    );
  }

  const hash = params.pinType === 'login' ? user.pin_hash : user.transaction_pin_hash;
  const ok = await verifyPin(hash, params.pin);

  if (!ok) {
    const updated = await pool.query<{ failed_pin_attempts: number; locked_until: Date | null }>(
      `UPDATE users
       SET failed_pin_attempts = CASE
             WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1
             ELSE failed_pin_attempts + 1
           END,
           locked_until = CASE
             WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1 ELSE failed_pin_attempts + 1 END) >= $2
             THEN now() + ($3 || ' minutes')::interval
             ELSE NULL
           END
       WHERE id = $1
       RETURNING failed_pin_attempts, locked_until`,
      [user.id, PIN_MAX_ATTEMPTS, PIN_LOCK_MINUTES],
    );
    const after = updated.rows[0];

    if (params.pinType === 'login') {
      await writeAuditLog(pool, {
        actor_user_id: user.id,
        actor_role: user.role,
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        target_type: 'user',
        target_id: user.id,
        metadata: { attempts: after?.failed_pin_attempts ?? 1 },
        ip: params.ip,
        request_id: params.requestId,
      });
    }

    if (after?.locked_until && after.locked_until.getTime() > Date.now()) {
      await writeAuditLog(pool, {
        actor_user_id: user.id,
        actor_role: user.role,
        action: AUDIT_ACTIONS.PIN_LOCKOUT,
        target_type: 'user',
        target_id: user.id,
        metadata: { pin_type: params.pinType },
        ip: params.ip,
        request_id: params.requestId,
      });
      const retryAfter = Math.max(1, Math.ceil((after.locked_until.getTime() - Date.now()) / 1000));
      throw new AppError(
        423,
        ERROR_CODES.ACCOUNT_LOCKED,
        'Account temporarily locked due to failed PIN attempts',
        {
          retry_after_seconds: retryAfter,
        },
      );
    }

    if (params.pinType === 'transaction') {
      throw new AppError(401, ERROR_CODES.INVALID_TRANSACTION_PIN, 'Invalid transaction PIN');
    }
    throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid phone number or PIN');
  }

  if (user.failed_pin_attempts > 0 || user.locked_until !== null) {
    await pool.query(
      'UPDATE users SET failed_pin_attempts = 0, locked_until = NULL WHERE id = $1',
      [user.id],
    );
  }
}
