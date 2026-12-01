import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closePool, createCategory, createUser, http, loginAs, resetDatabase, uid } from './helpers.js';

async function sellerWithToken() {
  const seller = await createUser({ role: 'SELLER', password: 'Seller-Pass-1' });
  const session = await loginAs(seller.email, 'Seller-Pass-1');
  return { ...session, id: seller.id };
}

describe('catalog and role-based access', () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  afterAll(closePool);

  it('lets only sellers and admins create products, and sellers change only their own', async () => {
    const category = await createCategory('Lamps');
    const sellerA = await sellerWithToken();
    const sellerB = await sellerWithToken();
    const customer = await loginAs(
      (await createUser({ password: 'Shopper-Pass-1' })).email,
      'Shopper-Pass-1',
    );
    const admin = await createUser({ role: 'ADMIN', password: 'Admin-Pass-123' });
    const adminSession = await loginAs(admin.email, 'Admin-Pass-123');

    const productBody = {
      name: 'Test Lamp',
      sku: `LMP-${uid()}`,
      categoryId: category.id,
      priceCents: 2500,
      stock: 4,
      status: 'PUBLISHED',
    };

    const denied = await http('post', '/api/v1/products', { token: customer.token, body: productBody });
    expect(denied.status).toBe(403);

    const created = await http('post', '/api/v1/products', { token: sellerA.token, body: productBody });
    expect(created.status).toBe(201);
    const productId = created.body.data.id as string;

    const otherSeller = await http('patch', `/api/v1/products/${productId}`, {
      token: sellerB.token,
      body: { priceCents: 1 },
    });
    expect(otherSeller.status).toBe(403);

    const ownEdit = await http('patch', `/api/v1/products/${productId}`, {
      token: sellerA.token,
      body: { priceCents: 2700 },
    });
    expect(ownEdit.status).toBe(200);

    const adminEdit = await http('patch', `/api/v1/products/${productId}`, {
      token: adminSession.token,
      body: { stock: 9 },
    });
    expect(adminEdit.status).toBe(200);
  });

  it('caches product pages and refreshes them after an update', async () => {
    const category = await createCategory('Mugs');
    const seller = await sellerWithToken();
    const created = await http('post', '/api/v1/products', {
      token: seller.token,
      body: { name: 'Ceramic Mug', sku: `MUG-${uid()}`, categoryId: category.id, priceCents: 1200, stock: 10, status: 'PUBLISHED' },
    });
    expect(created.status).toBe(201);
    const { id, slug } = created.body.data as { id: string; slug: string };

    const first = await http('get', `/api/v1/products/${slug}`);
    expect(first.status).toBe(200);
    expect(first.body.data.priceCents).toBe(1200);

    await http('patch', `/api/v1/products/${id}`, { token: seller.token, body: { priceCents: 1500 } });

    const second = await http('get', `/api/v1/products/${slug}`);
    expect(second.body.data.priceCents).toBe(1500);

    const list = await http('get', '/api/v1/products?q=ceramic');
    expect(list.body.data.map((p: { id: string }) => p.id)).toContain(id);
    expect(list.body.data.find((p: { id: string; priceCents: number }) => p.id === id).priceCents).toBe(1500);
  });

  it('does not reveal unpublished products on the public storefront', async () => {
    const category = await createCategory('Secret');
    const seller = await sellerWithToken();
    const draft = await http('post', '/api/v1/products', {
      token: seller.token,
      body: { name: 'Draft Only Item', sku: `DRF-${uid()}`, categoryId: category.id, priceCents: 999 },
    });
    expect(draft.body.data.slug).toBeDefined();
    const detail = await http('get', `/api/v1/products/${draft.body.data.slug}`);
    expect(detail.status).toBe(404);
  });

  it('accepts real images, stores them as WebP, and rejects files that only pretend to be images', async () => {
    const category = await createCategory('Art');
    const seller = await sellerWithToken();
    const created = await http('post', '/api/v1/products', {
      token: seller.token,
      body: { name: 'Canvas Print', sku: `ART-${uid()}`, categoryId: category.id, priceCents: 4500, status: 'PUBLISHED' },
    });
    const productId = created.body.data.id as string;

    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#0f766e' } }).png().toBuffer();
    const uploaded = await http('post', `/api/v1/products/${productId}/images`, { token: seller.token }).attach(
      'images',
      png,
      { filename: 'canvas.png', contentType: 'image/png' },
    );
    expect(uploaded.status).toBe(201);
    const image = uploaded.body.data[0] as { url: string; thumbUrl: string };
    expect(image.url).toMatch(/^\/uploads\/products\/.+\.webp$/);

    const served = await http('get', image.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toContain('image/webp');

    const fake = await http('post', `/api/v1/products/${productId}/images`, { token: seller.token }).attach(
      'images',
      Buffer.from('definitely not a picture'),
      { filename: 'evil.png', contentType: 'image/png' },
    );
    expect(fake.status).toBe(415);
    expect(fake.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('keeps customers away from category management', async () => {
    const customer = await createUser({ password: 'Shopper-Pass-2' });
    const session = await loginAs(customer.email, 'Shopper-Pass-2');
    const response = await http('post', '/api/v1/categories', {
      token: session.token,
      body: { name: 'Sneaky Category' },
    });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });
});
