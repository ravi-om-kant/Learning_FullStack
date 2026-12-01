import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/client.js';
import * as s from '../src/db/schema/index.js';
import { expireUnpaidOrders } from '../src/modules/orders/orders.service.js';
import { closePool, http, productRow, resetDatabase, uid } from './helpers.js';
import { checkout, newIdempotencyKey, shopper, storefront } from './shop.js';

describe('cart and checkout', () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  afterAll(closePool);

  it('creates one order per Idempotency-Key, reserves stock once, and empties the cart', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 2);
    const key = newIdempotencyKey();

    const first = await checkout(buyer, { key });
    expect(first.status).toBe(201);
    const order = first.body.data;
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.totals).toEqual({ subtotalCents: 4000, discountCents: 0, taxCents: 400, shippingCents: 599, totalCents: 4999 });
    expect(order.payment.providerRef).toMatch(/^mock_pi_/);
    expect(order.payment.status).toBe('REQUIRES_ACTION');

    // A network retry or a double click with the same key returns the same order.
    const replay = await checkout(buyer, { key });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.id).toBe(order.id);

    expect((await productRow(shop.productId))?.stock).toBe(3);

    const cart = await http('get', '/api/v1/cart', { token: buyer.token });
    expect(cart.body.data.items).toHaveLength(0);

    const mine = await http('get', '/api/v1/orders', { token: buyer.token });
    expect(mine.body.meta.total).toBe(1);
  });

  it('rejects an Idempotency-Key that is reused with a different request', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const key = newIdempotencyKey();
    expect((await checkout(buyer, { key })).status).toBe(201);

    const conflict = await checkout(buyer, { key, couponCode: 'NOT-A-CODE' });
    expect(conflict.status).toBe(422);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('requires the Idempotency-Key header', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const response = await http('post', '/api/v1/orders', {
      token: buyer.token,
      body: { addressId: buyer.addressId },
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('will not let the cart hold more units than are in stock', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper();
    const response = await http('post', '/api/v1/cart/items', {
      token: buyer.token,
      body: { productId: shop.productId, quantity: 6 },
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(response.body.error.details).toMatchObject({ available: 5, requested: 6 });
  });

  it('lets only one of two simultaneous buyers take the last unit', async () => {
    const shop = await storefront(1, 1500);
    const buyerA = await shopper(shop.productId, 1);
    const buyerB = await shopper(shop.productId, 1);

    const [a, b] = await Promise.all([checkout(buyerA), checkout(buyerB)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await productRow(shop.productId))?.stock).toBe(0);
  });

  it('applies a coupon, matching the code without regard to case, and only once per customer', async () => {
    await db.insert(s.coupons).values({ code: `WELCOME-${uid().toUpperCase()}`, kind: 'PERCENT', value: 10 });
    const [coupon] = await db.select().from(s.coupons).limit(1);
    const shop = await storefront(10, 2500);
    const buyer = await shopper(shop.productId, 2);

    const first = await checkout(buyer, { couponCode: coupon!.code.toLowerCase() });
    expect(first.status).toBe(201);
    expect(first.body.data.totals).toEqual({
      subtotalCents: 5000,
      discountCents: 500,
      taxCents: 450,
      shippingCents: 599,
      totalCents: 5549,
    });

    await http('post', '/api/v1/cart/items', { token: buyer.token, body: { productId: shop.productId, quantity: 1 } });
    const second = await checkout(buyer, { couponCode: coupon!.code });
    expect(second.status).toBe(422);
    expect(second.body.error.code).toBe('COUPON_ALREADY_USED');
  });

  it('cancels an unpaid order after the payment window and returns the stock', async () => {
    const shop = await storefront(3, 1000);
    const buyer = await shopper(shop.productId, 2);
    const placed = await checkout(buyer);
    expect(placed.status).toBe(201);
    const orderId = placed.body.data.id as string;
    expect((await productRow(shop.productId))?.stock).toBe(1);

    await db.update(s.orders).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(s.orders.id, orderId));
    expect(await expireUnpaidOrders()).toBe(1);

    const order = await http('get', `/api/v1/orders/${orderId}`, { token: buyer.token });
    expect(order.body.data.status).toBe('CANCELLED');
    expect(order.body.data.cancelReason).toBe('PAYMENT_TIMEOUT');
    expect((await productRow(shop.productId))?.stock).toBe(3);
  });

  it('refuses checkout with an address that belongs to someone else', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const stranger = await shopper();
    const response = await http('post', '/api/v1/orders', {
      token: buyer.token,
      body: { addressId: stranger.addressId },
      headers: { 'Idempotency-Key': newIdempotencyKey() },
    });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('ADDRESS_INVALID');
  });
});
