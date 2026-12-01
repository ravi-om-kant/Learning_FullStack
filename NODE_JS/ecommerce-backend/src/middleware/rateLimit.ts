import type { Duration } from '@upstash/ratelimit';
import type { RequestHandler } from 'express';
import { Errors } from '../lib/errors.js';
import { consumeRateLimit } from '../redis/rateLimit.js';

/**
 * Per-IP rate limit. Sends RateLimit-* headers so clients can back off politely.
 * Use a stricter limit on sensitive routes (login, OTP, password reset) and a looser one globally.
 */
export function rateLimitByIp(name: string, limit: number, window: Duration): RequestHandler {
  return async (req, res, next) => {
    const result = await consumeRateLimit(name, req.ip ?? 'unknown', limit, window);
    res.setHeader('RateLimit-Limit', String(result.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    if (!result.success) {
      throw Errors.tooManyRequests('Too many requests, please slow down', result.retryAfterSeconds);
    }
    next();
  };
}
