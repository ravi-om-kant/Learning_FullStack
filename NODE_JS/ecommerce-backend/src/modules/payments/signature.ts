import { hmacSha256, safeEqual } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';

/**
 * Webhook signatures in the same format as Stripe's Stripe-Signature header:
 *   header  = "t=<unix seconds>,v1=<hex HMAC-SHA256>"
 *   signed  = "<t>.<raw body bytes>"
 *
 * Two protections:
 *  - Integrity and authenticity: only someone with the shared secret can produce a valid v1.
 *  - Replay protection: a captured request stops working after the tolerance window (5 minutes).
 * The signature is computed over the RAW body. Parsing JSON and re-serializing it would change the bytes and break the check.
 */

export const WEBHOOK_TOLERANCE_SECONDS = 300;

export function signWebhookPayload(secret: string, rawBody: string, timestampSeconds = Math.floor(Date.now() / 1000)): string {
  return `t=${timestampSeconds},v1=${hmacSha256(secret, `${timestampSeconds}.${rawBody}`)}`;
}

export function verifyWebhookSignature(secret: string, rawBody: Buffer, header: string | undefined, nowMs = Date.now()): void {
  const invalid = () => new AppError(400, 'WEBHOOK_SIGNATURE_INVALID', 'Webhook signature verification failed');
  if (!header) throw invalid();

  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2);
    if (key === 't' && value) timestamp = Number(value);
    if (key === 'v1' && value) signatures.push(value);
  }
  if (timestamp === undefined || !Number.isFinite(timestamp) || signatures.length === 0) throw invalid();

  if (Math.abs(nowMs / 1000 - timestamp) > WEBHOOK_TOLERANCE_SECONDS) {
    throw new AppError(400, 'WEBHOOK_TIMESTAMP_EXPIRED', 'Webhook timestamp is outside the allowed window');
  }

  const expected = hmacSha256(secret, `${timestamp}.${rawBody.toString('utf8')}`);
  if (!signatures.some((signature) => safeEqual(signature, expected))) {
    throw invalid();
  }
}
