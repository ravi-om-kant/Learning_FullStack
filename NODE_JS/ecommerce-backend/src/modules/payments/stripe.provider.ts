import Stripe from 'stripe';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import type { NormalizedEvent, PaymentProvider } from './provider.js';

/**
 * Stripe adapter (test mode). It needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET from your free Stripe test account.
 * Stripe's idempotency keys are sent on every write, so a retried request cannot charge or refund twice.
 * Webhooks use the official SDK's constructEvent, which checks the signature against the raw body.
 */

let client: Stripe | undefined;
function stripe(): Stripe {
  client ??= new Stripe(env.STRIPE_SECRET_KEY);
  return client;
}

export const stripeProvider: PaymentProvider = {
  name: 'stripe',

  async createIntent(args) {
    const intent = await stripe().paymentIntents.create(
      {
        amount: args.amountCents,
        currency: args.currency.toLowerCase(),
        metadata: { paymentId: args.paymentId, orderId: args.orderId, orderNumber: args.orderNumber },
        receipt_email: args.customerEmail ?? undefined,
        automatic_payment_methods: { enabled: true },
      },
      { idempotencyKey: `intent_${args.paymentId}` },
    );
    return { providerRef: intent.id, clientSecret: intent.client_secret };
  },

  async refund({ providerRef, amountCents, idempotencyKey }) {
    const refund = await stripe().refunds.create(
      { payment_intent: providerRef, amount: amountCents },
      { idempotencyKey },
    );
    return { refundRef: refund.id };
  },

  parseWebhook(rawBody, headers): NormalizedEvent {
    const signature = headers['stripe-signature'];
    let event: Stripe.Event;
    try {
      event = stripe().webhooks.constructEvent(rawBody, typeof signature === 'string' ? signature : '', env.STRIPE_WEBHOOK_SECRET);
    } catch {
      throw new AppError(400, 'WEBHOOK_SIGNATURE_INVALID', 'Webhook signature verification failed');
    }

    const base = { id: event.id, raw: event as unknown as Record<string, unknown> };
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const intent = event.data.object as Stripe.PaymentIntent;
        return { ...base, type: 'payment.succeeded', providerRef: intent.id, failureReason: null };
      }
      case 'payment_intent.payment_failed': {
        const intent = event.data.object as Stripe.PaymentIntent;
        return {
          ...base,
          type: 'payment.failed',
          providerRef: intent.id,
          failureReason: intent.last_payment_error?.message ?? 'Payment failed',
        };
      }
      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        const intentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : (charge.payment_intent?.id ?? null);
        return { ...base, type: 'payment.refunded', providerRef: intentId, failureReason: null };
      }
      default:
        return { ...base, type: 'ignored', providerRef: null, failureReason: null };
    }
  },
};
