import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, tstz, updatedAt } from './columns.js';
import { paymentStatus } from './enums.js';
import { orders } from './commerce.js';

/** One payment attempt for an order. A failed attempt can be followed by a new one (retry). */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    status: paymentStatus('status').notNull().default('PENDING'),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    failureReason: text('failure_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // A provider's reference (for example a payment intent id) maps to exactly one payment row.
    uniqueIndex('payments_provider_ref_unique').on(table.provider, table.providerRef),
    index('payments_order_idx').on(table.orderId),
    check('payments_amount_nonnegative', sql`${table.amountCents} >= 0`),
  ],
);

/**
 * Every webhook event we have processed. The unique (provider, event_id) index is the deduplication
 * key: providers retry deliveries, and a repeat must not change anything twice.
 */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    receivedAt: tstz('received_at').notNull().defaultNow(),
    processedAt: tstz('processed_at'),
  },
  (table) => [uniqueIndex('payment_events_provider_event_unique').on(table.provider, table.eventId)],
);
