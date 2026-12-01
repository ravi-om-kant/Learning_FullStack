import { and, eq, isNull } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db, type Transaction } from '../../db/client.js';
import { authTokens, refreshTokens, sessions, users } from '../../db/schema/index.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { Errors, isUniqueViolation } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { redis, rkey } from '../../redis/client.js';
import { consumeRateLimit } from '../../redis/rateLimit.js';
import { enqueue, type Writer } from '../outbox/outbox.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';
import { burnPasswordTime, hashPassword, verifyPassword } from './password.js';
import { invalidatePrincipal } from './principal.js';
import { endAllSessions, endSession, listActiveSessions, startSession, type RequestContext } from './sessions.js';
import { verifyOtp } from './otp.js';

/**
 * Account lifecycle: registration, email verification, login with lockout, password reset and change,
 * and session management. Email is sent through the outbox, so a slow email server never blocks a request.
 */

type UserRow = typeof users.$inferSelect;
type TokenType = 'EMAIL_VERIFY' | 'PASSWORD_RESET';

const LOCK_THRESHOLD = 5;
const LOCK_SECONDS = 15 * 60;
const VERIFY_TTL_MINUTES = 24 * 60;
const RESET_TTL_MINUTES = 30;

export function toPublicUser(user: UserRow) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
    phoneVerified: user.phoneVerifiedAt !== null,
    createdAt: user.createdAt,
  };
}

const invalidTokenError = () =>
  Errors.unprocessable('INVALID_TOKEN', 'This link is invalid or has expired. Please request a new one.');

/** Stores only the hash of a single-use token, and returns the raw token for the email. */
async function createAuthToken(writer: Writer, userId: string, type: TokenType, ttlMinutes: number): Promise<string> {
  const token = randomToken(32);
  await writer.insert(authTokens).values({
    userId,
    type,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + ttlMinutes * 60_000),
  });
  return token;
}

async function findUsableToken(token: string, type: TokenType) {
  const [row] = await db
    .select()
    .from(authTokens)
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.type, type)))
    .limit(1);
  if (!row || row.usedAt !== null || row.expiresAt <= new Date()) {
    throw invalidTokenError();
  }
  return row;
}

// ---------- Registration and verification ----------

export async function register(input: RegisterInput) {
  const message = 'Check your email to finish creating your account.';
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);

  if (existing) {
    // Same response and similar timing as a real sign-up, so the API does not reveal which emails are registered.
    await hashPassword(input.password);
    await enqueue(db, 'EMAIL_SEND', {
      to: input.email,
      template: 'email-already-registered',
      data: { name: input.name, appUrl: env.APP_URL },
    });
    return { message };
  }

  const passwordHash = await hashPassword(input.password);
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ name: input.name, email: input.email, passwordHash })
        .returning({ id: users.id });
      if (!user) throw new Error('user insert returned no row');

      const token = await createAuthToken(tx, user.id, 'EMAIL_VERIFY', VERIFY_TTL_MINUTES);
      await enqueue(tx, 'EMAIL_SEND', {
        to: input.email,
        template: 'verify-email',
        data: {
          name: input.name,
          verifyUrl: `${env.APP_URL}/api/v1/auth/verify-email?token=${token}`,
          token,
          expiresHours: 24,
        },
      });
    });
  } catch (error) {
    // A concurrent sign-up with the same email won the race. Respond exactly like the existing-account path.
    if (isUniqueViolation(error)) {
      return { message };
    }
    throw error;
  }
  return { message };
}

export async function verifyEmail(token: string) {
  const row = await findUsableToken(token, 'EMAIL_VERIFY');
  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.id, row.id), isNull(authTokens.usedAt)))
      .returning({ id: authTokens.id });
    if (claimed.length === 0) throw invalidTokenError();
    await tx
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(and(eq(users.id, row.userId), isNull(users.emailVerifiedAt)));
  });
  await invalidatePrincipal(row.userId);
  return { verified: true };
}

