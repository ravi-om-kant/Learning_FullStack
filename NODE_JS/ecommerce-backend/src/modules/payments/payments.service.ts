import { and, desc, eq } from 'drizzle-orm';
import { env, isProduction } from '../../config/env.js';
import { db, type Transaction } from '../../db/client.js';
import { auditLogs, orders, paymentEvents, payments, users } from '../../db/schema/index.js';
import { randomToken } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { enqueue } from '../outbox/outbox.js';
import { changeOrderStatus } from '../orders/order-state.js';
import type { Permission } from '../../rbac/permissions.js';
import { activeProvider, type NormalizedEvent } from './provider.js';
import { signWebhookPayload } from './signature.js';

/**
 * Payments: creating payment intents, retrying them, and applying provider webhooks.
 *
 * Webhook processing is idempotent. The event row (provider, event_id) is inserted in the SAME transaction as
 * the status changes it causes, so an event is either fully applied and recorded, or not applied at all.
 */

type PaymentRow = typeof payments.$inferSelect;

/** Creates the provider intent AFTER the database commit, so a failed call never leaves a dangling order state. */
export async function attachProviderIntent(payment: PaymentRow, order: { id: string; orderNumber: string; currency: string; totalCents: number }, customerEmail: string | null) {
  const provider = activeProvider();
  try {
    const intent = await provider.createIntent({
      paymentId: payment.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      amountCents: order.totalCents,
      currency: order.currency,
      customerEmail,
    });
    await db
      .update(payments)
      .set({ providerRef: intent.providerRef, status: 'REQUIRES_ACTION', updatedAt: new Date() })
      .where(and(eq(payments.id, payment.id), eq(payments.status, 'PENDING')));
    return {
      id: payment.id,
      provider: provider.name,
      status: 'REQUIRES_ACTION' as const,
      providerRef: intent.providerRef,
      clientSecret: intent.clientSecret,
    };
  } catch (error) {
    // The order stays PENDING_PAYMENT. The customer can call the retry endpoint later.
    logger.error({ err: error, orderId: order.id }, 'could not create a payment intent, the order stays pending');
    return { id: payment.id, provider: provider.name, status: 'PENDING' as const, providerRef: null, clientSecret: null };
  }
}

export async function createRetryPayment(order: { id: string; orderNumber: string; currency: string; totalCents: number }, customerEmail: string | null) {
  const [payment] = await db
    .insert(payments)
    .values({ orderId: order.id, provider: activeProvider().name, amountCents: order.totalCents, currency: order.currency })
    .returning();
  if (!payment) throw new Error('payment insert returned no row');
  return attachProviderIntent(payment, order, customerEmail);
}

/** The most recent payment attempt for an order (a retry creates a newer row). */
export async function currentPaymentFor(orderId: string) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, orderId))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  return payment ?? null;
}

// ---------- Webhooks ----------

async function findPayment(tx: Transaction, provider: string, providerRef: string | null) {
  if (!providerRef) return null;
  const [payment] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.provider, provider), eq(payments.providerRef, providerRef)))
    .limit(1);
  return payment ?? null;
}

export async function handleWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
  const provider = activeProvider();
  // Throws 400 when the signature is wrong or the timestamp is too old. Nothing is written in that case.
  const event = provider.parseWebhook(rawBody, headers);

  return db.transaction(async (tx) => {
    const [recorded] = await tx
      .insert(paymentEvents)
      .values({ provider: provider.name, eventId: event.id, type: event.type, payload: event.raw })
      .onConflictDoNothing({ target: [paymentEvents.provider, paymentEvents.eventId] })
      .returning({ id: paymentEvents.id });

    if (!recorded) {
      // Providers retry deliveries. A repeat is acknowledged and changes nothing.
      return { received: true, duplicate: true };
    }

    await applyEvent(tx, provider.name, event);
    await tx.update(paymentEvents).set({ processedAt: new Date() }).where(eq(paymentEvents.id, recorded.id));
    return { received: true, duplicate: false };
  });
}

