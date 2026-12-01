import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db, type Transaction } from '../../db/client.js';
import { addresses, orderItems, orderStatusHistory, orders, payments, products, users } from '../../db/schema/index.js';
import { sha256 } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { invoiceNumber, orderNumber as newOrderNumber } from '../../lib/ids.js';
import { logger } from '../../lib/logger.js';
import { calculateDiscount, calculatePricing } from '../../lib/money.js';
import { pageMeta } from '../../lib/validation.js';
import { redisRequired } from '../../redis/client.js';
import { beginIdempotent, completeIdempotent, releaseIdempotent } from '../../redis/idempotency.js';
import type { Permission } from '../../rbac/permissions.js';
import { clearCart, readCartLines } from '../cart/cart.service.js';
import { findUsableCoupon, recordRedemption, releaseRedemption, type Coupon } from '../coupons/coupons.service.js';
import { privateStorage } from '../files/storage.js';
import { enqueue } from '../outbox/outbox.js';
import { attachProviderIntent, createRetryPayment, currentPaymentFor } from '../payments/payments.service.js';
import { activeProvider } from '../payments/provider.js';
import { canTransition, changeOrderStatus, type OrderStatus } from './order-state.js';

/**
 * Orders: checkout, the customer's order history, cancellation, admin fulfilment and refunds, plus the expiry sweep.
 *
 * Checkout is the most sensitive path. It combines:
 *  - an idempotency lock in Redis (the same key never runs twice),
 *  - a database unique key on (user, idempotency key) as the backstop,
 *  - row locks taken in sorted order, and stock decremented with a guarded UPDATE,
 *  - one transaction for stock, coupon, order, items, history and payment row,
 *  - the payment provider called only after the commit.
 */

export interface Actor {
  userId: string;
  permissions: ReadonlySet<Permission>;
}

export interface CheckoutInput {
  addressId: string;
  couponCode?: string | undefined;
}

type OrderRow = typeof orders.$inferSelect;

const byteOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- Views ----------

interface PaymentIntentSummary {
  id: string;
  provider: string;
  status: string;
  providerRef: string | null;
  clientSecret: string | null;
}

async function buildOrderView(orderId: string, intent?: PaymentIntentSummary) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw Errors.notFound('Order not found');

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.productName));
  const history = await db
    .select()
    .from(orderStatusHistory)
    .where(eq(orderStatusHistory.orderId, orderId))
    .orderBy(asc(orderStatusHistory.createdAt));

  let payment: unknown = intent ?? null;
  if (!payment) {
    const current = await currentPaymentFor(orderId);
    payment = current
      ? {
          id: current.id,
          provider: current.provider,
          status: current.status,
          providerRef: current.providerRef,
          amountCents: current.amountCents,
          failureReason: current.failureReason,
        }
      : null;
  }

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    currency: order.currency,
    totals: {
      subtotalCents: order.subtotalCents,
      discountCents: order.discountCents,
      taxCents: order.taxCents,
      shippingCents: order.shippingCents,
      totalCents: order.totalCents,
    },
    couponCode: order.couponCode,
    shippingAddress: order.shippingAddress,
    items: items.map((item) => ({
      productId: item.productId,
      name: item.productName,
      sku: item.sku,
      unitPriceCents: item.unitPriceCents,
      quantity: item.quantity,
      lineTotalCents: item.lineTotalCents,
    })),
    timeline: history.map((entry) => ({ from: entry.fromStatus, to: entry.toStatus, at: entry.createdAt, note: entry.note })),
    trackingNumber: order.trackingNumber,
    cancelReason: order.cancelReason,
    placedAt: order.createdAt,
    expiresAt: order.expiresAt,
    paidAt: order.paidAt,
    shippedAt: order.shippedAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
    invoiceAvailable: order.invoiceKey !== null,
    payment,
  };
}

// ---------- Checkout ----------

