import { pool } from '../../db/pool.js';
import type { AccountStatus, AuthLevel, UserRole } from '@superpay/shared';

export interface UserWithAccountRow {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  pin_hash: string;
  transaction_pin_hash: string;
  failed_pin_attempts: number;
  locked_until: Date | null;
  biometric_required: boolean;
  account_id: string | null;
  account_status: AccountStatus | null;
  daily_send_limit: number | null;
  balance: number | null;
}

export async function findUserByPhone(phone: string): Promise<UserWithAccountRow | null> {
  const res = await pool.query<UserWithAccountRow>(
    `SELECT
       u.id, u.phone, u.name, u.role, u.pin_hash, u.transaction_pin_hash,
       u.failed_pin_attempts, u.locked_until, u.biometric_required,
       a.id AS account_id, a.status AS account_status, a.daily_send_limit, a.balance
     FROM users u
     LEFT JOIN accounts a ON a.user_id = u.id
     WHERE u.phone = $1`,
    [phone],
  );
  return res.rows[0] ?? null;
}

export async function createSession(params: {
  userId: string;
  tokenHash: string;
  authLevel: AuthLevel;
  ip: string | null;
  userAgent: string | null;
  expiresAt: Date;
}): Promise<string> {
  const res = await pool.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, auth_level, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      params.userId,
      params.tokenHash,
      params.authLevel,
      params.ip,
      params.userAgent,
      params.expiresAt,
    ],
  );
  const row = res.rows[0];
  if (!row) throw new Error('Failed to create session');
  return row.id;
}

export async function listActiveSessions(userId: string) {
  const res = await pool.query<{
    id: string;
    auth_level: AuthLevel;
    ip: string | null;
    user_agent: string | null;
    created_at: Date;
    last_seen_at: Date;
    expires_at: Date;
  }>(
    `SELECT id, auth_level, ip::text AS ip, user_agent, created_at, last_seen_at, expires_at
     FROM sessions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY last_seen_at DESC`,
    [userId],
  );
  return res.rows;
}

export async function revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
  const res = await pool.query(
    `UPDATE sessions
     SET revoked_at = now()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [sessionId, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await pool.query(
    `UPDATE sessions
     SET revoked_at = now()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
}
