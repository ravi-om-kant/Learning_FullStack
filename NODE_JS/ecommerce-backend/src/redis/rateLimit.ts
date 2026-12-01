import { Ratelimit, type Duration } from '@upstash/ratelimit';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { redis, rkey } from './client.js';

/**
 * Sliding-window rate limits stored in Redis, so every API instance shares the same counters.
 * The limiter FAILS OPEN: if Redis is unreachable, requests are allowed and the failure is logged.
 * Availability is more important than strict limiting during a short Redis outage.
 */

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

const limiters = new Map<string, Ratelimit>();

function limiterFor(name: string, limit: number, window: Duration): Ratelimit {
  const id = `${name}|${limit}|${window}`;
  let limiter = limiters.get(id);
  if (!limiter) {
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(limit, window),
      prefix: rkey('rl', name),
      analytics: false,
    });
    limiters.set(id, limiter);
  }
  return limiter;
}

export async function consumeRateLimit(
  name: string,
  identifier: string,
  limit: number,
  window: Duration,
): Promise<RateLimitResult> {
  // RATE_LIMIT_SCALE raises every limit at once (see .env.example). The default of 1 keeps the configured limits.
  const effectiveLimit = Math.max(1, Math.round(limit * env.RATE_LIMIT_SCALE));
  try {
    const result = await limiterFor(name, effectiveLimit, window).limit(identifier);
    return {
      success: result.success,
      limit: result.limit,
      remaining: result.remaining,
      retryAfterSeconds: Math.max(0, Math.ceil((result.reset - Date.now()) / 1000)),
    };
  } catch (error) {
    logger.warn({ err: error, name }, 'rate limiter unavailable, failing open');
    return { success: true, limit: effectiveLimit, remaining: effectiveLimit, retryAfterSeconds: 0 };
  }
}
