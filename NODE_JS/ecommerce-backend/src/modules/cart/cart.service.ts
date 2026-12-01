import { inArray } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { products } from '../../db/schema/index.js';
import { Errors } from '../../lib/errors.js';
import { calculatePricing } from '../../lib/money.js';
import { redis, redisRequired, rkey } from '../../redis/client.js';
import { firstImageUrls } from '../catalog/catalog.service.js';
import { eq } from 'drizzle-orm';

/**
 * The shopping cart lives in Redis as one hash per user: field = productId, value = quantity.
 *
 * Why Redis: carts change often, they can be thrown away safely, and reads must be fast.
 * Why prices are NOT stored here: a cart must never be a source of truth for money. Every read and every
 * checkout reloads the current price and stock from PostgreSQL.
 */

export const CART_LIMITS = { maxLines: 50, maxQuantityPerLine: 10 } as const;
const CART_TTL_SECONDS = 30 * 24 * 60 * 60;

export const cartKey = (userId: string) => rkey('cart', userId);

export async function readCartLines(userId: string): Promise<Map<string, number>> {
  const raw = (await redisRequired(
    () => redis.hgetall(cartKey(userId)),
    'The cart is temporarily unavailable',
  )) as unknown;

  // With automaticDeserialization: false, HGETALL replies with a flat array: [field, value, field, value, ...].
  // An empty or missing cart is an empty array.
  const lines = new Map<string, number>();
  if (Array.isArray(raw)) {
    for (let index = 0; index + 1 < raw.length; index += 2) {
      lines.set(String(raw[index]), Number(raw[index + 1]));
    }
  } else if (raw && typeof raw === 'object') {
    for (const [productId, quantity] of Object.entries(raw)) {
      lines.set(productId, Number(quantity));
    }
  }
  return lines;
}

async function loadSellable(productId: string) {
  const [product] = await db
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      priceCents: products.priceCents,
      stock: products.stock,
      status: products.status,
      deletedAt: products.deletedAt,
    })
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (!product || product.deletedAt !== null || product.status !== 'PUBLISHED') {
    throw Errors.notFound('This product is not available');
  }
  return product;
}

export async function addItem(userId: string, productId: string, quantity: number) {
  const product = await loadSellable(productId);
  const key = cartKey(userId);

  const lines = await readCartLines(userId);
  if (!lines.has(productId) && lines.size >= CART_LIMITS.maxLines) {
    throw Errors.unprocessable('CART_FULL', `A cart can hold at most ${CART_LIMITS.maxLines} different products`);
  }

  // HINCRBY is atomic in Redis. Two tabs adding at the same time cannot lose an update.
  const newQuantity = await redisRequired(() => redis.hincrby(key, productId, quantity), 'The cart is temporarily unavailable');
  if (newQuantity > CART_LIMITS.maxQuantityPerLine || newQuantity > product.stock) {
    await redisRequired(() => redis.hincrby(key, productId, -quantity), 'The cart is temporarily unavailable');
    if (newQuantity > product.stock) {
      throw Errors.conflict('Not enough stock for the requested quantity', 'INSUFFICIENT_STOCK', {
        productId,
        available: product.stock,
        requested: newQuantity,
      });
    }
    throw Errors.unprocessable('CART_LIMIT', `You can add at most ${CART_LIMITS.maxQuantityPerLine} units of one product`);
  }

  await redisRequired(() => redis.expire(key, CART_TTL_SECONDS), 'The cart is temporarily unavailable');
  return getCart(userId);
}

export async function setQuantity(userId: string, productId: string, quantity: number) {
  const key = cartKey(userId);
  if (quantity === 0) {
    await redisRequired(() => redis.hdel(key, productId), 'The cart is temporarily unavailable');
    return getCart(userId);
  }

  const product = await loadSellable(productId);
  if (quantity > CART_LIMITS.maxQuantityPerLine) {
    throw Errors.unprocessable('CART_LIMIT', `You can add at most ${CART_LIMITS.maxQuantityPerLine} units of one product`);
  }
  if (quantity > product.stock) {
    throw Errors.conflict('Not enough stock for the requested quantity', 'INSUFFICIENT_STOCK', {
      productId,
      available: product.stock,
      requested: quantity,
    });
  }

  const lines = await readCartLines(userId);
  if (!lines.has(productId) && lines.size >= CART_LIMITS.maxLines) {
    throw Errors.unprocessable('CART_FULL', `A cart can hold at most ${CART_LIMITS.maxLines} different products`);
  }

  await redisRequired(() => redis.hset(key, { [productId]: String(quantity) }), 'The cart is temporarily unavailable');
  await redisRequired(() => redis.expire(key, CART_TTL_SECONDS), 'The cart is temporarily unavailable');
  return getCart(userId);
}

export async function removeItem(userId: string, productId: string) {
  await redisRequired(() => redis.hdel(cartKey(userId), productId), 'The cart is temporarily unavailable');
  return getCart(userId);
}

export async function clearCart(userId: string): Promise<void> {
  await redisRequired(() => redis.del(cartKey(userId)), 'The cart is temporarily unavailable');
}

/** Cart view with current prices, stock and availability. Unavailable products are shown, not silently dropped. */
export async function getCart(userId: string) {
  const lines = await readCartLines(userId);
  if (lines.size === 0) {
    return { items: [], itemCount: 0, subtotalCents: 0, currency: env.CURRENCY, estimate: calculatePricing(0, 0) };
  }

  const productIds = [...lines.keys()];
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      priceCents: products.priceCents,
      stock: products.stock,
      status: products.status,
      deletedAt: products.deletedAt,
    })
    .from(products)
    .where(inArray(products.id, productIds));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const images = await firstImageUrls(productIds);

  let subtotalCents = 0;
  let itemCount = 0;
  const items = productIds.map((productId) => {
    const quantity = lines.get(productId) ?? 0;
    const product = byId.get(productId);
    const available = product !== undefined && product.status === 'PUBLISHED' && product.deletedAt === null;
    if (!product || !available) {
      return {
        productId,
        name: product?.name ?? 'Unavailable product',
        slug: product?.slug ?? null,
        quantity,
        unitPriceCents: null,
        lineTotalCents: 0,
        image: images.get(productId) ?? null,
        available: false,
        inStock: false,
      };
    }
    const lineTotalCents = product.priceCents * quantity;
    subtotalCents += lineTotalCents;
    itemCount += quantity;
    return {
      productId,
      name: product.name,
      slug: product.slug,
      quantity,
      unitPriceCents: product.priceCents,
      lineTotalCents,
      image: images.get(productId) ?? null,
      available: true,
      inStock: product.stock >= quantity,
    };
  });

  return {
    items,
    itemCount,
    subtotalCents,
    currency: env.CURRENCY,
    estimate: calculatePricing(subtotalCents, 0),
  };
}
