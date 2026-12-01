import { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, paginationQuery, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission, requireVerifiedContact } from '../../middleware/authorize.js';
import * as orders from './orders.service.js';

/** Checkout and the customer's orders. Admin order management lives in the admin module. */

const checkoutBody = z.strictObject({
  addressId: z.uuid(),
  couponCode: z.string().trim().min(3).max(40).optional(),
});

const cancelBody = z.object({
  reason: z.string().trim().min(1).max(200).optional(),
});

const protect = (permission: 'order:read:own' | 'order:cancel:own' | 'invoice:read:own') =>
  [authenticate, requirePermission(permission)] as const;

export const ordersRouter = Router();

/**
 * POST /orders needs an Idempotency-Key header. A retried request with the same key returns the same order,
 * so a double click or a network retry cannot charge the customer twice.
 */
ordersRouter.post(
  '/orders',
  authenticate,
  requirePermission('order:create'),
  requireVerifiedContact,
  async (req, res) => {
    const key = req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 128) {
      throw Errors.badRequest('The Idempotency-Key header is required (8 to 128 characters)');
    }
    const body = parseOrThrow(checkoutBody, req.body);
    const who = requireAuth(req);
    const result = await orders.checkout(who.userId, body, key);
    res.status(result.status).set('Idempotent-Replayed', String(result.replayed)).json({ data: result.body });
  },
);

ordersRouter.get('/orders', ...protect('order:read:own'), async (req, res) => {
  const { page, limit } = parseOrThrow(paginationQuery, req.query);
  const result = await orders.listMyOrders(requireAuth(req).userId, page, limit);
  res.json({ data: result.data, meta: result.meta });
});

ordersRouter.get('/orders/:id', ...protect('order:read:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await orders.getOrder(requireAuth(req), id) });
});

ordersRouter.post('/orders/:id/cancel', ...protect('order:cancel:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const body = parseOrThrow(cancelBody, req.body ?? {});
  res.json({ data: await orders.cancelOrder(requireAuth(req), id, body.reason) });
});

ordersRouter.get('/orders/:id/invoice', ...protect('invoice:read:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const file = await orders.getInvoiceFile(requireAuth(req), id);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'private, no-store',
  });
  res.send(file.content);
});

ordersRouter.get('/orders/:id/payment', ...protect('order:read:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await orders.getPaymentStatus(requireAuth(req), id) });
});

ordersRouter.post('/orders/:id/payment', ...protect('order:read:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.status(201).json({ data: await orders.retryPayment(requireAuth(req), id) });
});
