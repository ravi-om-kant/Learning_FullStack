import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { refreshTokens, sessions, users } from '../../db/schema/index.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import type { Role } from '../../rbac/permissions.js';
import { revokeSessionAccess } from './revocation.js';
import { signAccessToken } from './tokens.js';

/**
 * Sessions and refresh-token rotation.
 *
 * A session is one device's login. Each session has a chain of refresh tokens:
 *   token A (used) -> token B (used) -> token C (active)
 * Every refresh marks the old token as used and issues a new one. Presenting a used token again means the
 * token was copied (for example, stolen from a device). We then end the whole session, so the attacker's copy
 * and the victim's copy both stop working, and the victim has to log in again.
 */

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

/** Creates a new session with its first refresh token. Called after a successful login. */
export async function startSession(userId: string, role: Role, ctx: RequestContext): Promise<IssuedSession> {
  const refreshToken = randomToken(32);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  const sessionId = await db.transaction(async (tx) => {
    const [session] = await tx
      .insert(sessions)
      .values({
        userId,
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent?.slice(0, 300) ?? null,
        expiresAt,
      })
      .returning({ id: sessions.id });
    if (!session) {
      throw new Error('session insert returned no row');
    }
    await tx.insert(refreshTokens).values({
      sessionId: session.id,
      tokenHash: sha256(refreshToken),
      expiresAt,
    });
    return session.id;
  });

  const { token, expiresInSeconds } = signAccessToken(userId, sessionId, role);
  return {
    sessionId,
    accessToken: token,
    accessTokenExpiresIn: expiresInSeconds,
    refreshToken,
    refreshTokenExpiresAt: expiresAt,
  };
}

/** Rotates a refresh token. Returns a new access token and a new refresh token. */
export async function rotateRefreshToken(rawToken: string, ctx: RequestContext): Promise<IssuedSession> {
  const now = new Date();
  const [row] = await db
    .select({
      tokenId: refreshTokens.id,
      tokenExpiresAt: refreshTokens.expiresAt,
      tokenUsedAt: refreshTokens.usedAt,
      sessionId: sessions.id,
      sessionExpiresAt: sessions.expiresAt,
      sessionRevokedAt: sessions.revokedAt,
      userId: users.id,
      role: users.role,
      status: users.status,
    })
    .from(refreshTokens)
    .innerJoin(sessions, eq(sessions.id, refreshTokens.sessionId))
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(refreshTokens.tokenHash, sha256(rawToken)))
    .limit(1);

  if (!row) {
    throw Errors.unauthenticated('Refresh token is invalid', 'INVALID_REFRESH');
  }

  if (row.tokenUsedAt !== null) {
    await endSession(row.sessionId, 'refresh-token-reuse');
    logger.warn({ sessionId: row.sessionId, userId: row.userId }, 'refresh token reuse detected, session revoked');
    throw Errors.unauthenticated(
      'This session was signed out for your security. Please log in again.',
      'TOKEN_REUSED',
    );
  }

  if (row.sessionRevokedAt !== null || row.sessionExpiresAt <= now || row.tokenExpiresAt <= now) {
    throw Errors.unauthenticated('This session has ended. Please log in again.', 'SESSION_ENDED');
  }

  if (row.status !== 'ACTIVE') {
    throw Errors.forbidden('This account has been suspended', 'ACCOUNT_SUSPENDED');
  }

  const nextToken = randomToken(32);
  const rotated = await db.transaction(async (tx) => {
    // Atomic claim: only one concurrent request can flip usedAt from NULL, so a race is detected too.
    const claimed = await tx
      .update(refreshTokens)
      .set({ usedAt: now })
      .where(and(eq(refreshTokens.id, row.tokenId), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });
    if (claimed.length === 0) {
      return false;
    }
    await tx.insert(refreshTokens).values({
      sessionId: row.sessionId,
      tokenHash: sha256(nextToken),
      // The absolute session lifetime does not reset on refresh. The user must log in again after it ends.
      expiresAt: row.sessionExpiresAt,
    });
    await tx
      .update(sessions)
      .set({ lastUsedAt: now, ip: ctx.ip ?? null })
      .where(eq(sessions.id, row.sessionId));
    return true;
  });

  if (!rotated) {
    await endSession(row.sessionId, 'concurrent-refresh');
    throw Errors.unauthenticated(
      'This session was signed out for your security. Please log in again.',
      'TOKEN_REUSED',
    );
  }

  const { token, expiresInSeconds } = signAccessToken(row.userId, row.sessionId, row.role);
  return {
    sessionId: row.sessionId,
    accessToken: token,
    accessTokenExpiresIn: expiresInSeconds,
    refreshToken: nextToken,
    refreshTokenExpiresAt: row.sessionExpiresAt,
  };
}

/** Ends one session: marks it revoked in PostgreSQL and blocks its access tokens in Redis. */
export async function endSession(sessionId: string, reason: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  await revokeSessionAccess(sessionId);
  logger.info({ sessionId, reason }, 'session ended');
}

/** Ends every active session of a user, optionally keeping one (the current device). Returns how many ended. */
export async function endAllSessions(userId: string, exceptSessionId?: string): Promise<number> {
  const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
  if (exceptSessionId) {
    conditions.push(ne(sessions.id, exceptSessionId));
  }
  const ended = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(...conditions))
    .returning({ id: sessions.id });
  await Promise.all(ended.map((session) => revokeSessionAccess(session.id)));
  return ended.length;
}

export async function listActiveSessions(userId: string, currentSessionId: string) {
  const rows = await db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.lastUsedAt));
  return rows.map((row) => ({ ...row, current: row.id === currentSessionId }));
}
