import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { uploadProductImages } from '../../middleware/upload.js';
import { createReview, listReviews } from '../reviews/reviews.service.js';
import * as catalog from './catalog.service.js';

/** Public catalog reads, plus seller and admin product management. */

const priceCents = z.number().int().min(0).max(100_000_000);
const sku = z.string().trim().regex(/^[A-Za-z0-9-]{3,40}$/, 'use letters, digits and dashes (3 to 40 characters)');
const status = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);

const productQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'rating']).default('newest'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const productCreate = z.strictObject({
  name: z.string().trim().min(2).max(160),
  description: z.string().max(5000).default(''),
  sku,
  categoryId: z.uuid(),
  priceCents,
  compareAtCents: priceCents.nullable().optional(),
  stock: z.number().int().min(0).max(1_000_000).default(0),
  status: status.default('DRAFT'),
});

// No defaults here: a PATCH must not reset fields the client did not send.
const productPatch = z.strictObject({
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().max(5000).optional(),
  sku: sku.optional(),
  categoryId: z.uuid().optional(),
  priceCents: priceCents.optional(),
  compareAtCents: priceCents.nullable().optional(),
  stock: z.number().int().min(0).max(1_000_000).optional(),
  status: status.optional(),
});

const categoryBody = z.strictObject({
  name: z.string().trim().min(2).max(80),
  parentId: z.uuid().nullable().optional(),
});

const categoryPatch = z.strictObject({
  name: z.string().trim().min(2).max(80).optional(),
  parentId: z.uuid().nullable().optional(),
});

const reviewBody = z.strictObject({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).nullable().optional(),
  body: z.string().trim().min(1).max(2000),
});

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const catalogRouter = Router();

// ----- Categories -----

catalogRouter.get('/categories', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ data: await catalog.listCategories() });
});

catalogRouter.post(
  '/categories',
  authenticate,
  requirePermission('category:manage'),
  async (req, res) => {
    const body = parseOrThrow(categoryBody, req.body);
    res.status(201).json({ data: await catalog.createCategory(body.name, body.parentId ?? null) });
  },
);

catalogRouter.patch(
  '/categories/:id',
  authenticate,
  requirePermission('category:manage'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const body = parseOrThrow(categoryPatch, req.body);
    res.json({ data: await catalog.updateCategory(id, body) });
  },
);

catalogRouter.delete(
  '/categories/:id',
  authenticate,
  requirePermission('category:manage'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    res.json({ data: await catalog.deleteCategory(id) });
  },
);

// ----- Products (public reads) -----

catalogRouter.get('/products', async (req, res) => {
  const query = parseOrThrow(productQuery, req.query);
  const result = await catalog.listProducts(query);
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ data: result.data, meta: result.meta });
});

// Must be declared before "/products/:slug", otherwise "mine" would be read as a slug.
catalogRouter.get(
  '/products/mine',
  authenticate,
  requirePermission('product:create'),
  async (req, res) => {
    const who = requireAuth(req);
    res.json({ data: await catalog.listManagedProducts(who) });
  },
);

catalogRouter.get('/products/:slug', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ data: await catalog.getPublishedProductBySlug(req.params.slug) });
});

// ----- Products (seller and admin writes) -----

catalogRouter.post(
  '/products',
  authenticate,
  requirePermission('product:create'),
  async (req, res) => {
    const body = parseOrThrow(productCreate, req.body);
    const who = requireAuth(req);
    res.status(201).json({ data: await catalog.createProduct(who, body) });
  },
);

catalogRouter.patch(
  '/products/:id',
  authenticate,
  requirePermission('product:update:own'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const body = parseOrThrow(productPatch, req.body);
    const who = requireAuth(req);
    res.json({ data: await catalog.updateProduct(who, id, body) });
  },
);

catalogRouter.delete(
  '/products/:id',
  authenticate,
  requirePermission('product:delete:own'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const who = requireAuth(req);
    res.json({ data: await catalog.deleteProduct(who, id) });
  },
);

catalogRouter.post(
  '/products/:id/images',
  authenticate,
  requirePermission('product:image:own'),
  uploadProductImages,
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const who = requireAuth(req);
    const files = Array.isArray(req.files) ? req.files : [];
    res.status(201).json({ data: await catalog.addProductImages(who, id, files) });
  },
);

catalogRouter.delete(
  '/products/:id/images/:imageId',
  authenticate,
  requirePermission('product:image:own'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const imageId = parseOrThrow(uuidParam, req.params.imageId);
    const who = requireAuth(req);
    res.json({ data: await catalog.deleteProductImage(who, id, imageId) });
  },
);

// ----- Reviews on a product -----

catalogRouter.get('/products/:id/reviews', async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const { page, limit } = parseOrThrow(pageQuery, req.query);
  const result = await listReviews(id, page, limit);
  res.json({ data: result.data, summary: result.summary, meta: result.meta });
});

catalogRouter.post(
  '/products/:id/reviews',
  authenticate,
  requirePermission('review:create'),
  async (req, res) => {
    const id = parseOrThrow(uuidParam, req.params.id);
    const body = parseOrThrow(reviewBody, req.body);
    const who = requireAuth(req);
    res.status(201).json({ data: await createReview(who.userId, id, body) });
  },
);
