import { eq } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { hmacSha256, randomDigits, safeEqual } from '../../lib/crypto.js';
import { Errors, isUniqueViolation } from '../../lib/errors.js';
import { rkey, redis } from '../../redis/client.js';
import { consumeRateLimit } from '../../redis/rateLimit.js';
import { enqueue } from '../outbox/outbox.js';
import { invalidatePrincipal } from './principal.js';

/**
 * Phone one-time passwords (SMS login).
 *
 * Only an HMAC of the code is stored in Redis, never the code itself. The code expires after 5 minutes.
 * Wrong guesses are counted with an atomic INCR, so parallel guesses cannot bypass the limit of 5 attempts.
 */

const OTP_TTL_SECONDS = 300;
const OTP_MAX_ATTEMPTS = 5;

const codeKey = (phone: string) => rkey('otp', 'login', phone);
const attemptsKey = (phone: string) => rkey('otp', 'attempts', phone);

function digest(phone: string, code: string): string {
  return hmacSha256(env.JWT_ACCESS_SECRET, `otp|${phone}|${code}`);
}

export async function requestOtp(phone: string): Promise<{ expiresInSeconds: number }> {
  const limit = await consumeRateLimit('otp-send-phone', phone, 3, '10 m');
  if (!limit.success) {
    throw Errors.tooManyRequests('Too many codes were requested for this number. Try again later.', limit.retryAfterSeconds);
  }

  const code = randomDigits(6);
  await redis.set(codeKey(phone), digest(phone, code), { ex: OTP_TTL_SECONDS });
  await redis.del(attemptsKey(phone));

  await enqueue(db, 'SMS_SEND', {
    to: phone,
    template: 'otp',
    body: `${env.APP_NAME}: your sign-in code is ${code}. It expires in 5 minutes. Never share it with anyone.`,
  });
  return { expiresInSeconds: OTP_TTL_SECONDS };
}

/** Checks a code. Returns the account it belongs to, creating a passwordless account on first use. */
export async function verifyOtp(phone: string, code: string) {
  const stored = await redis.get<string>(codeKey(phone));
  if (typeof stored !== 'string') {
    throw Errors.unprocessable('OTP_EXPIRED', 'This code has expired or was never requested. Request a new one.');
  }

  const attempts = await redis.incr(attemptsKey(phone));
  if (attempts === 1) {
    await redis.expire(attemptsKey(phone), OTP_TTL_SECONDS);
  }
  if (attempts > OTP_MAX_ATTEMPTS) {
    await redis.del(codeKey(phone));
    throw Errors.tooManyRequests('Too many wrong codes. Request a new code.', OTP_TTL_SECONDS, 'OTP_ATTEMPTS_EXCEEDED');
  }

  if (!safeEqual(stored, digest(phone, code))) {
    throw Errors.unprocessable('OTP_INVALID', 'The code is incorrect');
  }

  await redis.del(codeKey(phone), attemptsKey(phone));
  return findOrCreatePhoneUser(phone);
}

async function findOrCreatePhoneUser(phone: string) {
  const [existing] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  if (existing) {
    if (existing.phoneVerifiedAt === null) {
      const [updated] = await db
        .update(users)
        .set({ phoneVerifiedAt: new Date() })
        .where(eq(users.id, existing.id))
        .returning();
      await invalidatePrincipal(existing.id);
      return updated ?? existing;
    }
    return existing;
  }

  try {
    const [created] = await db
      .insert(users)
      .values({ name: `Shopper ${phone.slice(-4)}`, phone, phoneVerifiedAt: new Date() })
      .returning();
    if (!created) throw new Error('user insert returned no row');
    return created;
  } catch (error) {
    // Two codes verified at the same moment for a brand-new number: the second one finds the first account.
    if (isUniqueViolation(error)) {
      const [raced] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
      if (raced) return raced;
    }
    throw error;
  }
}
