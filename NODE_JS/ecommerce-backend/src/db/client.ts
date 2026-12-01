import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import * as schema from './schema/index.js';

/**
 * One connection pool per process. Connections are reused across requests.
 * The pool is sized with DATABASE_POOL_MAX, and each API instance should stay below the server's connection limit.
 */
export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: env.DATABASE_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// Without this handler, an error on an idle connection would crash the process.
pool.on('error', (error) => {
  logger.error({ err: error }, 'unexpected error on an idle PostgreSQL client');
});

export const db = drizzle(pool, { schema });

export type Database = typeof db;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
