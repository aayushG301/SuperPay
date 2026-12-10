import {
  AUDIT_ACTIONS,
  DEFAULT_DAILY_LIMITS,
  ERROR_CODES,
  SESSION_ABSOLUTE_HOURS,
  type AuthLevel,
  type RegisterInput,
} from '@superpay/shared';
import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { writeAuditLog } from '../../lib/audit.js';
import { hashPin, randomTokenBase64Url, sha256Hex, verifyPin } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import {
  createSession,
  findUserByPhone,
  listActiveSessions,
  revokeAllUserSessions,
  revokeSessionById,
} from './repo.js';
import { handleUnknownPhoneAttempt, verifyUserPinWithLockout } from './pinLockout.js';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export async function registerUser(input: RegisterInput, meta: RequestMeta) {
  const pinHash = await hashPin(input.pin);
  const txnPinHash = await hashPin(input.transaction_pin);
  const dailyLimit =
    input.role === 'MERCHANT' ? DEFAULT_DAILY_LIMITS.MERCHANT : DEFAULT_DAILY_LIMITS.USER;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userRes = await client.query<{
      id: string;
      phone: string;
      name: string;
      role: 'USER' | 'MERCHANT';
      created_at: Date;
    }>(
      `INSERT INTO users (phone, name, role, pin_hash, transaction_pin_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, phone, name, role, created_at`,
      [input.phone, input.name, input.role, pinHash, txnPinHash],
    );
    const user = userRes.rows[0];
    if (!user) throw new Error('Insert user failed');

    const accRes = await client.query<{
      id: string;
      type: 'USER' | 'MERCHANT';
      balance: number;
      daily_send_limit: number;
      status: 'ACTIVE';
    }>(
      `INSERT INTO accounts (user_id, type, balance, daily_send_limit)
       VALUES ($1, $2, 0, $3)
       RETURNING id, type, balance, daily_send_limit, status`,
      [user.id, input.role, dailyLimit],
    );
    const account = accRes.rows[0];
    if (!account) throw new Error('Insert account failed');

    await writeAuditLog(client, {
      actor_user_id: user.id,
      actor_role: user.role,
      action: AUDIT_ACTIONS.LOGIN_SUCCESS,
      target_type: 'user',
      target_id: user.id,
      metadata: { event: 'registered', role: user.role },
      ip: meta.ip,
      request_id: meta.requestId,
    });

    await client.query('COMMIT');

    const rawToken = randomTokenBase64Url(32);
    const expiresAt = new Date(Date.now() + SESSION_ABSOLUTE_HOURS * 3600 * 1000);
    await createSession({
      userId: user.id,
      tokenHash: sha256Hex(rawToken),
      authLevel: 'PIN',
      ip: meta.ip,
      userAgent: meta.userAgent,
      expiresAt,
    });

    return {
      sessionToken: rawToken,
      expiresAt,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        biometric_required: false,
        auth_level: 'PIN' as AuthLevel,
        account_id: account.id,
      },
    };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === '23505'
    ) {
      throw new AppError(409, ERROR_CODES.VALIDATION_ERROR, 'Phone number is already registered');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function loginUser(input: { phone: string; pin: string }, meta: RequestMeta) {
  const user = await findUserByPhone(input.phone);
  if (!user) {
    return handleUnknownPhoneAttempt(input.phone, input.pin);
  }

  await verifyUserPinWithLockout({
    userId: user.id,
    pinType: 'login',
    pin: input.pin,
    ip: meta.ip,
    requestId: meta.requestId,
  });

  if (user.account_status === 'BLOCKED') {
    throw new AppError(403, ERROR_CODES.ACCOUNT_BLOCKED, 'Account is blocked');
  }

  // In Phases 1-2, DEV_SKIP_BIOMETRIC (non-prod only) lets admin bootstrap before Phase 3 WebAuthn.
  // Phase 3 replaces this with mandatory WebAuthn challenge/verify.
  const canSkipBiometric = env.DEV_SKIP_BIOMETRIC && env.NODE_ENV !== 'production';
  const authLevel: AuthLevel =
    user.biometric_required && canSkipBiometric ? 'PIN_BIOMETRIC' : 'PIN';

  if (user.biometric_required && !canSkipBiometric) {
    throw new AppError(
      403,
      ERROR_CODES.BIOMETRIC_REQUIRED,
      'WebAuthn biometric verification is required',
    );
  }

  const rawToken = randomTokenBase64Url(32);
  const expiresAt = new Date(Date.now() + SESSION_ABSOLUTE_HOURS * 3600 * 1000);
  await createSession({
    userId: user.id,
    tokenHash: sha256Hex(rawToken),
    authLevel,
    ip: meta.ip,
    userAgent: meta.userAgent,
    expiresAt,
  });

  await writeAuditLog(pool, {
    actor_user_id: user.id,
    actor_role: user.role,
    action: AUDIT_ACTIONS.LOGIN_SUCCESS,
    target_type: 'user',
    target_id: user.id,
    metadata: { auth_level: authLevel },
    ip: meta.ip,
    request_id: meta.requestId,
  });

  return {
    sessionToken: rawToken,
    expiresAt,
    user: {
      id: user.id,
      phone: user.phone,
      name: user.name,
      role: user.role,
      biometric_required: user.biometric_required,
      auth_level: authLevel,
      account_id: user.account_id,
    },
  };
}

export async function logoutUser(
  sessionId: string,
  userId: string,
  role: 'USER' | 'MERCHANT' | 'ADMIN',
  meta: RequestMeta,
): Promise<void> {
  await revokeSessionById(sessionId, userId);
  await writeAuditLog(pool, {
    actor_user_id: userId,
    actor_role: role,
    action: AUDIT_ACTIONS.LOGOUT,
    target_type: 'session',
    target_id: sessionId,
    ip: meta.ip,
    request_id: meta.requestId,
  });
}

export async function changePin(params: {
  userId: string;
  role: 'USER' | 'MERCHANT' | 'ADMIN';
  pinType: 'login' | 'transaction';
  currentPin: string;
  newPin: string;
  meta: RequestMeta;
}): Promise<void> {
  await verifyUserPinWithLockout({
    userId: params.userId,
    pinType: params.pinType,
    pin: params.currentPin,
    ip: params.meta.ip,
    requestId: params.meta.requestId,
  });

  const userRes = await pool.query<{ pin_hash: string; transaction_pin_hash: string }>(
    'SELECT pin_hash, transaction_pin_hash FROM users WHERE id = $1',
    [params.userId],
  );
  const hashes = userRes.rows[0];
  if (!hashes) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found');

  const otherHash = params.pinType === 'login' ? hashes.transaction_pin_hash : hashes.pin_hash;
  if (await verifyPin(otherHash, params.newPin)) {
    throw new AppError(
      400,
      ERROR_CODES.VALIDATION_ERROR,
      'Login PIN and transaction PIN cannot be the same',
    );
  }

  const newHash = await hashPin(params.newPin);
  const col = params.pinType === 'login' ? 'pin_hash' : 'transaction_pin_hash';
  await pool.query(`UPDATE users SET ${col} = $2 WHERE id = $1`, [params.userId, newHash]);
  await revokeAllUserSessions(params.userId);

  await writeAuditLog(pool, {
    actor_user_id: params.userId,
    actor_role: params.role,
    action: AUDIT_ACTIONS.PIN_CHANGED,
    target_type: 'user',
    target_id: params.userId,
    metadata: { pin_type: params.pinType },
    ip: params.meta.ip,
    request_id: params.meta.requestId,
  });
}

export { listActiveSessions, revokeSessionById };