export async function checkout(userId: string, input: CheckoutInput, idempotencyKey: string) {
  const requestHash = sha256(
    JSON.stringify({ addressId: input.addressId, couponCode: input.couponCode?.trim().toUpperCase() ?? null }),
  );

  const decision = await redisRequired(
    () => beginIdempotent(userId, idempotencyKey, requestHash),
    'Checkout is temporarily unavailable. Please retry in a moment.',
  );
  if (decision.kind === 'replay') {
    return { status: decision.status, body: decision.body, replayed: true };
  }
  if (decision.kind === 'in_progress') {
    throw Errors.conflict('A checkout with this Idempotency-Key is still in progress', 'CHECKOUT_IN_PROGRESS');
  }
  if (decision.kind === 'key_reused') {
    throw Errors.unprocessable('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with a different request body');
  }

  try {
    // Database backstop: if Redis lost the record, the unique (user, key) row still prevents a second order.
    const [existing] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.userId, userId), eq(orders.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (existing) {
      const body = await buildOrderView(existing.id);
      await completeIdempotent(userId, idempotencyKey, requestHash, 201, body);
      return { status: 201, body, replayed: true };
    }

    const body = await placeOrder(userId, input, idempotencyKey);
    await completeIdempotent(userId, idempotencyKey, requestHash, 201, body);
    return { status: 201, body, replayed: false };
  } catch (error) {
    // Release the key so the client can fix the cart and retry with the same key.
    await releaseIdempotent(userId, idempotencyKey).catch((releaseError) =>
      logger.warn({ err: releaseError }, 'could not release the idempotency key'),
    );
    throw error;
  }
}

async function placeOrder(userId: string, input: CheckoutInput, idempotencyKey: string) {
  const [address] = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.id, input.addressId), eq(addresses.userId, userId)))
    .limit(1);
  if (!address) {
    throw Errors.unprocessable('ADDRESS_INVALID', 'Choose one of your saved addresses');
  }

  const [customer] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const lines = [...(await readCartLines(userId)).entries()].filter(([, quantity]) => quantity > 0);
  if (lines.length === 0) {
    throw Errors.unprocessable('CART_EMPTY', 'Your cart is empty');
  }

  const expiresAt = new Date(Date.now() + env.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000);
  const shippingAddress = {
    fullName: address.fullName,
    phone: address.phone,
    line1: address.line1,
    line2: address.line2,
    city: address.city,
    state: address.state,
    postalCode: address.postalCode,
    country: address.country,
  };

  const placed = await db.transaction(async (tx) => {
    const productIds = lines.map(([productId]) => productId).sort(byteOrder);
    const rows = await tx
      .select()
      .from(products)
      .where(inArray(products.id, productIds))
      .orderBy(asc(products.id))
      .for('update');
    const byId = new Map(rows.map((row) => [row.id, row]));

    const problems: Array<{ productId: string; reason: string; available?: number; requested?: number }> = [];
    const priced: Array<{ productId: string; name: string; sku: string; unitPriceCents: number; quantity: number }> = [];
    let subtotalCents = 0;

    for (const [productId, quantity] of lines) {
      const product = byId.get(productId);
      if (!product || product.deletedAt !== null || product.status !== 'PUBLISHED') {
        problems.push({ productId, reason: 'UNAVAILABLE' });
        continue;
      }
      if (product.stock < quantity) {
        problems.push({ productId, reason: 'INSUFFICIENT_STOCK', available: product.stock, requested: quantity });
        continue;
      }
      subtotalCents += product.priceCents * quantity;
      priced.push({ productId, name: product.name, sku: product.sku, unitPriceCents: product.priceCents, quantity });
    }
    if (problems.length > 0) {
      throw Errors.conflict(
        'Some items in your cart are no longer available in that quantity. Update the cart and try again.',
        'INSUFFICIENT_STOCK',
        problems,
      );
    }

    let coupon: Coupon | null = null;
    let discountCents = 0;
    if (input.couponCode) {
      coupon = await findUsableCoupon(tx, input.couponCode, subtotalCents);
      discountCents = calculateDiscount(subtotalCents, coupon);
    }
    const pricing = calculatePricing(subtotalCents, discountCents);

    // Stock is reserved by decrementing it now. The WHERE clause is a second guard in case the lock logic ever changes.
    for (const line of priced) {
      const updated = await tx
        .update(products)
        .set({ stock: sql`${products.stock} - ${line.quantity}`, updatedAt: new Date() })
        .where(and(eq(products.id, line.productId), gte(products.stock, line.quantity)))
        .returning({ id: products.id });
      if (updated.length === 0) {
        throw Errors.conflict('Stock changed while you were checking out. Please try again.', 'INSUFFICIENT_STOCK');
      }
    }

    const [order] = await tx
      .insert(orders)
      .values({
        orderNumber: newOrderNumber(),
        userId,
        status: 'PENDING_PAYMENT',
        currency: env.CURRENCY,
        subtotalCents: pricing.subtotalCents,
        discountCents: pricing.discountCents,
        taxCents: pricing.taxCents,
        shippingCents: pricing.shippingCents,
        totalCents: pricing.totalCents,
        couponId: coupon?.id ?? null,
        couponCode: coupon?.code ?? null,
        shippingAddress,
        idempotencyKey,
        expiresAt,
      })
      .returning();
    if (!order) throw new Error('order insert returned no row');

    await tx.insert(orderItems).values(
      priced.map((line) => ({
        orderId: order.id,
        productId: line.productId,
        productName: line.name,
        sku: line.sku,
        unitPriceCents: line.unitPriceCents,
        quantity: line.quantity,
        lineTotalCents: line.unitPriceCents * line.quantity,
      })),
    );
    await tx.insert(orderStatusHistory).values({
      orderId: order.id,
      fromStatus: null,
      toStatus: 'PENDING_PAYMENT',
      actorId: userId,
      note: 'order placed',
    });
    if (coupon) {
      await recordRedemption(tx, coupon, userId, order.id);
    }

    const [payment] = await tx
      .insert(payments)
      .values({ orderId: order.id, provider: activeProvider().name, amountCents: order.totalCents, currency: order.currency })
      .returning();
    if (!payment) throw new Error('payment insert returned no row');

    return { order, payment };
  });

  try {
    await clearCart(userId);
  } catch (error) {
    // The order exists already. A stale cart is a minor annoyance, so log it and carry on.
    logger.warn({ err: error }, 'order placed, but the cart could not be cleared');
  }

  const intent = await attachProviderIntent(placed.payment, placed.order, customer?.email ?? null);
  return buildOrderView(placed.order.id, intent);
}

