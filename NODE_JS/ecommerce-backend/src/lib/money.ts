import { env } from '../config/env.js';

/**
 * Money rules. All amounts are integers in minor units (cents).
 * Floating-point numbers are never used for money, so 0.1 + 0.2 style errors cannot happen.
 */

export interface CouponTerms {
  kind: 'PERCENT' | 'FIXED';
  value: number;
}

export interface PricingBreakdown {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  shippingCents: number;
  totalCents: number;
}

export function formatMoney(cents: number, currency: string = env.CURRENCY): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}

/** Percent coupons round down (customers never pay less than the exact percentage). Fixed coupons cannot exceed the subtotal. */
export function calculateDiscount(subtotalCents: number, coupon: CouponTerms): number {
  if (coupon.kind === 'PERCENT') {
    return Math.min(subtotalCents, Math.floor((subtotalCents * coupon.value) / 100));
  }
  return Math.min(subtotalCents, coupon.value);
}

/** Tax on the discounted amount, rounded half up. Shipping is free at or above the threshold. */
export function calculatePricing(subtotalCents: number, discountCents: number): PricingBreakdown {
  const taxableCents = subtotalCents - discountCents;
  const taxCents = Math.round((taxableCents * env.TAX_RATE_BPS) / 10_000);
  const shippingCents = taxableCents >= env.FREE_SHIPPING_THRESHOLD_CENTS ? 0 : env.SHIPPING_FEE_CENTS;
  return {
    subtotalCents,
    discountCents,
    taxCents,
    shippingCents,
    totalCents: taxableCents + taxCents + shippingCents,
  };
}
