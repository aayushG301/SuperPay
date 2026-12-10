import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES } from '@superpay/shared';
import { redis } from './redis.js';
import { AppError } from './errors.js';

// Atomic token bucket in Redis:
// KEYS[1] = bucket key
// ARGV[1] = capacity (max tokens)
// ARGV[2] = refill_per_ms (tokens / millisecond)
// ARGV[3] = now_ms
// ARGV[4] = ttl_seconds
// Returns { allowed (1|0), remaining_floor, retry_after_sec }
const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local ttl_sec = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local last_ts = tonumber(data[2])

if tokens == nil or last_ts == nil then
  tokens = capacity
  last_ts = now_ms
else
  local elapsed = math.max(0, now_ms - last_ts)
  tokens = math.min(capacity, tokens + elapsed * refill_per_ms)
  last_ts = now_ms
end

local allowed = 0
local retry_after = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  local needed = 1 - tokens
  retry_after = math.ceil((needed / refill_per_ms) / 1000)
end

redis.call('HMSET', key, 'tokens', tokens, 'ts', last_ts)
redis.call('EXPIRE', key, ttl_sec)

return { allowed, math.floor(tokens), retry_after }
`;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function consumeRateLimit(
  bucketKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  const refillPerMs = limit / (windowSeconds * 1000);
  const nowMs = Date.now();
  const ttlSec = Math.max(windowSeconds * 2, 60);

  const raw = (await redis.eval(
    TOKEN_BUCKET_LUA,
    1,
    `rl:${bucketKey}`,
    limit,
    refillPerMs,
    nowMs,
    ttlSec,
  )) as [number, number, number];

  return {
    allowed: raw[0] === 1,
    remaining: raw[1],
    retryAfterSeconds: Math.max(1, raw[2]),
  };
}

export function rateLimitMiddleware(options: {
  name: string;
  limit: number;
  windowSeconds: number;
  keyFn: (req: Request, res: Response) => string | null;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identity = options.keyFn(req, res);
    if (!identity) {
      next();
      return;
    }

    const result = await consumeRateLimit(
      `${options.name}:${identity}`,
      options.limit,
      options.windowSeconds,
    );

    res.setHeader('X-RateLimit-Limit', String(options.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      next(
        new AppError(429, ERROR_CODES.RATE_LIMITED, 'Too many requests', {
          retry_after_seconds: result.retryAfterSeconds,
        }),
      );
      return;
    }

    next();
  };
}

export function ipRateLimit(name: string, limit: number, windowSeconds = 60) {
  return rateLimitMiddleware({
    name,
    limit,
    windowSeconds,
    keyFn: (req) => req.ip ?? req.socket.remoteAddress ?? 'unknown',
  });
}
