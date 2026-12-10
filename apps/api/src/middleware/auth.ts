import type { NextFunction, Request, Response } from 'express';
import {
  ADMIN_SESSION_IDLE_MINUTES,
  ERROR_CODES,
  SESSION_IDLE_MINUTES,
  type AuthLevel,
  type UserRole,
} from '@superpay/shared';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { sha256Hex } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';

export interface AuthContext {
  sessionId: string;
  userId: string;
  phone: string;
  name: string;
  role: UserRole;
  authLevel: AuthLevel;
  biometricRequired: boolean;
  accountId: string | null;
  accountStatus: 'ACTIVE' | 'BLOCKED' | null;
}

declare module 'express-serve-static-core' {
  interface Locals {
    requestId?: string;
    auth?: AuthContext;
  }
}

interface SessionRow {
  session_id: string;
  user_id: string;
  auth_level: AuthLevel;
  last_seen_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  phone: string;
  name: string;
  role: UserRole;
  biometric_required: boolean;
  account_id: string | null;
  account_status: 'ACTIVE' | 'BLOCKED' | null;
}

export function requireOriginCheck(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  // API-key routes (/v1/*) do not use browser cookies
  if (req.path.startsWith('/v1/')) {
    next();
    return;
  }

  const origin = req.header('origin');
  if (!origin || origin !== env.WEB_ORIGIN) {
    next(new AppError(403, ERROR_CODES.FORBIDDEN, 'Invalid or missing Origin header'));
    return;
  }

  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const rawToken = cookies?.[env.SESSION_COOKIE_NAME];
  if (typeof rawToken !== 'string' || rawToken.length < 16) {
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required'));
    return;
  }

  const tokenHash = sha256Hex(rawToken);
  const result = await pool.query<SessionRow>(
    `SELECT
       s.id AS session_id,
       s.user_id,
       s.auth_level,
       s.last_seen_at,
       s.expires_at,
       s.revoked_at,
       u.phone,
       u.name,
       u.role,
       u.biometric_required,
       a.id AS account_id,
       a.status AS account_status
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN accounts a ON a.user_id = u.id
     WHERE s.token_hash = $1`,
    [tokenHash],
  );

  const row = result.rows[0];
  if (!row) {
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Invalid or expired session'));
    return;
  }

  if (row.account_status === 'BLOCKED') {
    next(new AppError(403, ERROR_CODES.ACCOUNT_BLOCKED, 'Account is blocked'));
    return;
  }

  if (row.revoked_at !== null) {
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Invalid or expired session'));
    return;
  }

  const now = Date.now();
  if (row.expires_at.getTime() <= now) {
    await pool.query(
      'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
      [row.session_id],
    );
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Session expired'));
    return;
  }

  const idleLimitMs =
    (row.role === 'ADMIN' ? ADMIN_SESSION_IDLE_MINUTES : SESSION_IDLE_MINUTES) * 60 * 1000;
  if (now - row.last_seen_at.getTime() > idleLimitMs) {
    await pool.query(
      'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
      [row.session_id],
    );
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Session timed out due to inactivity'));
    return;
  }

  // Refresh idle timestamp when more than 30s has elapsed
  if (now - row.last_seen_at.getTime() > 30_000) {
    await pool.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]);
  }

  res.locals.auth = {
    sessionId: row.session_id,
    userId: row.user_id,
    phone: row.phone,
    name: row.name,
    role: row.role,
    authLevel: row.auth_level,
    biometricRequired: row.biometric_required,
    accountId: row.account_id,
    accountStatus: row.account_status,
  };

  next();
}

export function requireRole(...roles: UserRole[]) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const auth = res.locals.auth;
    if (!auth) {
      next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required'));
      return;
    }
    if (!roles.includes(auth.role)) {
      next(new AppError(403, ERROR_CODES.FORBIDDEN, 'Insufficient permissions'));
      return;
    }
    next();
  };
}

export function requireBiometricSession(_req: Request, res: Response, next: NextFunction): void {
  const auth = res.locals.auth;
  if (!auth) {
    next(new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required'));
    return;
  }
  if (auth.authLevel !== 'PIN_BIOMETRIC') {
    if (env.DEV_SKIP_BIOMETRIC && env.NODE_ENV !== 'production') {
      next();
      return;
    }
    next(new AppError(403, ERROR_CODES.BIOMETRIC_REQUIRED, 'Biometric authentication is required'));
    return;
  }
  next();
}

export function getAuth(res: Response): AuthContext {
  const auth = res.locals.auth;
  if (!auth) {
    throw new AppError(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required');
  }
  return auth;
}
