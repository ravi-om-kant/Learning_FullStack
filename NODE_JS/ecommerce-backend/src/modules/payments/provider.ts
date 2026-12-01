import { env } from '../../config/env.js';
import { mockProvider } from './mock.provider.js';
import { stripeProvider } from './stripe.provider.js';

/**
 * The payment provider contract. Services talk to this interface only, so the mock provider (offline)
 * and the Stripe provider (test mode) are interchangeable through PAYMENT_PROVIDER.
 */

export interface CreateIntentArgs {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  amountCents: number;
  currency: string;
  customerEmail: string | null;
}

export interface NormalizedEvent {
  /** Provider-assigned event id. It is unique per provider, which is what makes webhooks deduplicable. */
  id: string;
  type: 'payment.succeeded' | 'payment.failed' | 'payment.refunded' | 'ignored';
  /** Provider reference of the payment (for example a payment intent id). */
  providerRef: string | null;
  failureReason: string | null;
  raw: Record<string, unknown>;
}

export interface PaymentProvider {
  readonly name: 'mock' | 'stripe';
  createIntent(args: CreateIntentArgs): Promise<{ providerRef: string; clientSecret: string | null }>;
  refund(args: { providerRef: string; amountCents: number; idempotencyKey: string }): Promise<{ refundRef: string }>;
  /** Verifies the signature (throws 400 if invalid) and turns the body into a NormalizedEvent. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): NormalizedEvent;
}

export function activeProvider(): PaymentProvider {
  return env.PAYMENT_PROVIDER === 'stripe' ? stripeProvider : mockProvider;
}
