import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { orderItems, orders, products, reviews, users } from '../../db/schema/index.js';
import { Errors, isUniqueViolation } from '../../lib/errors.js';
import { pageMeta } from '../../lib/validation.js';
import { bumpCatalogVersion, deleteKeys } from '../../redis/cache.js';
import type { Permission } from '../../rbac/permissions.js';
import { productCacheKey, ratingSummary } from '../catalog/catalog.service.js';

/**
 * Reviews. Only customers with a paid order for the product can review it (verified purchase).
 * Each product's rating totals are kept as sum and count, updated in the same transaction as the review,
 * so the average is always consistent and never needs a full scan of the reviews table.
 */

/** Shows "Ravi K." instead of the full name, to protect reviewers' privacy. */
function displayName(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0] ?? 'Customer';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

export async function listReviews(productId: string, page: number, limit: number) {
  const [product] = await db
    .select({ id: products.id, ratingSum: products.ratingSum, ratingCount: products.ratingCount })
    .from(products)
    .where(and(eq(products.id, productId), isNull(products.deletedAt)))
    .limit(1);
  if (!product) throw Errors.notFound('Product not found');

  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(reviews).where(eq(reviews.productId, productId));
  const rows = await db
    .select({
      id: reviews.id,
      rating: reviews.rating,
      title: reviews.title,
      body: reviews.body,
      createdAt: reviews.createdAt,
      authorName: users.name,
    })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.userId))
    .where(eq(reviews.productId, productId))
    .orderBy(desc(reviews.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);

  return {
    data: rows.map((row) => ({
      id: row.id,
      rating: row.rating,
      title: row.title,
      body: row.body,
      createdAt: row.createdAt,
      author: displayName(row.authorName),
    })),
    summary: ratingSummary(product.ratingSum, product.ratingCount),
    meta: pageMeta(page, limit, total),
  };
}

export async function createReview(userId: string, productId: string, input: { rating: number; title?: string | null; body: string }) {
  const [purchase] = await db
    .select({ orderId: orders.id })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        eq(orderItems.productId, productId),
        eq(orders.userId, userId),
        sql`${orders.status} IN ('PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED')`,
      ),
    )
    .limit(1);
  if (!purchase) {
    throw Errors.forbidden('Only customers who bought this product can review it', 'NOT_VERIFIED_PURCHASE');
  }

  const [product] = await db
    .select({ slug: products.slug })
    .from(products)
    .where(and(eq(products.id, productId), isNull(products.deletedAt)))
    .limit(1);
  if (!product) throw Errors.notFound('Product not found');

  const created = await db.transaction(async (tx) => {
    let review;
    try {
      [review] = await tx
        .insert(reviews)
        .values({ productId, userId, rating: input.rating, title: input.title ?? null, body: input.body })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw Errors.conflict('You have already reviewed this product', 'ALREADY_REVIEWED');
      }
      throw error;
    }
    await tx
      .update(products)
      .set({
        ratingSum: sql`${products.ratingSum} + ${input.rating}`,
        ratingCount: sql`${products.ratingCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
    return review;
  });

  await deleteKeys(productCacheKey(product.slug));
  await bumpCatalogVersion();
  return created;
}

export async function deleteReview(actor: { userId: string; permissions: ReadonlySet<Permission> }, reviewId: string) {
  const [review] = await db.select().from(reviews).where(eq(reviews.id, reviewId)).limit(1);
  if (!review) throw Errors.notFound('Review not found');
  if (review.userId !== actor.userId && !actor.permissions.has('review:delete:any')) {
    throw Errors.forbidden('You can only delete your own reviews');
  }

  const [product] = await db.select({ slug: products.slug }).from(products).where(eq(products.id, review.productId)).limit(1);

  await db.transaction(async (tx) => {
    await tx.delete(reviews).where(eq(reviews.id, reviewId));
    await tx
      .update(products)
      .set({
        ratingSum: sql`GREATEST(${products.ratingSum} - ${review.rating}, 0)`,
        ratingCount: sql`GREATEST(${products.ratingCount} - 1, 0)`,
        updatedAt: new Date(),
      })
      .where(eq(products.id, review.productId));
  });

  if (product) await deleteKeys(productCacheKey(product.slug));
  await bumpCatalogVersion();
  return { id: reviewId, deleted: true };
}
