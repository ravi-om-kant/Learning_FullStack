import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/client.js';
import { logger } from './lib/logger.js';
import { startWorker } from './modules/outbox/worker.js';

/**
 * HTTP entry point: npm run dev (watch) or npm start (after npm run build).
 * In development the outbox worker runs in this process (RUN_WORKER_IN_API=true).
 * In production, run it as its own process (npm run start:worker) and set RUN_WORKER_IN_API=false.
 */

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'ShopWave API is listening');
});

const worker = env.RUN_WORKER_IN_API ? startWorker() : undefined;

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down gracefully');

  // Stop taking new connections, let in-flight requests finish, then stop the worker and close the database pool.
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await worker?.stop();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
