import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { orders, orderStatusHistory } from '../../db/schema/index.js';
import { Errors } from '../../lib/errors.js';

/**
 * The order state machine.
 *
 * Every status change goes through changeOrderStatus(). It checks the transition table, updates the row
 * only if the status is still the expected one (optimistic concurrency), and writes a history row.
 * Side effects (restock, refund, email) live in the callers, next to the transaction that makes them safe.
 */

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED';

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: ['PAID', 'CANCELLED'],
  PAID: ['PROCESSING', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['SHIPPED', 'CANCELLED', 'REFUNDED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

const TIMESTAMP_COLUMN: Partial<Record<OrderStatus, 'paidAt' | 'shippedAt' | 'deliveredAt' | 'cancelledAt'>> = {
  PAID: 'paidAt',
  SHIPPED: 'shippedAt',
  DELIVERED: 'deliveredAt',
  CANCELLED: 'cancelledAt',
};

export async function changeOrderStatus(
  tx: Transaction,
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
  options: { actorId: string | null; note?: string | null; extra?: Partial<typeof orders.$inferInsert> },
): Promise<void> {
  if (!canTransition(from, to)) {
    throw Errors.unprocessable('INVALID_ORDER_TRANSITION', `An order cannot move from ${from} to ${to}`);
  }

  const now = new Date();
  const patch: Partial<typeof orders.$inferInsert> = { ...options.extra, status: to, updatedAt: now };
  const timestampColumn = TIMESTAMP_COLUMN[to];
  if (timestampColumn) {
    patch[timestampColumn] = now;
  }

  const updated = await tx
    .update(orders)
    .set(patch)
    .where(and(eq(orders.id, orderId), eq(orders.status, from)))
    .returning({ id: orders.id });
  if (updated.length === 0) {
    throw Errors.conflict('The order changed while you were working on it. Reload it and try again.', 'ORDER_STATE_CONFLICT');
  }

  await tx.insert(orderStatusHistory).values({
    orderId,
    fromStatus: from,
    toStatus: to,
    actorId: options.actorId,
    note: options.note ?? null,
  });
}