// ---------- Shared helpers for cancellation and refunds ----------

async function restockItems(tx: Transaction, orderId: string): Promise<void> {
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const sorted = items
    .filter((item): item is typeof item & { productId: string } => item.productId !== null)
    .sort((a, b) => byteOrder(a.productId, b.productId));
  for (const item of sorted) {
    await tx
      .update(products)
      .set({ stock: sql`${products.stock} + ${item.quantity}`, updatedAt: new Date() })
      .where(eq(products.id, item.productId));
  }
}

async function enqueueStatusEmail(tx: Transaction, userId: string, orderNumber: string, status: OrderStatus, trackingNumber: string | null) {
  const [user] = await tx.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user?.email) return;
  await enqueue(tx, 'EMAIL_SEND', {
    to: user.email,
    template: 'order-status',
    data: { name: user.name, orderNumber, status, trackingNumber },
  });
}

/** Cancels an unpaid or paid-but-not-shipped order inside a transaction. Restocks and releases the coupon. */
async function cancelInTransaction(tx: Transaction, orderId: string, options: { actorId: string | null; reason: string }) {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for('update');
  if (!order) throw Errors.notFound('Order not found');
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') return order;

  await changeOrderStatus(tx, order.id, order.status, 'CANCELLED', {
    actorId: options.actorId,
    note: options.reason,
    extra: { cancelReason: options.reason },
  });
  await restockItems(tx, order.id);
  await releaseRedemption(tx, order.id);
  await tx
    .update(payments)
    .set({ status: 'CANCELED', updatedAt: new Date() })
    .where(and(eq(payments.orderId, order.id), inArray(payments.status, ['PENDING', 'REQUIRES_ACTION'])));
  await enqueueStatusEmail(tx, order.userId, order.orderNumber, 'CANCELLED', null);
  return order;
}

/**
 * Refunds the successful payment of an order through the provider. Called BEFORE the database transaction:
 * if the refund fails, nothing in the database has changed. If the transaction fails later, retrying is safe,
 * because the refund uses an idempotency key (refund_<paymentId>).
 */
