import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { outboxMessages } from '../../db/schema/index.js';
import { logger } from '../../lib/logger.js';
import { expireUnpaidOrders } from '../orders/orders.service.js';
import { handlers } from './handlers.js';

/**
 * The outbox worker.
 *
 * Delivery is AT LEAST ONCE. A message is claimed with a lease (its available_at moves 2 minutes into the
 * future). If the worker crashes, the lease expires and another worker picks the message up again.
 * FOR UPDATE SKIP LOCKED means several workers can run at the same time without picking the same rows.
 *
 * Failures are retried with exponential backoff plus jitter (2s, 4s, 8s, ... capped at 1 hour, with random
 * seconds added so retries from many messages do not arrive in a burst). After max_attempts the message becomes
 * FAILED: a dead letter that an admin can inspect and requeue.
 */

const BATCH_SIZE = 20;
const LEASE_SECONDS = 120;
const MAX_BACKOFF_SECONDS = 60 * 60;
// A handler slower than this counts as a failure and is retried on the backoff schedule (the lease is 120 seconds).
const HANDLER_TIMEOUT_MS = 15_000;

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

type ClaimedRow = {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

export async function claimOutboxBatch(): Promise<ClaimedRow[]> {
  const result = await db.execute<ClaimedRow>(sql`
    UPDATE outbox_messages
       SET available_at = now() + make_interval(secs => ${LEASE_SECONDS}),
           updated_at = now()
     WHERE id IN (
       SELECT id
         FROM outbox_messages
        WHERE status = 'PENDING' AND available_at <= now()
        ORDER BY available_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED
     )
    RETURNING id, topic, payload, attempts, max_attempts
  `);
  return result.rows;
}

async function processRow(row: ClaimedRow): Promise<void> {
  try {
    const handler = handlers[row.topic];
    if (!handler) {
      throw new Error(`no handler is registered for topic ${row.topic}`);
    }
    await withTimeout(handler(row.payload), HANDLER_TIMEOUT_MS, `handler for ${row.topic} timed out`);
    await db
      .update(outboxMessages)
      .set({
        status: 'SENT',
        attempts: row.attempts + 1,
        sentAt: new Date(),
        lastError: null,
        // Tokens and one-time codes live in the payload only until delivery, so the database never keeps them longer.
        payload: {},
        updatedAt: new Date(),
      })
      .where(eq(outboxMessages.id, row.id));
  } catch (error) {
    const attempts = row.attempts + 1;
    const failed = attempts >= row.max_attempts;
    const delaySeconds = Math.min(MAX_BACKOFF_SECONDS, 2 ** attempts) + Math.floor(Math.random() * 3);
    const message = error instanceof Error ? error.message : String(error);
    await db
      .update(outboxMessages)
      .set({
        status: failed ? 'FAILED' : 'PENDING',
        attempts,
        lastError: message.slice(0, 500),
        availableAt: new Date(Date.now() + delaySeconds * 1000),
        updatedAt: new Date(),
      })
      .where(eq(outboxMessages.id, row.id));
    logger.warn({ topic: row.topic, attempts, failed, messageId: row.id, error: message }, 'outbox message failed');
  }
}

export async function processOutboxBatch(): Promise<number> {
  const rows = await claimOutboxBatch();
  // Each message has its own lease, so one slow provider must not hold up the rest of the batch.
  await Promise.all(rows.map((row) => processRow(row)));
  return rows.length;
}

export interface WorkerHandle {
  stop(): Promise<void>;
}

export function startWorker(options: { pollIntervalMs?: number; sweepIntervalMs?: number } = {}): WorkerHandle {
  const pollIntervalMs = options.pollIntervalMs ?? 2_000;
  const sweepIntervalMs = options.sweepIntervalMs ?? 60_000;

  let running = true;
  let wake: (() => void) | undefined;
  let lastSweep = 0;

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const loop = async (): Promise<void> => {
    while (running) {
      try {
        let processed = BATCH_SIZE;
        while (running && processed === BATCH_SIZE) {
          processed = await processOutboxBatch();
        }
        if (running && Date.now() - lastSweep >= sweepIntervalMs) {
          lastSweep = Date.now();
          const expired = await expireUnpaidOrders();
          if (expired > 0) {
            logger.info({ expired }, 'expired unpaid orders and released their stock');
          }
        }
      } catch (error) {
        logger.error({ err: error }, 'worker iteration failed, retrying shortly');
      }
      if (running) {
        await pause(pollIntervalMs);
      }
    }
  };

  const finished = loop();
  logger.info({ pollIntervalMs, sweepIntervalMs }, 'background worker started');

  return {
    async stop() {
      running = false;
      wake?.();
      await finished;
      logger.info('background worker stopped');
    },
  };
}
