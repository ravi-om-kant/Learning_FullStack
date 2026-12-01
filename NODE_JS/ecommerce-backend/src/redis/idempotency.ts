import { redis, rkey } from './client.js';

/**
 * Idempotency for checkout, modelled on Stripe's Idempotency-Key header.
 *
 * Flow:
 *  1. SET NX a "processing" record (short TTL). Only one request can win this.
 *  2. The winner does the work, then stores the final response for 24 hours.
 *  3. A retry with the same key replays the stored response instead of creating a second order.
 *  4. The same key with a different request body is rejected (422), because that is a client bug.
 *
 * This layer FAILS CLOSED: if Redis is down, the caller gets an error instead of a risk of duplicate orders.
 * The database has a unique (user_id, idempotency_key) constraint as the final guard.
 */

export type IdempotencyDecision =
  | { kind: 'acquired' }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'in_progress' }
  | { kind: 'key_reused' };

interface StoredRecord {
  requestHash: string;
  state: 'processing' | 'done';
  status?: number;
  body?: unknown;
}

const PROCESSING_TTL_SECONDS = 120;
const COMPLETED_TTL_SECONDS = 24 * 60 * 60;

function recordKey(userId: string, key: string): string {
  return rkey('idem', 'checkout', userId, key);
}

export async function beginIdempotent(userId: string, key: string, requestHash: string): Promise<IdempotencyDecision> {
  const redisKey = recordKey(userId, key);
  const processing: StoredRecord = { requestHash, state: 'processing' };

  const claimed = await redis.set(redisKey, JSON.stringify(processing), { nx: true, ex: PROCESSING_TTL_SECONDS });
  if (claimed === 'OK') {
    return { kind: 'acquired' };
  }

  const raw = await redis.get<string>(redisKey);
  if (typeof raw !== 'string') {
    return { kind: 'in_progress' };
  }

  const existing = JSON.parse(raw) as StoredRecord;
  if (existing.requestHash !== requestHash) {
    return { kind: 'key_reused' };
  }
  if (existing.state === 'done') {
    return { kind: 'replay', status: existing.status ?? 201, body: existing.body };
  }
  return { kind: 'in_progress' };
}

export async function completeIdempotent(
  userId: string,
  key: string,
  requestHash: string,
  status: number,
  body: unknown,
): Promise<void> {
  const done: StoredRecord = { requestHash, state: 'done', status, body };
  await redis.set(recordKey(userId, key), JSON.stringify(done), { ex: COMPLETED_TTL_SECONDS });
}

/** Called when the request failed, so the client can fix its cart and retry with the same key. */
export async function releaseIdempotent(userId: string, key: string): Promise<void> {
  await redis.del(recordKey(userId, key));
}