async function refundSucceededPayment(orderId: string): Promise<boolean> {
  const [payment] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.status, 'SUCCEEDED')))
    .limit(1);
  if (!payment) return false;

  const provider = activeProvider();
  if (payment.provider !== provider.name) {
    throw Errors.unprocessable(
      'PROVIDER_MISMATCH',
      `This payment was made through ${payment.provider}. Refund it there, because the active provider is ${provider.name}.`,
    );
  }
  if (!payment.providerRef) {
    throw new Error(`payment ${payment.id} has no provider reference`);
  }
  await provider.refund({
    providerRef: payment.providerRef,
    amountCents: payment.amountCents,
    idempotencyKey: `refund_${payment.id}`,
  });
  return true;
}

async function markPaymentsRefunded(tx: Transaction, orderId: string): Promise<void> {
  await tx
    .update(payments)
    .set({ status: 'REFUNDED', updatedAt: new Date() })
    .where(and(eq(payments.orderId, orderId), eq(payments.status, 'SUCCEEDED')));
}

// ---------- Customer operations ----------

async function ownOrder(actor: Actor, orderId: string): Promise<OrderRow> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order || (order.userId !== actor.userId && !actor.permissions.has('order:read:any'))) {
    throw Errors.notFound('Order not found');
  }
  return order;
}

export async function getOrder(actor: Actor, orderId: string) {
  const order = await ownOrder(actor, orderId);
  return buildOrderView(order.id);
}

export async function listMyOrders(userId: string, page: number, limit: number) {
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(orders).where(eq(orders.userId, userId));
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      totalCents: orders.totalCents,
      currency: orders.currency,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return { data: rows, meta: pageMeta(page, limit, total) };
}

export async function cancelOrder(actor: Actor, orderId: string, reason = 'CUSTOMER_REQUEST') {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order || order.userId !== actor.userId) {
    throw Errors.notFound('Order not found');
  }

  if (order.status === 'PENDING_PAYMENT') {
    await db.transaction((tx) => cancelInTransaction(tx, order.id, { actorId: actor.userId, reason }));
  } else if (order.status === 'PAID' || order.status === 'PROCESSING') {
    await refundSucceededPayment(order.id);
    await db.transaction(async (tx) => {
      await cancelInTransaction(tx, order.id, { actorId: actor.userId, reason });
      await markPaymentsRefunded(tx, order.id);
    });
  } else {
    throw Errors.conflict('This order can no longer be cancelled. Contact support about a return.', 'ORDER_NOT_CANCELLABLE');
  }
  return buildOrderView(order.id);
}

export async function retryPayment(actor: Actor, orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order || order.userId !== actor.userId) {
    throw Errors.notFound('Order not found');
  }
  if (order.status !== 'PENDING_PAYMENT') {
    throw Errors.conflict('This order is not waiting for payment', 'ORDER_NOT_PENDING');
  }
  if (order.expiresAt <= new Date()) {
    throw Errors.conflict('This order has expired. Please place a new order.', 'ORDER_EXPIRED');
  }
  const [customer] = await db.select({ email: users.email }).from(users).where(eq(users.id, order.userId)).limit(1);
  return createRetryPayment(order, customer?.email ?? null);
}

export async function getPaymentStatus(actor: Actor, orderId: string) {
  const order = await ownOrder(actor, orderId);
  const payment = await currentPaymentFor(order.id);
  if (!payment) return null;
  return {
    id: payment.id,
    provider: payment.provider,
    status: payment.status,
    providerRef: payment.providerRef,
    amountCents: payment.amountCents,
    currency: payment.currency,
    failureReason: payment.failureReason,
    updatedAt: payment.updatedAt,
  };
}

export async function getInvoiceFile(actor: Actor, orderId: string) {
  const order = await ownOrder(actor, orderId);
  if (order.userId === actor.userId && !actor.permissions.has('invoice:read:own')) {
    throw Errors.forbidden();
  }
  if (!order.invoiceKey) {
    throw Errors.conflict('The invoice is not ready yet. It is created after payment.', 'INVOICE_NOT_READY');
  }
  const content = await privateStorage.get(order.invoiceKey);
  return { content, filename: `${invoiceNumber(order.orderNumber)}.pdf` };
}

// ---------- Admin operations ----------

