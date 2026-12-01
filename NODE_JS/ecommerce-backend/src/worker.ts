import { pool } from './db/client.js';
import { logger } from './lib/logger.js';
import { startWorker } from './modules/outbox/worker.js';

/**
 * Standalone background worker: npm run worker (watch) or npm run start:worker (after npm run build).
 * It delivers outbox messages (emails, SMS, invoices) and expires unpaid orders.
 * Run several copies for throughput. Leases and advisory locks keep them from doing the same work twice.
 */

const worker = startWorker();

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'worker shutting down');
  await worker.stop();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
