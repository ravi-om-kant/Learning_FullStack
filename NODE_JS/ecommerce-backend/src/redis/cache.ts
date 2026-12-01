import { logger } from '../lib/logger.js';
import { redis, rkey } from './client.js';

/**
 * Cache-aside: look in Redis first. On a miss, load from the source of truth (PostgreSQL),
 * then store the result with a TTL. The cache FAILS OPEN: if Redis is down, the request still
 * succeeds by going straight to the database.
 */
export async function cacheAside<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  try {
    const cached = await redis.get<string>(key);
    if (typeof cached === 'string') {
      return JSON.parse(cached) as T;
    }
  } catch (error) {
    logger.warn({ err: error, key }, 'cache read failed, using the database instead');
  }

  const value = await load();

  try {
    await redis.set(key, JSON.stringify(value), { ex: ttlSeconds });
  } catch (error) {
    logger.warn({ err: error, key }, 'cache write failed');
  }
  return value;
}

/** Removes keys from the cache. Failures are logged, because the TTL limits how long stale data can live. */
export async function deleteKeys(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch (error) {
    logger.warn({ err: error, keys }, 'cache invalidation failed, entries will expire by TTL');
  }
}

/** Current catalog version. List cache keys include it, so bumping it invalidates every list at once. */
export async function getCatalogVersion(): Promise<string> {
  try {
    return (await redis.get<string>(rkey('catalog', 'version'))) ?? '0';
  } catch {
    return '0';
  }
}

export async function bumpCatalogVersion(): Promise<void> {
  try {
    await redis.incr(rkey('catalog', 'version'));
  } catch (error) {
    logger.warn({ err: error }, 'could not bump catalog version');
  }
}