async function applyEvent(tx: Transaction, providerName: string, event: NormalizedEvent) {
  const payment = await findPayment(tx, providerName, event.providerRef);
  if (!payment) {
    logger.warn({ eventId: event.id, type: event.type }, 'webhook refers to an unknown payment, recorded but not applied');
    return;
  }

  const [order] = await tx.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1).for('update');
  if (!order) return;

  switch (event.type) {
    case 'payment.succeeded': {
      if (payment.status === 'SUCCEEDED') return;
      await tx.update(payments).set({ status: 'SUCCEEDED', updatedAt: new Date() }).where(eq(payments.id, payment.id));

      if (order.status === 'PENDING_PAYMENT') {
        await changeOrderStatus(tx, order.id, 'PENDING_PAYMENT', 'PAID', { actorId: null, note: 'payment succeeded' });
        await enqueue(tx, 'INVOICE_GENERATE', { orderId: order.id });
      } else {
        // Money arrived for an order that already expired or was cancelled. The order is NOT reopened, because
        // its stock may have been sold. An audit entry lets an admin refund the payment.
        logger.warn({ orderId: order.id, status: order.status }, 'payment succeeded for a closed order, manual refund required');
        await tx.insert(auditLogs).values({
          actorId: null,
          action: 'payment.late_success',
          entityType: 'order',
          entityId: order.id,
          metadata: { providerRef: event.providerRef, orderStatus: order.status },
        });
      }
      return;
    }

    case 'payment.failed': {
      if (payment.status === 'SUCCEEDED') return;
      await tx
        .update(payments)
        .set({ status: 'FAILED', failureReason: event.failureReason, updatedAt: new Date() })
        .where(eq(payments.id, payment.id));
      if (order.status === 'PENDING_PAYMENT') {
        await enqueue(tx, 'EMAIL_SEND', {
          to: await emailForUser(tx, order.userId),
          template: 'payment-failed',
          data: {
            name: 'there',
            orderNumber: order.orderNumber,
            reason: event.failureReason,
            expiresAt: order.expiresAt.toISOString(),
          },
        });
      }
      return;
    }

    case 'payment.refunded': {
      await tx.update(payments).set({ status: 'REFUNDED', updatedAt: new Date() }).where(eq(payments.id, payment.id));
      return;
    }

    default:
      return;
  }
}

async function emailForUser(tx: Transaction, userId: string): Promise<string> {
  const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  return user?.email ?? '';
}

// ---------- Simulation (development only) ----------

/** A customer may simulate payment only for their own order (admins may simulate any). */
export async function assertCanSimulate(providerRef: string, actor: { userId: string; permissions: ReadonlySet<Permission> }) {
  const [row] = await db
    .select({ userId: orders.userId })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(eq(payments.providerRef, providerRef))
    .limit(1);
  if (!row || (row.userId !== actor.userId && !actor.permissions.has('order:refund'))) {
    throw Errors.notFound('Payment not found');
  }
}

/** Pretends the customer paid. Signs a real-looking event and runs it through the same webhook code path. */
export async function simulateMockPayment(providerRef: string, outcome: 'succeeded' | 'failed') {
  if (env.PAYMENT_PROVIDER !== 'mock' || isProduction) {
    throw Errors.notFound();
  }
  const body = JSON.stringify({
    id: `evt_${randomToken(12)}`,
    type: outcome === 'succeeded' ? 'payment_intent.succeeded' : 'payment_intent.payment_failed',
    data: {
      object: {
        id: providerRef,
        failure_message: outcome === 'failed' ? 'Card declined (simulated)' : null,
      },
    },
  });
  const signature = signWebhookPayload(env.PAYMENT_WEBHOOK_SECRET, body);
  return handleWebhook(Buffer.from(body, 'utf8'), { 'x-webhook-signature': signature });
}
