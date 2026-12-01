import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closePool, createUser, http, loginAs, resetDatabase } from './helpers.js';
import { checkout, shopper, simulatePayment, storefront } from './shop.js';

describe('customer features and administration', () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  afterAll(closePool);

  it('only lets verified buyers review a product, once each, and keeps the rating average current', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const stranger = await shopper();

    const notBought = await http('post', `/api/v1/products/${shop.productId}/reviews`, {
      token: stranger.token,
      body: { rating: 5, body: 'Looks great from here' },
    });
    expect(notBought.status).toBe(403);
    expect(notBought.body.error.code).toBe('NOT_VERIFIED_PURCHASE');

    const placed = await checkout(buyer);
    await simulatePayment(buyer, placed.body.data.payment.providerRef as string);

    const review = await http('post', `/api/v1/products/${shop.productId}/reviews`, {
      token: buyer.token,
      body: { rating: 4, title: 'Solid', body: 'Works well and feels sturdy.' },
    });
    expect(review.status).toBe(201);
    const reviewId = review.body.data.id as string;

    const again = await http('post', `/api/v1/products/${shop.productId}/reviews`, {
      token: buyer.token,
      body: { rating: 1, body: 'Changed my mind' },
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REVIEWED');

    const list = await http('get', `/api/v1/products/${shop.productId}/reviews`);
    expect(list.body.summary).toEqual({ average: 4, count: 1 });
    expect(list.body.data[0].author).toMatch(/^Test U\.$|^Test User$/);

    const detail = await http('get', `/api/v1/products/${shop.slug}`);
    expect(detail.body.data.rating).toEqual({ average: 4, count: 1 });

    const deleted = await http('delete', `/api/v1/reviews/${reviewId}`, { token: buyer.token });
    expect(deleted.status).toBe(200);
    const afterDelete = await http('get', `/api/v1/products/${shop.slug}`);
    expect(afterDelete.body.data.rating).toEqual({ average: null, count: 0 });
  });

  it('keeps a wishlist without duplicates', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper();
    const added = await http('put', `/api/v1/wishlist/${shop.productId}`, { token: buyer.token });
    expect(added.status).toBe(200);
    await http('put', `/api/v1/wishlist/${shop.productId}`, { token: buyer.token });

    const list = await http('get', '/api/v1/wishlist', { token: buyer.token });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].productId).toBe(shop.productId);

    await http('delete', `/api/v1/wishlist/${shop.productId}`, { token: buyer.token });
    const empty = await http('get', '/api/v1/wishlist', { token: buyer.token });
    expect(empty.body.data).toHaveLength(0);
  });

  it('keeps exactly one default address and promotes another when the default is deleted', async () => {
    const buyer = await shopper();
    const first = await http('get', '/api/v1/addresses', { token: buyer.token });
    expect(first.body.data).toHaveLength(1);
    expect(first.body.data[0].isDefault).toBe(true);

    const body = {
      fullName: 'Second Place',
      phone: '+14155550177',
      line1: '22 Harbour Road',
      city: 'Portside',
      postalCode: '90210',
      country: 'US',
      isDefault: true,
    };
    const created = await http('post', '/api/v1/addresses', { token: buyer.token, body });
    expect(created.status).toBe(201);
    const newId = created.body.data.id as string;

    const list = await http('get', '/api/v1/addresses', { token: buyer.token });
    expect(list.body.data.filter((address: { isDefault: boolean }) => address.isDefault)).toHaveLength(1);
    expect(list.body.data.find((address: { id: string }) => address.id === newId).isDefault).toBe(true);

    const deleted = await http('delete', `/api/v1/addresses/${newId}`, { token: buyer.token });
    expect(deleted.status).toBe(200);
    const after = await http('get', '/api/v1/addresses', { token: buyer.token });
    expect(after.body.data).toHaveLength(1);
    expect(after.body.data[0].isDefault).toBe(true);
  });

  it('shows the dashboard to administrators and suspends an account across all of its sessions', async () => {
    const admin = await createUser({ role: 'ADMIN', password: 'Admin-Pass-123' });
    const adminToken = (await loginAs(admin.email, 'Admin-Pass-123')).token;
    const customer = await createUser({ password: 'Shopper-Pass-9' });
    const customerSession = await loginAs(customer.email, 'Shopper-Pass-9');

    const stats = await http('get', '/api/v1/admin/stats', { token: adminToken });
    expect(stats.status).toBe(200);
    expect(stats.body.data.users).toBeGreaterThanOrEqual(2);

    const customerStats = await http('get', '/api/v1/admin/stats', { token: customerSession.token });
    expect(customerStats.status).toBe(403);

    const suspended = await http('patch', `/api/v1/admin/users/${customer.id}`, {
      token: adminToken,
      body: { status: 'SUSPENDED' },
    });
    expect(suspended.status).toBe(200);

    const blocked = await http('get', '/api/v1/users/me', { token: customerSession.token });
    expect(blocked.status).toBe(401);
    expect(blocked.body.error.code).toBe('SESSION_REVOKED');

    const audit = await http('get', '/api/v1/admin/audit-logs', { token: adminToken });
    expect(audit.body.data.some((entry: { action: string }) => entry.action === 'user.update')).toBe(true);
  });

  it('lets an administrator not modify their own role', async () => {
    const admin = await createUser({ role: 'ADMIN', password: 'Admin-Pass-123' });
    const adminToken = (await loginAs(admin.email, 'Admin-Pass-123')).token;
    const response = await http('patch', `/api/v1/admin/users/${admin.id}`, {
      token: adminToken,
      body: { role: 'CUSTOMER' },
    });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('SELF_MODIFICATION');
  });

  it('returns the signed-in profile and lets the user update their name', async () => {
    const buyer = await shopper();
    const me = await http('get', '/api/v1/users/me', { token: buyer.token });
    expect(me.body.data.email).toBe(buyer.email);
    expect(me.body.data.emailVerified).toBe(true);

    const renamed = await http('patch', '/api/v1/users/me', { token: buyer.token, body: { name: 'Renamed Shopper' } });
    expect(renamed.status).toBe(200);
    const after = await http('get', '/api/v1/users/me', { token: buyer.token });
    expect(after.body.data.name).toBe('Renamed Shopper');
  });
});
