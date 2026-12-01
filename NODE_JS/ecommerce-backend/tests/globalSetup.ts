import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import { Redis } from '@upstash/redis';
import { runMigrations, truncateAllTables } from '../src/db/migrations.js';

/**
 * Runs once before the whole test run (in the main process):
 *  1. migrates the TEST database (ecommerce_test), never the development one,
 *  2. empties it,
 *  3. returns a teardown that deletes the Redis keys this run created.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. Add it to .env (it must point to a database other than ecommerce_db).');
  }
  if (url === process.env.DATABASE_URL) {
    throw new Error('TEST_DATABASE_URL must not be the same database as DATABASE_URL. Tests truncate every table.');
  }

  const runId = randomUUID().slice(0, 8);
  process.env.TEST_RUN_ID = runId;

  await runMigrations(url);
  await truncateAllTables(url);

  return async () => {
    const redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL ?? '',
      token: process.env.UPSTASH_REDIS_REST_TOKEN ?? '',
      automaticDeserialization: false,
    });
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, { match: `ecom:test:${runId}*`, count: 200 });
      if (keys.length > 0) await redis.del(...keys);
      cursor = String(next);
    } while (cursor !== '0');
  };
}