export async function resendVerification(email: string) {
  const limit = await consumeRateLimit('auth-resend-verify', email, 3, '1 h');
  if (limit.success) {
    const [user] = await db
      .select({ id: users.id, name: users.name, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (user && user.emailVerifiedAt === null) {
      await db.transaction(async (tx) => {
        const token = await createAuthToken(tx, user.id, 'EMAIL_VERIFY', VERIFY_TTL_MINUTES);
        await enqueue(tx, 'EMAIL_SEND', {
          to: email,
          template: 'verify-email',
          data: {
            name: user.name,
            verifyUrl: `${env.APP_URL}/api/v1/auth/verify-email?token=${token}`,
            token,
            expiresHours: 24,
          },
        });
      });
    }
  }
  return { message: 'If the address needs verification, a new link is on its way.' };
}

// ---------- Login with lockout ----------

async function assertNotLocked(lockKey: string): Promise<void> {
  let attempts = 0;
  try {
    attempts = Number((await redis.get<string>(lockKey)) ?? 0);
  } catch (error) {
    // Fail open: a Redis outage must not lock every user out. The per-IP rate limit still applies.
    logger.warn({ err: error }, 'lockout check unavailable, failing open');
  }
  if (attempts >= LOCK_THRESHOLD) {
    const ttl = await redis.ttl(lockKey).catch(() => LOCK_SECONDS);
    throw Errors.tooManyRequests(
      'Too many failed sign-in attempts for this account. Try again later or reset your password.',
      ttl > 0 ? ttl : LOCK_SECONDS,
      'LOCKED',
    );
  }
}

async function recordFailure(lockKey: string): Promise<void> {
  try {
    const count = await redis.incr(lockKey);
    if (count === 1) {
      await redis.expire(lockKey, LOCK_SECONDS);
    }
  } catch (error) {
    logger.warn({ err: error }, 'could not record failed login');
  }
}

export async function login(input: LoginInput, ctx: RequestContext) {
  // The counter key is a hash of the email, so no personal data is stored as a Redis key.
  const lockKey = rkey('auth', 'fail', sha256(input.email));
  await assertNotLocked(lockKey);

  const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);

  let passwordOk = false;
  if (user?.passwordHash) {
    passwordOk = await verifyPassword(user.passwordHash, input.password);
  } else {
    await burnPasswordTime(input.password);
  }

  if (!user || !passwordOk) {
    await recordFailure(lockKey);
    throw Errors.unauthenticated('Email or password is incorrect', 'INVALID_CREDENTIALS');
  }
  if (user.status !== 'ACTIVE') {
    throw Errors.forbidden('This account has been suspended', 'ACCOUNT_SUSPENDED');
  }

  await redis.del(lockKey);
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const session = await startSession(user.id, user.role, ctx);
  return { user: toPublicUser(user), session };
}

// ---------- Sessions ----------

export async function logoutByRefreshToken(rawToken: string): Promise<void> {
  const [row] = await db
    .select({ sessionId: refreshTokens.sessionId })
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256(rawToken)))
    .limit(1);
  if (row) {
    await endSession(row.sessionId, 'logout');
  }
}

export async function logoutAll(userId: string): Promise<number> {
  return endAllSessions(userId);
}

export async function revokeOwnSession(userId: string, sessionId: string) {
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .limit(1);
  if (!row) throw Errors.notFound('Session not found');
  await endSession(sessionId, 'user-revoked');
  return { revoked: true };
}

export async function listSessions(userId: string, currentSessionId: string) {
  return listActiveSessions(userId, currentSessionId);
}

// ---------- Password reset and change ----------

async function notifyPasswordChanged(userId: string): Promise<void> {
  const [user] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (user?.email) {
    await enqueue(db, 'EMAIL_SEND', {
      to: user.email,
      template: 'password-changed',
      data: { name: user.name, appUrl: env.APP_URL },
    });
  }
}

export async function requestPasswordReset(email: string) {
  const message = 'If an account exists for this email, a reset link has been sent.';
  const limit = await consumeRateLimit('auth-password-reset', email, 3, '1 h');
  if (!limit.success) return { message };

  const [user] = await db
    .select({ id: users.id, name: users.name, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (user && user.status === 'ACTIVE') {
    await db.transaction(async (tx: Transaction) => {
      // Older unused reset links stop working as soon as a new one is requested.
      await tx
        .update(authTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(authTokens.userId, user.id), eq(authTokens.type, 'PASSWORD_RESET'), isNull(authTokens.usedAt)));
      const token = await createAuthToken(tx, user.id, 'PASSWORD_RESET', RESET_TTL_MINUTES);
      await enqueue(tx, 'EMAIL_SEND', {
        to: email,
        template: 'reset-password',
        data: {
          name: user.name,
          resetUrl: `${env.APP_URL}/reset-password?token=${token}`,
          token,
          expiresMinutes: RESET_TTL_MINUTES,
        },
      });
    });
  }
  return { message };
}

export async function resetPassword(token: string, newPassword: string) {
  const row = await findUsableToken(token, 'PASSWORD_RESET');
  const passwordHash = await hashPassword(newPassword);

  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.id, row.id), isNull(authTokens.usedAt)))
      .returning({ id: authTokens.id });
    if (claimed.length === 0) throw invalidTokenError();
    await tx.update(users).set({ passwordHash }).where(eq(users.id, row.userId));
  });

  // A password reset signs the account out everywhere, because the reason for the reset may be a compromised session.
  await endAllSessions(row.userId);
  await notifyPasswordChanged(row.userId);
  return { reset: true };
}

export async function changePassword(userId: string, currentSessionId: string, current: string, next: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw Errors.notFound('Account not found');
  const matches = user.passwordHash ? await verifyPassword(user.passwordHash, current) : false;
  if (!matches) {
    throw Errors.unprocessable('INVALID_PASSWORD', 'The current password is incorrect');
  }

  await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, userId));
  // Other devices must sign in again. The current device stays signed in.
  await endAllSessions(userId, currentSessionId);
  await notifyPasswordChanged(userId);
  return { changed: true };
}

// ---------- Phone OTP login ----------

export async function loginWithOtp(phone: string, code: string, ctx: RequestContext) {
  const account = await verifyOtp(phone, code);
  if (account.status !== 'ACTIVE') {
    throw Errors.forbidden('This account has been suspended', 'ACCOUNT_SUSPENDED');
  }
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, account.id));
  const session = await startSession(account.id, account.role, ctx);
  return { user: toPublicUser(account), session };
}

// ---------- Profile ----------

export async function getAccount(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw Errors.notFound('Account not found');
  return toPublicUser(user);
}
