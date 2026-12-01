import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { categories, productImages, products, users } from '../../db/schema/index.js';
import { sha256 } from '../../lib/crypto.js';
import { AppError, Errors, isUniqueViolation } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { randomCode, slugify } from '../../lib/ids.js';
import { pageMeta } from '../../lib/validation.js';
import { bumpCatalogVersion, cacheAside, deleteKeys, getCatalogVersion } from '../../redis/cache.js';
import { rkey } from '../../redis/client.js';
import type { Permission } from '../../rbac/permissions.js';
import { detectImageKind, processImage } from '../files/images.js';
import { publicStorage, publicUrlFor } from '../files/storage.js';

/**
 * Catalog: categories, products, product images and the public product queries.
 *
 * Caching rules:
 *  - Product lists are keyed by the catalog version, so any write invalidates all lists at once.
 *  - A product detail page is cached by slug for 5 minutes and deleted explicitly on change.
 *  - A missing product is never cached (the loader throws, and cacheAside does not store the error).
 */

export interface Actor {
  userId: string;
  permissions: ReadonlySet<Permission>;
}

const LIST_TTL_SECONDS = 60;
const DETAIL_TTL_SECONDS = 300;
const MAX_IMAGES_PER_PRODUCT = 10;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

export function ratingSummary(sum: number, count: number) {
  return { average: count > 0 ? Math.round((sum / count) * 10) / 10 : null, count };
}

/** Ownership rule: admins may act on any product, sellers only on products they own. */
export function canManageProduct(actor: Actor, sellerId: string, scope: 'update' | 'delete' | 'image'): boolean {
  const anyPermission = `product:${scope}:any` as Permission;
  const ownPermission = `product:${scope}:own` as Permission;
  if (actor.permissions.has(anyPermission)) return true;
  return actor.permissions.has(ownPermission) && actor.userId === sellerId;
}

export function productCacheKey(slug: string): string {
  return rkey('cache', 'product', slug);
}

// ---------- Images ----------

export async function firstImageUrls(productIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (productIds.length === 0) return map;
  const rows = await db
    .select({ productId: productImages.productId, storageKey: productImages.storageKey })
    .from(productImages)
    .where(inArray(productImages.productId, productIds))
    .orderBy(asc(productImages.position));
  for (const row of rows) {
    if (!map.has(row.productId)) map.set(row.productId, publicUrlFor(row.storageKey));
  }
  return map;
}

function imageDto(row: { id: string; storageKey: string; thumbKey: string | null; position: number }) {
  return {
    id: row.id,
    url: publicUrlFor(row.storageKey),
    thumbUrl: row.thumbKey ? publicUrlFor(row.thumbKey) : null,
    position: row.position,
  };
}

// ---------- Public queries ----------

export interface ProductListQuery {
  q?: string | undefined;
  category?: string | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  sort: 'newest' | 'price_asc' | 'price_desc' | 'rating';
  page: number;
  limit: number;
}