export interface AdminOrderFilters {
  status?: OrderStatus | undefined;
  userId?: string | undefined;
  page: number;
  limit: number;
}

export async function adminListOrders(filters: AdminOrderFilters) {
  const conditions: SQL[] = [];
  if (filters.status) conditions.push(eq(orders.status, filters.status));
  if (filters.userId) conditions.push(eq(orders.userId, filters.userId));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(orders).where(where);
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      userId: orders.userId,
      status: orders.status,
      totalCents: orders.totalCents,
      currency: orders.currency,
      createdAt: orders.createdAt,
      paidAt: orders.paidAt,
    })
    .from(orders)
    .where(where)
    .orderBy(desc(orders.createdAt))
    .limit(filters.limit)
    .offset((filters.page - 1) * filters.limit);
  return { data: rows, meta: pageMeta(filters.page, filters.limit, total) };
}

export async function adminSetStatus(
  actor: Actor,
  orderId: string,
  input: { status: OrderStatus; note?: string | null; trackingNumber?: string | null },
) {
  const to = input.status;
  if (to === 'PENDING_PAYMENT' || to === 'PAID') {
    throw Errors.unprocessable('STATUS_NOT_SETTABLE', 'Payment states are set by the payment provider, not by hand');
  }

  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw Errors.notFound('Order not found');
  if (!canTransition(order.status, to)) {
    throw Errors.unprocessable('INVALID_ORDER_TRANSITION', `An order cannot move from ${order.status} to ${to}`);
  }
  if (to === 'SHIPPED' && !input.trackingNumber) {
    throw Errors.unprocessable('TRACKING_REQUIRED', 'A tracking number is required to mark an order as shipped');
  }

  const note = input.note ?? null;
  const wasPaid = order.status === 'PAID' || order.status === 'PROCESSING';

  if (to === 'CANCELLED') {
    if (wasPaid) await refundSucceededPayment(order.id);
    await db.transaction(async (tx) => {
      await cancelInTransaction(tx, order.id, { actorId: actor.userId, reason: note ?? 'ADMIN_CANCEL' });
      if (wasPaid) await markPaymentsRefunded(tx, order.id);
    });
  } else if (to === 'REFUNDED') {
    await refundSucceededPayment(order.id);
    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1).for('update');
      if (!locked) throw Errors.notFound('Order not found');
      await changeOrderStatus(tx, order.id, locked.status, 'REFUNDED', { actorId: actor.userId, note });
      // Goods that were never shipped go back into stock. Delivered goods are not restocked automatically.
      if (wasPaid) {
        await restockItems(tx, order.id);
        await releaseRedemption(tx, order.id);
      }
      await markPaymentsRefunded(tx, order.id);
      await enqueueStatusEmail(tx, locked.userId, locked.orderNumber, 'REFUNDED', null);
    });
  } else {
    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1).for('update');
      if (!locked) throw Errors.notFound('Order not found');
      await changeOrderStatus(tx, order.id, locked.status, to, {
        actorId: actor.userId,
        note,
        extra: input.trackingNumber ? { trackingNumber: input.trackingNumber } : {},
      });
      await enqueueStatusEmail(tx, locked.userId, locked.orderNumber, to, input.trackingNumber ?? null);
    });
  }
  return buildOrderView(order.id);
}

// ---------- Expiry sweep (run by the worker) ----------

/**
 * Cancels orders that were never paid within ORDER_PAYMENT_TIMEOUT_MINUTES, which returns their stock.
 * A PostgreSQL advisory lock makes sure only one worker runs the sweep at a time, even with several workers running.
 * FOR UPDATE SKIP LOCKED lets concurrent sweeps skip rows another transaction already holds.
 */
export async function expireUnpaidOrders(batchSize = 50): Promise<number> {
  return db.transaction(async (tx) => {
    const lock = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtext('shopwave:expire-unpaid-orders')) AS locked`,
    );
    if (!lock.rows[0]?.locked) return 0;

    const due = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.status, 'PENDING_PAYMENT'), lt(orders.expiresAt, new Date())))
      .orderBy(asc(orders.expiresAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    for (const row of due) {
      await cancelInTransaction(tx, row.id, { actorId: null, reason: 'PAYMENT_TIMEOUT' });
    }
    return due.length;
  });
}
