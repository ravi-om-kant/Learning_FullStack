import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import type { Role } from '../../rbac/permissions.js';

/**
 * Access tokens are short-lived JWTs (15 minutes by default).
 * They carry the session id (sid), so one device can be signed out immediately (see revocation.ts).
 * The algorithm is pinned to HS256 when signing and verifying, which blocks "alg: none" and algorithm-confusion attacks.
 */

export function signAccessToken(userId: string, sessionId: string, role: Role): { token: string; expiresInSeconds: number } {
  const expiresInSeconds = env.ACCESS_TOKEN_TTL_SECONDS;
  const token = jwt.sign({ sid: sessionId, role }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: expiresInSeconds,
    jwtid: randomUUID(),
  });
  return { token, expiresInSeconds };
}

export interface VerifiedAccessToken {
  userId: string;
  sessionId: string;
  role: Role;
}

export function verifyAccessToken(token: string): VerifiedAccessToken {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }) as jwt.JwtPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw Errors.unauthenticated('Access token has expired', 'TOKEN_EXPIRED');
    }
    throw Errors.unauthenticated('Access token is invalid', 'TOKEN_INVALID');
  }

  const { sub, sid, role } = payload as { sub?: string; sid?: string; role?: Role };
  if (!sub || !sid || !role) {
    throw Errors.unauthenticated('Access token is invalid', 'TOKEN_INVALID');
  }
  return { userId: sub, sessionId: sid, role };
}
