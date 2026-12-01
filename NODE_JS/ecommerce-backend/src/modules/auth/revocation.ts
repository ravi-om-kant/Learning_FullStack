import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { redis, rkey } from '../../redis/client.js';

/**
 * Immediate revocation of access tokens.
 *
 * JWTs are stateless, so the server cannot delete one. Instead, when a session ends (logout, password change,
 * admin suspension) we set a flag in Redis for that session id. The flag lives as long as the longest-lived
 * access token could, so it is cleaned up automatically.
 *
 * This check FAILS CLOSED: if Redis is down we cannot prove a session is still valid, so the request is refused.
 */

function revokedKey(sessionId: string): string {
  return rkey('auth', 'revoked', sessionId);
}

export async function revokeSessionAccess(sessionId: string): Promise<void> {
  // Access tokens are valid for at most ACCESS_TOKEN_TTL_SECONDS, so a flag that lives slightly longer is enough.
  await redis.set(revokedKey(sessionId), '1', { ex: env.ACCESS_TOKEN_TTL_SECONDS + 60 });
}

export async function isSessionRevoked(sessionId: string): Promise<boolean> {
  try {
    return (await redis.get(revokedKey(sessionId))) !== null;
  } catch {
    throw Errors.unavailable('Authentication service is temporarily unavailable');
  }
}
