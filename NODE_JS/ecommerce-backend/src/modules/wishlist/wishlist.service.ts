import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { categories, products, wishlistItems } from '../../db/schema/index.js';
import { Errors } from '../../lib/errors.js';
import { firstImageUrls } from '../catalog/catalog.service.js';

/** Wishlist: a saved list of products. Stored in PostgreSQL, because it is long-lived and personal. */

export async function listWishlist(userId: string) {
  const rows = await db
    .select({
      productId: products.id,
      name: products.name,
      slug: products.slug,
      priceCents: products.priceCents,
      stock: products.stock,
      categoryName: categories.name,
      addedAt: wishlistItems.createdAt,
    })
    .from(wishlistItems)
    .innerJoin(products, eq(products.id, wishlistItems.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(wishlistItems.userId, userId), eq(products.status, 'PUBLISHED'), isNull(products.deletedAt)))
    .orderBy(asc(wishlistItems.createdAt));

  const images = await firstImageUrls(rows.map((row) => row.productId));
  return rows.map((row) => ({
    productId: row.productId,
    name: row.name,
    slug: row.slug,
    priceCents: row.priceCents,
    inStock: row.stock > 0,
    category: row.categoryName,
    image: images.get(row.productId) ?? null,
    addedAt: row.addedAt,
  }));
}

export async function addToWishlist(userId: string, productId: string) {
  const [product] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.status, 'PUBLISHED'), isNull(products.deletedAt)))
    .limit(1);
  if (!product) throw Errors.notFound('Product not found');

  await db.insert(wishlistItems).values({ userId, productId }).onConflictDoNothing();
  return { productId, saved: true };
}

export async function removeFromWishlist(userId: string, productId: string) {
  await db
    .delete(wishlistItems)
    .where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.productId, productId)));
  return { productId, saved: false };
}
