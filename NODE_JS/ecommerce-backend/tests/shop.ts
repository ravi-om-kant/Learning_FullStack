import { expect } from 'vitest';
import { createAddress, createCategory, createUser, http, loginAs, uid } from './helpers.js';

/** Builders for the common shopping scenario, shared by the checkout, payment and customer suites. */

export async function storefront(stock: number, priceCents: number) {
  const category = await createCategory('Gadgets');
  const seller = await createUser({ role: 'SELLER', password: 'Seller-Pass-1' });
  const sellerSession = await loginAs(seller.email, 'Seller-Pass-1');
  const created = await http('post', '/api/v1/products', {
    token: sellerSession.token,
    body: {
      name: `Desk Gadget ${uid()}`,
      sku: `GDG-${uid()}`,
      categoryId: category.id,
      priceCents,
      stock,
      status: 'PUBLISHED',
    },
  });
  expect(created.status).toBe(201);
  return {
    productId: created.body.data.id as string,
    slug: created.body.data.slug as string,
    sellerToken: sellerSession.token,
    sellerId: seller.id,
  };
}

/** A verified customer with a saved address. If productId is given, the product is added to the cart. */
export async function shopper(productId?: string, quantity = 1) {
  const user = await createUser({ password: 'Shopper-Pass-1', verified: true });
  const session = await loginAs(user.email, 'Shopper-Pass-1');
  const address = await createAddress(user.id);
  if (productId) {
    const added = await http('post', '/api/v1/cart/items', {
      token: session.token,
      body: { productId, quantity },
    });
    expect(added.status).toBe(201);
  }
  return { ...session, userId: user.id, addressId: address.id, email: user.email };
}

export function newIdempotencyKey(): string {
  return `checkout-${uid()}-${uid()}`;
}

export async function checkout(
  buyer: { token: string; addressId: string },
  options: { couponCode?: string; key?: string } = {},
) {
  return http('post', '/api/v1/orders', {
    token: buyer.token,
    body: { addressId: buyer.addressId, ...(options.couponCode ? { couponCode: options.couponCode } : {}) },
    headers: { 'Idempotency-Key': options.key ?? newIdempotencyKey() },
  });
}

/** Simulates the customer completing payment, through the signed mock webhook path. */
export async function simulatePayment(buyer: { token: string }, providerRef: string, outcome: 'succeeded' | 'failed' = 'succeeded') {
  return http('post', `/api/v1/payments/mock/${providerRef}/simulate`, {
    token: buyer.token,
    body: { outcome },
  });
}
