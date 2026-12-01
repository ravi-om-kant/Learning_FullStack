import { sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/client.js';
import { pingRedis } from '../../redis/client.js';

/**
 * /health: liveness. "Is the process running?" Keep it cheap, with no dependency calls.
 * /ready: readiness. "Can this instance serve traffic?" Load balancers should use this one.
 */
export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
});

async function databaseReachable(): Promise<boolean> {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

healthRouter.get('/ready', async (_req, res) => {
  const [database, cache] = await Promise.all([databaseReachable(), pingRedis()]);
  const ready = database && cache;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'degraded',
    checks: { database: database ? 'up' : 'down', redis: cache ? 'up' : 'down' },
  });
});
