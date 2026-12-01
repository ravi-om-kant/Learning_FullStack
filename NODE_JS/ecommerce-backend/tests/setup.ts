import path from 'node:path';
import 'dotenv/config';

/**
 * Runs before each test file. It overrides the environment so that tests:
 *  - use the TEST database, a Redis key prefix unique to this run, and an isolated storage folder,
 *  - capture emails and SMS in memory instead of sending them,
 *  - run the outbox worker explicitly (processOutboxBatch) instead of in the background,
 *  - trust X-Forwarded-For, so each test client gets its own rate-limit bucket.
 */
const runId = process.env.TEST_RUN_ID ?? 'local';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
process.env.REDIS_KEY_PREFIX = `ecom:test:${runId}`;
process.env.EMAIL_PROVIDER = 'memory';
process.env.SMS_PROVIDER = 'memory';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.RUN_WORKER_IN_API = 'false';
process.env.TRUST_PROXY = 'true';
// The rate-limit tests check the configured limits, so the scale stays at 1 here.
process.env.RATE_LIMIT_SCALE = '1';
process.env.LOG_LEVEL = 'silent';
process.env.STORAGE_DIR = path.resolve('./storage-test');
process.env.PAYMENT_WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'test-webhook-secret-123';
