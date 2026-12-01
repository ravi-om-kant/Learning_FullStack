import type { RequestHandler } from 'express';
import { Errors } from '../lib/errors.js';
import type { Permission } from '../rbac/permissions.js';

/** Allows the request only if the caller holds ALL of the listed permissions. */
export function requirePermission(...required: Permission[]): RequestHandler {
  return (req, _res, next) => {
    const auth = req.auth;
    if (!auth) {
      return next(Errors.unauthenticated());
    }
    const allowed = required.every((permission) => auth.permissions.has(permission));
    if (!allowed) {
      return next(Errors.forbidden('Your role is not allowed to perform this action'));
    }
    return next();
  };
}

/** Checkout and other money-moving actions require a verified email or phone number. */
export const requireVerifiedContact: RequestHandler = (req, _res, next) => {
  if (!req.auth) {
    return next(Errors.unauthenticated());
  }
  if (!req.auth.contactVerified) {
    return next(Errors.forbidden('Verify your email or phone number before placing an order', 'CONTACT_NOT_VERIFIED'));
  }
  return next();
};
