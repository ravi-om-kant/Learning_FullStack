import type { Request } from 'express';
import { Errors } from './errors.js';

/** Returns the authenticated principal for a protected route. Throws 401 if the route forgot the authenticate middleware. */
export function requireAuth(req: Request) {
  if (!req.auth) {
    throw Errors.unauthenticated();
  }
  return req.auth;
}

/** Client context recorded on sessions (shown in the "active sessions" list). */
export function clientContext(req: Request) {
  return {
    ip: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300),
  };
}
