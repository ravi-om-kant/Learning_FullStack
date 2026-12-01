import { and, count, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { db, type Database, type Transaction } from '../../db/client.js';
import { couponRedemptions, coupons } from '../../db/schema/index.js';
import { Errors, isUniqueViolation } from '../../lib/errors.js';
import { calculateDiscount, formatMoney } from '../../lib/money.js';
import { pageMeta } from '../../lib/validation.js';

/**
 * Coupons. Three rules are enforced by the database, not only by code:
 *  - a code is unique (stored uppercase, so lookups ignore case),
 *  - each customer can redeem a coupon once (unique index on coupon_id + user_id),
 *  - the total redemption cap is checked in the same UPDATE that increments the counter.
 */

export type Coupon = typeof coupons.$inferSelect;

/** Loads a coupon and checks that it can be used right now. Works with the database or inside a transaction. */
export async function findUsableCoupon(executor: Pick<Database, 'select'>, code: string, subtotalCents: number): Promise<Coupon> {
  const [coupon] = await executor
    .select()
    .from(coupons)
    .where(eq(coupons.code, code.trim().toUpperCase()))
    .limit(1);

  const now = new Date();
  if (!coupon || !coupon.active || coupon.startsAt > now || (coupon.expiresAt !== null && coupon.expiresAt <= now)) {
    throw Errors.unprocessable('INVALID_COUPON', 'This coupon code is not valid right now');
  }
  if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) {
    throw Errors.unprocessable('COUPON_EXHAUSTED', 'This coupon has been fully used');
  }
  if (subtotalCents < coupon.minSubtotalCents) {
    throw Errors.unprocessable('COUPON_MIN_SUBTOTAL', `Spend at least ${formatMoney(coupon.minSubtotalCents)} to use this coupon`);
  }
  return coupon;
}

export async function previewCoupon(userId: string, code: string, subtotalCents: number) {
  const coupon = await findUsableCoupon(db, code, subtotalCents);
  const [used] = await db
    .select({ id: couponRedemptions.id })
    .from(couponRedemptions)
    .where(and(eq(couponRedemptions.couponId, coupon.id), eq(couponRedemptions.userId, userId)))
    .limit(1);
  if (used) {
    throw Errors.unprocessable('COUPON_ALREADY_USED', 'You have already used this coupon');
  }
  return {
    code: coupon.code,
    kind: coupon.kind,
    value: coupon.value,
    discountCents: calculateDiscount(subtotalCents, coupon),
    minSubtotalCents: coupon.minSubtotalCents,
    expiresAt: coupon.expiresAt,
  };
}

/** Records a redemption inside the checkout transaction. Any violation rolls back the whole order. */
export async function recordRedemption(tx: Transaction, coupon: Coupon, userId: string, orderId: string): Promise<void> {
  try {
    await tx.insert(couponRedemptions).values({ couponId: coupon.id, userId, orderId });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw Errors.unprocessable('COUPON_ALREADY_USED', 'You have already used this coupon');
    }
    throw error;
  }

  const updated = await tx
    .update(coupons)
    .set({ redeemedCount: sql`${coupons.redeemedCount} + 1`, updatedAt: new Date() })
    .where(and(eq(coupons.id, coupon.id), or(isNull(coupons.maxRedemptions), lt(coupons.redeemedCount, coupons.maxRedemptions))))
    .returning({ id: coupons.id });
  if (updated.length === 0) {
    throw Errors.unprocessable('COUPON_EXHAUSTED', 'This coupon has been fully used');
  }
}

/** Gives the coupon back when an order is cancelled before shipping, so the customer or the cap is not penalised. */
export async function releaseRedemption(tx: Transaction, orderId: string): Promise<void> {
  const [row] = await tx.select().from(couponRedemptions).where(eq(couponRedemptions.orderId, orderId)).limit(1);
  if (!row) return;
  await tx.delete(couponRedemptions).where(eq(couponRedemptions.id, row.id));
  await tx
    .update(coupons)
    .set({ redeemedCount: sql`GREATEST(${coupons.redeemedCount} - 1, 0)` })
    .where(eq(coupons.id, row.couponId));
}

// ---------- Admin management ----------

export async function listCoupons(page: number, limit: number) {
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(coupons);
  const rows = await db
    .select()
    .from(coupons)
    .orderBy(desc(coupons.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
  return { data: rows, meta: pageMeta(page, limit, total) };
}

export interface CouponInput {
  code: string;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  minSubtotalCents?: number;
  maxRedemptions?: number | null;
  startsAt?: Date;
  expiresAt?: Date | null;
  active?: boolean;
}

export async function createCoupon(input: CouponInput) {
  try {
    const [created] = await db
      .insert(coupons)
      .values({
        code: input.code.trim().toUpperCase(),
        kind: input.kind,
        value: input.value,
        minSubtotalCents: input.minSubtotalCents ?? 0,
        maxRedemptions: input.maxRedemptions ?? null,
        startsAt: input.startsAt ?? new Date(),
        expiresAt: input.expiresAt ?? null,
        active: input.active ?? true,
      })
      .returning();
    return created;
  } catch (error) {
    if (isUniqueViolation(error)) throw Errors.conflict('This coupon code already exists', 'COUPON_CODE_TAKEN');
    throw error;
  }
}

export async function updateCoupon(couponId: string, patch: Partial<CouponInput>) {
  const [updated] = await db
    .update(coupons)
    .set({
      kind: patch.kind,
      value: patch.value,
      minSubtotalCents: patch.minSubtotalCents,
      maxRedemptions: patch.maxRedemptions,
      startsAt: patch.startsAt,
      expiresAt: patch.expiresAt,
      active: patch.active,
      updatedAt: new Date(),
    })
    .where(eq(coupons.id, couponId))
    .returning();
  if (!updated) throw Errors.notFound('Coupon not found');
  return updated;
}

/** A coupon that was already used cannot be deleted (history must stay intact), so it is deactivated instead. */
export async function deleteCoupon(couponId: string) {
  const [used] = await db
    .select({ id: couponRedemptions.id })
    .from(couponRedemptions)
    .where(eq(couponRedemptions.couponId, couponId))
    .limit(1);
  if (used) {
    await db.update(coupons).set({ active: false, updatedAt: new Date() }).where(eq(coupons.id, couponId));
    return { id: couponId, deactivated: true };
  }
  const [deleted] = await db.delete(coupons).where(eq(coupons.id, couponId)).returning({ id: coupons.id });
  if (!deleted) throw Errors.notFound('Coupon not found');
  return { id: couponId, deleted: true };
}
