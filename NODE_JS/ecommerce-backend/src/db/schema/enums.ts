import { pgEnum } from 'drizzle-orm/pg-core';

/** Enums are stored as PostgreSQL enum types, so an invalid value cannot be written even by a buggy query. */

export const userRole = pgEnum('user_role', ['CUSTOMER', 'SELLER', 'ADMIN']);
export const userStatus = pgEnum('user_status', ['ACTIVE', 'SUSPENDED']);
export const authTokenType = pgEnum('auth_token_type', ['EMAIL_VERIFY', 'PASSWORD_RESET']);
export const productStatus = pgEnum('product_status', ['DRAFT', 'PUBLISHED', 'ARCHIVED']);
export const couponKind = pgEnum('coupon_kind', ['PERCENT', 'FIXED']);
export const orderStatus = pgEnum('order_status', [
  'PENDING_PAYMENT',
  'PAID',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
]);
export const paymentStatus = pgEnum('payment_status', [
  'PENDING',
  'REQUIRES_ACTION',
  'SUCCEEDED',
  'FAILED',
  'REFUNDED',
  'CANCELED',
]);
export const outboxStatus = pgEnum('outbox_status', ['PENDING', 'SENT', 'FAILED']);
