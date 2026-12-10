import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ERROR_CODES,
  SESSION_ABSOLUTE_HOURS,
  changePinSchema,
  loginSchema,
  registerSchema,
} from '@superpay/shared';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { ipRateLimit } from '../../lib/rateLimit.js';
import { getAuth, requireAuth } from '../../middleware/auth.js';
import {
  changePin,
  listActiveSessions,
  loginUser,
  logoutUser,
  registerUser,
  revokeSessionById,
  type RequestMeta,
} from './service.js';

export const authRouter = Router();

const authRateLimit = ipRateLimit('auth', 10, 60);

function getMeta(req: Request, res: Response): RequestMeta {
  return {
    ip: req.ip ?? req.socket.remoteAddress ?? null,
    userAgent: req.header('user-agent') ?? null,
    requestId: typeof res.locals.requestId === 'string' ? res.locals.requestId : null,
  };
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(env.SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_ABSOLUTE_HOURS * 3600 * 1000,
  });
}

authRouter.post('/auth/register', authRateLimit, async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const result = await registerUser(body, getMeta(req, res));
    setSessionCookie(res, result.sessionToken);
    res.status(201).json({ user: result.user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/auth/login', authRateLimit, async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await loginUser(body, getMeta(req, res));
    setSessionCookie(res, result.sessionToken);
    res.status(200).json({ user: result.user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/auth/logout', requireAuth, async (req, res, next) => {
  try {
    const auth = getAuth(res);
    await logoutUser(auth.sessionId, auth.userId, auth.role, getMeta(req, res));
    res.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/auth/me', requireAuth, (_req, res) => {
  const auth = getAuth(res);
  res.status(200).json({
    user: {
      id: auth.userId,
      phone: auth.phone,
      name: auth.name,
      role: auth.role,
      biometric_required: auth.biometricRequired,
      auth_level: auth.authLevel,
      account_id: auth.accountId,
    },
  });
});

authRouter.post('/auth/pin/change', requireAuth, async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const body = changePinSchema.parse(req.body);
    await changePin({
      userId: auth.userId,
      role: auth.role,
      pinType: 'login',
      currentPin: body.current_pin,
      newPin: body.new_pin,
      meta: getMeta(req, res),
    });
    res.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/auth/transaction-pin/change', requireAuth, async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const body = changePinSchema.parse(req.body);
    await changePin({
      userId: auth.userId,
      role: auth.role,
      pinType: 'transaction',
      currentPin: body.current_pin,
      newPin: body.new_pin,
      meta: getMeta(req, res),
    });
    res.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/auth/sessions', requireAuth, async (_req, res, next) => {
  try {
    const auth = getAuth(res);
    const rows = await listActiveSessions(auth.userId);
    res.status(200).json({
      sessions: rows.map((s) => ({
        id: s.id,
        auth_level: s.auth_level,
        ip: s.ip,
        user_agent: s.user_agent,
        created_at: s.created_at.toISOString(),
        last_seen_at: s.last_seen_at.toISOString(),
        expires_at: s.expires_at.toISOString(),
        is_current: s.id === auth.sessionId,
      })),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.delete('/auth/sessions/:id', requireAuth, async (req, res, next) => {
  try {
    const auth = getAuth(res);
    const sessionId = z.string().uuid().parse(req.params.id);
    const revoked = await revokeSessionById(sessionId, auth.userId);
    if (!revoked) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Session not found');
    }
    if (sessionId === auth.sessionId) {
      res.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});
