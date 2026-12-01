import { env } from '../../config/env.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import type { NormalizedEvent, PaymentProvider } from './provider.js';
import { verifyWebhookSignature } from './signature.js';

/**
 * Offline payment provider for development and tests. It needs no account and no network.
 * It behaves like Stripe: intents have references, and webhooks are signed and deduplicated.
 * Customers "pay" through POST /api/v1/payments/mock/:ref/simulate, which sends a correctly signed event
 * through the SAME verification code that handles real Stripe webhooks.
 */

interface MockEvent {
  id: string;
  type: string;
  data: { object: { id: string; failure_message?: string | null } };
}

export const mockProvider: PaymentProvider = {
  name: 'mock',

  async createIntent() {
    return {
      providerRef: `mock_pi_${randomToken(12)}`,
      clientSecret: `mock_secret_${randomToken(16)}`,
    };
  },

  async refund({ idempotencyKey }) {
    return { refundRef: `mock_re_${sha256(idempotencyKey).slice(0, 16)}` };
  },

  parseWebhook(rawBody, headers): NormalizedEvent {
    const signature = headers['x-webhook-signature'];
    verifyWebhookSignature(env.PAYMENT_WEBHOOK_SECRET, rawBody, typeof signature === 'string' ? signature : undefined);

    const event = JSON.parse(rawBody.toString('utf8')) as MockEvent;
    const object = event.data.object;
    const base = { id: event.id, providerRef: object.id, raw: event as unknown as Record<string, unknown> };

    switch (event.type) {
      case 'payment_intent.succeeded':
        return { ...base, type: 'payment.succeeded', failureReason: null };
      case 'payment_intent.payment_failed':
        return { ...base, type: 'payment.failed', failureReason: object.failure_message ?? 'Payment was declined' };
      case 'charge.refunded':
        return { ...base, type: 'payment.refunded', failureReason: null };
      default:
        return { ...base, type: 'ignored', failureReason: null };
    }
  },
};
