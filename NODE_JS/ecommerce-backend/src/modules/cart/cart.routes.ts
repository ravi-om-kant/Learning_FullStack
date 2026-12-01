import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import * as cart from './cart.service.js';

/** Cart endpoints. Each route lists its own middleware, so nothing else on the API is accidentally protected. */

const protect = [authenticate, requirePermission('cart:manage:own')] as const;

const addBody = z.strictObject({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(10).default(1),
});

const quantityBody = z.strictObject({
  quantity: z.number().int().min(0).max(10),
});

export const cartRouter = Router();

cartRouter.get('/cart', ...protect, async (req, res) => {
  res.json({ data: await cart.getCart(requireAuth(req).userId) });
});

cartRouter.post('/cart/items', ...protect, async (req, res) => {
  const body = parseOrThrow(addBody, req.body);
  res.status(201).json({ data: await cart.addItem(requireAuth(req).userId, body.productId, body.quantity) });
});

cartRouter.patch('/cart/items/:productId', ...protect, async (req, res) => {
  const productId = parseOrThrow(uuidParam, req.params.productId);
  const body = parseOrThrow(quantityBody, req.body);
  res.json({ data: await cart.setQuantity(requireAuth(req).userId, productId, body.quantity) });
});

cartRouter.delete('/cart/items/:productId', ...protect, async (req, res) => {
  const productId = parseOrThrow(uuidParam, req.params.productId);
  res.json({ data: await cart.removeItem(requireAuth(req).userId, productId) });
});

cartRouter.delete('/cart', ...protect, async (req, res) => {
  await cart.clearCart(requireAuth(req).userId);
  res.json({ data: { cleared: true } });
});