export async function listProducts(query: ProductListQuery) {
  const version = await getCatalogVersion();
  const cacheKey = rkey('cache', 'products', 'list', version, sha256(JSON.stringify(query)).slice(0, 40));

  return cacheAside(cacheKey, LIST_TTL_SECONDS, async () => {
    const conditions: (SQL | undefined)[] = [eq(products.status, 'PUBLISHED'), isNull(products.deletedAt)];

    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;
      conditions.push(or(ilike(products.name, pattern), ilike(products.description, pattern)));
    }
    if (query.category) {
      const [category] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, query.category))
        .limit(1);
      if (!category) {
        return { data: [], meta: pageMeta(query.page, query.limit, 0) };
      }
      conditions.push(eq(products.categoryId, category.id));
    }
    if (query.minPrice !== undefined) conditions.push(gte(products.priceCents, query.minPrice));
    if (query.maxPrice !== undefined) conditions.push(lte(products.priceCents, query.maxPrice));
    const where = and(...conditions);

    const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(products).where(where);

    const ordering: SQL[] = (() => {
      switch (query.sort) {
        case 'price_asc':
          return [asc(products.priceCents)];
        case 'price_desc':
          return [desc(products.priceCents)];
        case 'rating':
          return [
            sql`CASE WHEN ${products.ratingCount} = 0 THEN 0 ELSE ${products.ratingSum}::float / ${products.ratingCount} END DESC`,
            desc(products.createdAt),
          ];
        default:
          return [desc(products.createdAt)];
      }
    })();

    const rows = await db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        priceCents: products.priceCents,
        compareAtCents: products.compareAtCents,
        stock: products.stock,
        ratingSum: products.ratingSum,
        ratingCount: products.ratingCount,
        categoryName: categories.name,
        categorySlug: categories.slug,
      })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(where)
      .orderBy(...ordering)
      .limit(query.limit)
      .offset((query.page - 1) * query.limit);

    const images = await firstImageUrls(rows.map((row) => row.id));
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        priceCents: row.priceCents,
        compareAtCents: row.compareAtCents,
        currency: env.CURRENCY,
        inStock: row.stock > 0,
        rating: ratingSummary(row.ratingSum, row.ratingCount),
        category: row.categoryName && row.categorySlug ? { name: row.categoryName, slug: row.categorySlug } : null,
        image: images.get(row.id) ?? null,
      })),
      meta: pageMeta(query.page, query.limit, total),
    };
  });
}

export async function getPublishedProductBySlug(slug: string) {
  return cacheAside(productCacheKey(slug), DETAIL_TTL_SECONDS, async () => {
    const [row] = await db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        sku: products.sku,
        description: products.description,
        priceCents: products.priceCents,
        compareAtCents: products.compareAtCents,
        stock: products.stock,
        ratingSum: products.ratingSum,
        ratingCount: products.ratingCount,
        categoryId: categories.id,
        categoryName: categories.name,
        categorySlug: categories.slug,
        sellerName: users.name,
      })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(users, eq(users.id, products.sellerId))
      .where(and(eq(products.slug, slug), eq(products.status, 'PUBLISHED'), isNull(products.deletedAt)))
      .limit(1);

    // Throwing here (instead of returning null) stops cacheAside from caching a "not found".
    if (!row) throw Errors.notFound('Product not found');

    const images = await db
      .select()
      .from(productImages)
      .where(eq(productImages.productId, row.id))
      .orderBy(asc(productImages.position));

    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      sku: row.sku,
      description: row.description,
      priceCents: row.priceCents,
      compareAtCents: row.compareAtCents,
      currency: env.CURRENCY,
      inStock: row.stock > 0,
      rating: ratingSummary(row.ratingSum, row.ratingCount),
      category: row.categoryId ? { id: row.categoryId, name: row.categoryName, slug: row.categorySlug } : null,
      seller: { name: row.sellerName ?? 'ShopWave seller' },
      images: images.map(imageDto),
    };
  });
}

/** Products owned by the caller (drafts included). Used by sellers in their dashboard. */
export async function listManagedProducts(actor: Actor) {
  const where = actor.permissions.has('product:update:any') ? isNull(products.deletedAt) : and(eq(products.sellerId, actor.userId), isNull(products.deletedAt));
  return db
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      sku: products.sku,
      priceCents: products.priceCents,
      stock: products.stock,
      status: products.status,
      updatedAt: products.updatedAt,
    })
    .from(products)
    .where(where)
    .orderBy(desc(products.updatedAt))
    .limit(200);
}

// ---------- Product writes ----------

export interface ProductWriteInput {
  name?: string;
  description?: string;
  sku?: string;
  categoryId?: string;
  priceCents?: number;
  compareAtCents?: number | null;
  stock?: number;
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
}

async function assertCategoryExists(categoryId: string): Promise<void> {
  const [category] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).limit(1);
  if (!category) throw Errors.unprocessable('CATEGORY_NOT_FOUND', 'The selected category does not exist');
}

