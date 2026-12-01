/**
 * Role-based access control (RBAC).
 *
 * Roles are coarse (who you are). Permissions are fine-grained (what you may do).
 * A permission ending in ":own" also needs an ownership check inside the service layer,
 * because only the service knows which seller owns a product or which user owns an order.
 */

export const ROLES = ['CUSTOMER', 'SELLER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  // Shopper
  'catalog:read',
  'profile:read:own',
  'profile:write:own',
  'address:manage:own',
  'cart:manage:own',
  'wishlist:manage:own',
  'order:create',
  'order:read:own',
  'order:cancel:own',
  'invoice:read:own',
  'review:create',
  'review:delete:own',
  'coupon:validate',
  // Seller (own catalog only)
  'product:create',
  'product:update:own',
  'product:delete:own',
  'product:image:own',
  // Administrator (everything)
  'product:update:any',
  'product:delete:any',
  'product:image:any',
  'review:delete:any',
  'order:read:any',
  'invoice:read:any',
  'order:status:update',
  'order:refund',
  'category:manage',
  'coupon:manage',
  'user:read',
  'user:update',
  'audit:read',
  'stats:read',
  'outbox:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const CUSTOMER_PERMISSIONS: readonly Permission[] = [
  'catalog:read',
  'profile:read:own',
  'profile:write:own',
  'address:manage:own',
  'cart:manage:own',
  'wishlist:manage:own',
  'order:create',
  'order:read:own',
  'order:cancel:own',
  'invoice:read:own',
  'review:create',
  'review:delete:own',
  'coupon:validate',
];

const SELLER_PERMISSIONS: readonly Permission[] = [
  ...CUSTOMER_PERMISSIONS,
  'product:create',
  'product:update:own',
  'product:delete:own',
  'product:image:own',
];

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  CUSTOMER: new Set(CUSTOMER_PERMISSIONS),
  SELLER: new Set(SELLER_PERMISSIONS),
  ADMIN: new Set(PERMISSIONS),
};

export function permissionsFor(role: Role): ReadonlySet<Permission> {
  return ROLE_PERMISSIONS[role];
}
