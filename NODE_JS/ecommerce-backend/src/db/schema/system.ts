import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, tstz, updatedAt } from './columns.js';
import { outboxStatus } from './enums.js';
import { users } from './identity.js';

/**
 * Transactional outbox. Business code inserts a row here in the SAME transaction as the change it describes,
 * so a message exists if and only if the change was committed. The worker delivers rows afterwards.
 */
export const outboxMessages = pgTable(
  'outbox_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    status: outboxStatus('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(8),
    availableAt: tstz('available_at').notNull().defaultNow(),
    lastError: text('last_error'),
    sentAt: tstz('sent_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('outbox_claim_idx').on(table.status, table.availableAt)],
);

/** Who did what to which entity, and when. Written for admin actions and security-relevant events. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadata: jsonb('metadata').notNull().default(sql`'{}'::jsonb`),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (table) => [
    index('audit_actor_idx').on(table.actorId, table.createdAt),
    index('audit_entity_idx').on(table.entityType, table.entityId),
  ],
);
