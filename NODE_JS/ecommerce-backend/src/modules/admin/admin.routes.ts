import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, paginationQuery, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { createCoupon, deleteCoupon, listCoupons, updateCoupon } from '../coupons/coupons.service.js';
import { adminListOrders, adminSetStatus } from '../orders/orders.service.js';
import type { Permission } from '../../rbac/permissions.js';
import {
  dashboardStats,
  listAuditLogs,
  listDeadLetters,
  listUsers,
  retryDeadLetter,
  updateUser,
  writeAudit,
} from './admin.service.js';

/** Every route here requires a specific permission. Actions that change data also write an audit entry. */

const orderStatus = z.enum(['PENDING_PAYMENT', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED']);

const userFilters = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.enum(['CUSTOMER', 'SELLER', 'ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const userPatch = z.strictObject({
  role: z.enum(['CUSTOMER', 'SELLER', 'ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
});

const orderFilters = z.object({
  status: orderStatus.optional(),
  userId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const statusPatch = z.strictObject({
  status: orderStatus,
  note: z.string().trim().max(300).nullable().optional(),
  trackingNumber: z.string().trim().min(3).max(60).nullable().optional(),
});

const refundBody = z.strictObject({ note: z.string().trim().max(300).optional() });

const couponBody = z.strictObject({
  code: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, dash or underscore'),
  kind: z.enum(['PERCENT', 'FIXED']),
  value: z.number().int().min(1).max(100_000_000),
  minSubtotalCents: z.number().int().min(0).max(100_000_000).optional(),
  maxRedemptions: z.number().int().min(1).nullable().optional(),
  startsAt: z.coerce.date().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  active: z.boolean().optional(),
});

const couponPatch = couponBody.partial().omit({ code: true });

const auditFilters = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  entityType: z.string().trim().max(40).optional(),
});

const protect = (permission: Permission) => [authenticate, requirePermission(permission)] as const;

export const adminRouter = Router();

adminRouter.get('/admin/stats', ...protect('stats:read'), async (_req, res) => {
  res.json({ data: await dashboardStats() });
});

adminRouter.get('/admin/users', ...protect('user:read'), async (req, res) => {
  const filters = parseOrThrow(userFilters, req.query);
  const result = await listUsers(filters);
  res.json({ data: result.data, meta: result.meta });
});

adminRouter.patch('/admin/users/:id', ...protect('user:update'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const patch = parseOrThrow(userPatch, req.body);
  if (!patch.role && !patch.status) {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Send role and/or status' } });
    return;
  }
  const actor = requireAuth(req);
  res.json({ data: await updateUser(actor, id, patch, req.ip) });
});

adminRouter.get('/admin/orders', ...protect('order:read:any'), async (req, res) => {
  const filters = parseOrThrow(orderFilters, req.query);
  const result = await adminListOrders(filters);
  res.json({ data: result.data, meta: result.meta });
});

adminRouter.patch('/admin/orders/:id/status', ...protect('order:status:update'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const body = parseOrThrow(statusPatch, req.body);
  const actor = requireAuth(req);
  const result = await adminSetStatus(actor, id, {
    status: body.status,
    note: body.note ?? null,
    trackingNumber: body.trackingNumber ?? null,
  });
  await writeAudit({
    actorId: actor.userId,
    action: 'order.status',
    entityType: 'order',
    entityId: id,
    metadata: { to: body.status, trackingNumber: body.trackingNumber ?? null },
    ip: req.ip,
  });
  res.json({ data: result });
});

adminRouter.post('/admin/orders/:id/refund', ...protect('order:refund'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const body = parseOrThrow(refundBody, req.body ?? {});
  const actor = requireAuth(req);
  const result = await adminSetStatus(actor, id, { status: 'REFUNDED', note: body.note ?? 'admin refund' });
  await writeAudit({ actorId: actor.userId, action: 'order.refund', entityType: 'order', entityId: id, metadata: {}, ip: req.ip });
  res.json({ data: result });
});

// ----- Coupons -----

adminRouter.get('/admin/coupons', ...protect('coupon:manage'), async (req, res) => {
  const { page, limit } = parseOrThrow(paginationQuery, req.query);
  const result = await listCoupons(page, limit);
  res.json({ data: result.data, meta: result.meta });
});

adminRouter.post('/admin/coupons', ...protect('coupon:manage'), async (req, res) => {
  const body = parseOrThrow(couponBody, req.body);
  const actor = requireAuth(req);
  const created = await createCoupon(body);
  await writeAudit({ actorId: actor.userId, action: 'coupon.create', entityType: 'coupon', entityId: created?.id ?? null, metadata: { code: body.code }, ip: req.ip });
  res.status(201).json({ data: created });
});

adminRouter.patch('/admin/coupons/:id', ...protect('coupon:manage'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const body = parseOrThrow(couponPatch, req.body);
  const actor = requireAuth(req);
  const updated = await updateCoupon(id, body);
  await writeAudit({ actorId: actor.userId, action: 'coupon.update', entityType: 'coupon', entityId: id, metadata: body, ip: req.ip });
  res.json({ data: updated });
});

adminRouter.delete('/admin/coupons/:id', ...protect('coupon:manage'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const actor = requireAuth(req);
  const result = await deleteCoupon(id);
  await writeAudit({ actorId: actor.userId, action: 'coupon.delete', entityType: 'coupon', entityId: id, metadata: result, ip: req.ip });
  res.json({ data: result });
});

// ----- Audit and recovery -----

adminRouter.get('/admin/audit-logs', ...protect('audit:read'), async (req, res) => {
  const filters = parseOrThrow(auditFilters, req.query);
  const result = await listAuditLogs(filters.page, filters.limit, filters.entityType);
  res.json({ data: result.data, meta: result.meta });
});

adminRouter.get('/admin/outbox/failed', ...protect('outbox:manage'), async (req, res) => {
  const { page, limit } = parseOrThrow(paginationQuery, req.query);
  const result = await listDeadLetters(page, limit);
  res.json({ data: result.data, meta: result.meta });
});

adminRouter.post('/admin/outbox/:id/retry', ...protect('outbox:manage'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await retryDeadLetter(id) });
});
