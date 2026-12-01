import { and, asc, count, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { auditLogs, orders, outboxMessages, products, users } from '../../db/schema/index.js';
import { Errors } from '../../lib/errors.js';
import { pageMeta } from '../../lib/validation.js';
import { cacheAside } from '../../redis/cache.js';
import { rkey } from '../../redis/client.js';
import type { Role } from '../../rbac/permissions.js';
import { invalidatePrincipal } from '../auth/principal.js';
import { endAllSessions } from '../auth/sessions.js';

/** Back-office operations: dashboard numbers, user management, audit trail and failed-message recovery. */

export async function dashboardStats() {
  return cacheAside(rkey('cache', 'stats', 'admin'), 60, async () => {
    const [{ total: userCount } = { total: 0 }] = await db.select({ total: count() }).from(users);
    const [{ total: productCount } = { total: 0 }] = await db
      .select({ total: count() })
      .from(products)
      .where(and(eq(products.status, 'PUBLISHED'), isNull(products.deletedAt)));

    const statusRows = await db.select({ status: orders.status, total: count() }).from(orders).groupBy(orders.status);
    const [revenue] = await db
      .select({ cents: sql<number>`COALESCE(SUM(${orders.totalCents}), 0)::float8` })
      .from(orders)
      .where(inArray(orders.status, ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED']));

    const lowStock = await db
      .select({ id: products.id, name: products.name, sku: products.sku, stock: products.stock })
      .from(products)
      .where(and(isNull(products.deletedAt), lt(products.stock, 5)))
      .orderBy(asc(products.stock))
      .limit(10);

    return {
      users: userCount,
      publishedProducts: productCount,
      ordersByStatus: Object.fromEntries(statusRows.map((row) => [row.status, row.total])),
      revenueCents: revenue?.cents ?? 0,
      currency: env.CURRENCY,
      lowStock,
    };
  });
}

export interface UserFilters {
  q?: string | undefined;
  role?: Role | undefined;
  status?: 'ACTIVE' | 'SUSPENDED' | undefined;
  page: number;
  limit: number;
}

export async function listUsers(filters: UserFilters) {
  const conditions: SQL[] = [];
  if (filters.q) {
    const pattern = `%${filters.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const search = or(ilike(users.email, pattern), ilike(users.name, pattern), ilike(users.phone, pattern));
    if (search) conditions.push(search);
  }
  if (filters.role) conditions.push(eq(users.role, filters.role));
  if (filters.status) conditions.push(eq(users.status, filters.status));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(users).where(where);
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      createdAt: users.createdAt,
      lastLoginAt: users.lastLoginAt,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(filters.limit)
    .offset((filters.page - 1) * filters.limit);
  return { data: rows, meta: pageMeta(filters.page, filters.limit, total) };
}

export async function updateUser(
  actor: { userId: string },
  userId: string,
  patch: { role?: Role; status?: 'ACTIVE' | 'SUSPENDED' },
  ip: string | undefined,
) {
  if (actor.userId === userId) {
    throw Errors.unprocessable('SELF_MODIFICATION', 'Administrators cannot change their own role or status');
  }
  const [before] = await db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
  if (!before) throw Errors.notFound('User not found');

  const [after] = await db
    .update(users)
    .set({ role: patch.role, status: patch.status, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id, role: users.role, status: users.status });
  await invalidatePrincipal(userId);

  // A suspended account is signed out everywhere immediately, not at the next token expiry.
  if (patch.status === 'SUSPENDED') {
    await endAllSessions(userId);
  }

  await writeAudit({
    actorId: actor.userId,
    action: 'user.update',
    entityType: 'user',
    entityId: userId,
    metadata: { before, after: { role: after?.role, status: after?.status } },
    ip,
  });
  return after;
}

export async function writeAudit(entry: {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | undefined;
}): Promise<void> {
  await db.insert(auditLogs).values({
    actorId: entry.actorId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    metadata: entry.metadata ?? {},
    ip: entry.ip ?? null,
  });
}

export async function listAuditLogs(page: number, limit: number, entityType?: string) {
  const where = entityType ? eq(auditLogs.entityType, entityType) : undefined;
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(auditLogs).where(where);
  const rows = await db
    .select()
    .from(auditLogs)
    .where(where)
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return { data: rows, meta: pageMeta(page, limit, total) };
}

export async function listDeadLetters(page: number, limit: number) {
  const where = eq(outboxMessages.status, 'FAILED');
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(outboxMessages).where(where);
  const rows = await db
    .select({
      id: outboxMessages.id,
      topic: outboxMessages.topic,
      attempts: outboxMessages.attempts,
      lastError: outboxMessages.lastError,
      createdAt: outboxMessages.createdAt,
      updatedAt: outboxMessages.updatedAt,
    })
    .from(outboxMessages)
    .where(where)
    .orderBy(desc(outboxMessages.updatedAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return { data: rows, meta: pageMeta(page, limit, total) };
}

export async function retryDeadLetter(messageId: string) {
  const [row] = await db
    .update(outboxMessages)
    .set({ status: 'PENDING', attempts: 0, availableAt: new Date(), lastError: null, updatedAt: new Date() })
    .where(and(eq(outboxMessages.id, messageId), eq(outboxMessages.status, 'FAILED')))
    .returning({ id: outboxMessages.id, status: outboxMessages.status });
  if (!row) throw Errors.notFound('No failed message with this id');
  return row;
}
