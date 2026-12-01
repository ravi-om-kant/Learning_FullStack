import type { Database } from '../../db/client.js';
import { outboxMessages } from '../../db/schema/index.js';

/**
 * Transactional outbox: writes a message to outbox_messages.
 *
 * Call this with the SAME transaction (`tx`) as the business change. If the transaction rolls back,
 * the message disappears too, so we never email about an order that was not saved.
 * The worker (src/modules/outbox/worker.ts) delivers the message afterwards.
 */
export type OutboxTopic = 'EMAIL_SEND' | 'SMS_SEND' | 'INVOICE_GENERATE';

/** Anything that can insert rows: the database handle or a transaction. */
export type Writer = Pick<Database, 'insert'>;

export async function enqueue(
  writer: Writer,
  topic: OutboxTopic,
  payload: Record<string, unknown>,
  delaySeconds = 0,
): Promise<void> {
  await writer.insert(outboxMessages).values({
    topic,
    payload,
    availableAt: new Date(Date.now() + delaySeconds * 1000),
  });
}
