import { Redis } from '@upstash/redis';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { Errors } from '../lib/errors.js';

/**
 * Upstash Redis over HTTPS (REST). Each command is one HTTP request, which suits serverless hosting
 * and avoids managing TCP connections. JSON is serialized by our own code, so the stored format is explicit.
 */
export const redis = new Redis({
  url: env.UPSTASH_REDIS_REST_URL,
  token: env.UPSTASH_REDIS_REST_TOKEN,
  automaticDeserialization: false,
});

/**
 * Builds a namespaced key such as "ecom:dev:cart:<userId>".
 * The prefix keeps development, test and production data apart in one shared Redis database.
 */
export function rkey(...parts: string[]): string {
  return [env.REDIS_KEY_PREFIX, ...parts].join(':');
}

/**
 * For features that must FAIL CLOSED (carts, checkout idempotency, auth revocation): if Redis errors,
 * the caller gets a clear 503 instead of a silent fallback that could create duplicates or skip a check.
 */
export async function redisRequired<T>(operation: () => Promise<T>, message?: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    logger.error({ err: error }, 'Redis operation failed');
    throw Errors.unavailable(message);
  }
}

/** Resolves true when Redis answers PING within the timeout. Used by the readiness probe. */
export async function pingRedis(timeoutMs = 1_500): Promise<boolean> {
  const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), timeoutMs));
  const ping = redis.ping().then((reply) => reply === 'PONG').catch(() => false);
  return Promise.race([ping, timeout]);
}