async function loadOwnedProduct(productId: string) {
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), isNull(products.deletedAt)))
    .limit(1);
  if (!product) throw Errors.notFound('Product not found');
  return product;
}

async function invalidateProductCaches(slugs: string[]): Promise<void> {
  await deleteKeys(...slugs.map(productCacheKey));
  await bumpCatalogVersion();
}

export async function createProduct(actor: Actor, input: Required<Pick<ProductWriteInput, 'name' | 'sku' | 'categoryId' | 'priceCents'>> & ProductWriteInput) {
  await assertCategoryExists(input.categoryId);
  // A random suffix makes slugs unique without a lookup. The name stays readable in the URL.
  const slug = `${slugify(input.name)}-${randomCode(5).toLowerCase()}`;
  try {
    const [created] = await db
      .insert(products)
      .values({
        sellerId: actor.userId,
        categoryId: input.categoryId,
        name: input.name,
        slug,
        sku: input.sku,
        description: input.description ?? '',
        priceCents: input.priceCents,
        compareAtCents: input.compareAtCents ?? null,
        stock: input.stock ?? 0,
        status: input.status ?? 'DRAFT',
      })
      .returning({ id: products.id, slug: products.slug });
    if (!created) throw new Error('product insert returned no row');
    await bumpCatalogVersion();
    return { id: created.id, slug: created.slug };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw Errors.conflict('A product with this SKU already exists', 'SKU_TAKEN');
    }
    throw error;
  }
}

export async function updateProduct(actor: Actor, productId: string, patch: ProductWriteInput) {
  const product = await loadOwnedProduct(productId);
  if (!canManageProduct(actor, product.sellerId, 'update')) {
    throw Errors.forbidden('You can only change your own products');
  }
  if (patch.categoryId) await assertCategoryExists(patch.categoryId);

  try {
    await db
      .update(products)
      .set({
        name: patch.name,
        description: patch.description,
        sku: patch.sku,
        categoryId: patch.categoryId,
        priceCents: patch.priceCents,
        compareAtCents: patch.compareAtCents,
        stock: patch.stock,
        status: patch.status,
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw Errors.conflict('A product with this SKU already exists', 'SKU_TAKEN');
    }
    throw error;
  }

  await invalidateProductCaches([product.slug]);
  return { id: productId, updated: true };
}

/** Soft delete: the row stays for order history, but the product disappears from the storefront and carts. */
export async function deleteProduct(actor: Actor, productId: string) {
  const product = await loadOwnedProduct(productId);
  if (!canManageProduct(actor, product.sellerId, 'delete')) {
    throw Errors.forbidden('You can only delete your own products');
  }
  await db
    .update(products)
    .set({ deletedAt: new Date(), status: 'ARCHIVED', updatedAt: new Date() })
    .where(eq(products.id, productId));
  await invalidateProductCaches([product.slug]);
  return { id: productId, deleted: true };
}

// ---------- Images ----------

export async function addProductImages(actor: Actor, productId: string, files: Express.Multer.File[]) {
  const product = await loadOwnedProduct(productId);
  if (!canManageProduct(actor, product.sellerId, 'image')) {
    throw Errors.forbidden('You can only add images to your own products');
  }
  if (files.length === 0) {
    throw Errors.badRequest('Attach at least one image in the "images" field');
  }

  const [{ existing } = { existing: 0 }] = await db
    .select({ existing: count() })
    .from(productImages)
    .where(eq(productImages.productId, productId));
  if (existing + files.length > MAX_IMAGES_PER_PRODUCT) {
    throw Errors.unprocessable('IMAGE_LIMIT', `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`);
  }

  // Validate and process every file before anything is written, so a bad file leaves no partial state behind.
  const prepared = [];
  for (const file of files) {
    const kind = detectImageKind(file.buffer);
    if (!kind) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only JPEG, PNG and WebP images are accepted');
    }
    try {
      prepared.push(await processImage(file.buffer));
    } catch (error) {
      logger.warn({ err: error }, 'image processing failed');
      throw Errors.unprocessable('IMAGE_INVALID', 'One of the images could not be read');
    }
  }

  const rows = [];
  for (let index = 0; index < prepared.length; index += 1) {
    const image = prepared[index];
    if (!image) continue;
    const id = randomUUID();
    const storageKey = `products/${productId}/${id}.webp`;
    const thumbKey = `products/${productId}/${id}-thumb.webp`;
    await publicStorage.put(storageKey, image.main);
    await publicStorage.put(thumbKey, image.thumb);
    rows.push({
      id,
      productId,
      storageKey,
      thumbKey,
      mimeType: 'image/webp',
      sizeBytes: image.main.length,
      position: existing + index,
    });
  }

  await db.insert(productImages).values(rows);
  await invalidateProductCaches([product.slug]);
  return rows.map((row) => imageDto({ ...row, thumbKey: row.thumbKey }));
}

export async function deleteProductImage(actor: Actor, productId: string, imageId: string) {
  const product = await loadOwnedProduct(productId);
  if (!canManageProduct(actor, product.sellerId, 'image')) {
    throw Errors.forbidden('You can only change images of your own products');
  }
  const [image] = await db
    .delete(productImages)
    .where(and(eq(productImages.id, imageId), eq(productImages.productId, productId)))
    .returning();
  if (!image) throw Errors.notFound('Image not found');

  // Remove the files after the row is gone. A leftover file is harmless. A row pointing to a missing file is not.
  await publicStorage.remove(image.storageKey).catch(() => undefined);
  if (image.thumbKey) await publicStorage.remove(image.thumbKey).catch(() => undefined);
  await invalidateProductCaches([product.slug]);
  return { id: imageId, deleted: true };
}

// ---------- Categories ----------

export async function listCategories() {
  return cacheAside(rkey('cache', 'categories'), 300, () =>
    db
      .select({ id: categories.id, name: categories.name, slug: categories.slug, parentId: categories.parentId })
      .from(categories)
      .orderBy(asc(categories.name)),
  );
}

export async function createCategory(name: string, parentId: string | null) {
  if (parentId) await assertCategoryExists(parentId);
  const slug = `${slugify(name)}-${randomCode(3).toLowerCase()}`;
  try {
    const [created] = await db.insert(categories).values({ name, slug, parentId }).returning();
    await deleteKeys(rkey('cache', 'categories'));
    await bumpCatalogVersion();
    return created;
  } catch (error) {
    if (isUniqueViolation(error)) throw Errors.conflict('This category already exists', 'CATEGORY_TAKEN');
    throw error;
  }
}

export async function updateCategory(categoryId: string, patch: { name?: string; parentId?: string | null }) {
  if (patch.parentId) {
    if (patch.parentId === categoryId) throw Errors.unprocessable('CATEGORY_CYCLE', 'A category cannot be its own parent');
    await assertCategoryExists(patch.parentId);
  }
  const [updated] = await db
    .update(categories)
    .set({ name: patch.name, parentId: patch.parentId, updatedAt: new Date() })
    .where(eq(categories.id, categoryId))
    .returning();
  if (!updated) throw Errors.notFound('Category not found');
  await deleteKeys(rkey('cache', 'categories'));
  await bumpCatalogVersion();
  return updated;
}

export async function deleteCategory(categoryId: string) {
  const [inUse] = await db
    .select({ total: count() })
    .from(products)
    .where(eq(products.categoryId, categoryId));
  if (inUse && inUse.total > 0) {
    throw Errors.conflict('This category still has products. Move them first.', 'CATEGORY_IN_USE');
  }
  const [deleted] = await db.delete(categories).where(eq(categories.id, categoryId)).returning({ id: categories.id });
  if (!deleted) throw Errors.notFound('Category not found');
  await deleteKeys(rkey('cache', 'categories'));
  await bumpCatalogVersion();
  return { id: categoryId, deleted: true };
}
