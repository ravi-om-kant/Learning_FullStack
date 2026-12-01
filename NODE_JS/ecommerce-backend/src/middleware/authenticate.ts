import type { RequestHandler } from 'express';
import { Errors } from '../lib/errors.js';
import { loadPrincipal } from '../modules/auth/principal.js';
import { isSessionRevoked } from '../modules/auth/revocation.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import { permissionsFor } from '../rbac/permissions.js';

/**
 * Authentication for protected routes.
 *  1. Verify the access JWT (signature, algorithm, issuer, audience, expiry).
 *  2. Check the session has not been revoked (logout, password change, admin action).
 *  3. Load the current role and account status. This is cached in Redis for 60 seconds, so a
 *     suspended or demoted account loses access within a minute at most, and the cache is cleared on change.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.header('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match?.[1]) {
    throw Errors.unauthenticated();
  }

  const claims = verifyAccessToken(match[1]);

  if (await isSessionRevoked(claims.sessionId)) {
    throw Errors.unauthenticated('This session has been signed out', 'SESSION_REVOKED');
  }

  const principal = await loadPrincipal(claims.userId);
  if (!principal) {
    throw Errors.unauthenticated('This account no longer exists', 'ACCOUNT_NOT_FOUND');
  }
  if (principal.status !== 'ACTIVE') {
    throw Errors.forbidden('This account has been suspended', 'ACCOUNT_SUSPENDED');
  }

  req.auth = {
    userId: principal.id,
    sessionId: claims.sessionId,
    role: principal.role,
    permissions: permissionsFor(principal.role),
    contactVerified: principal.emailVerified || principal.phoneVerified,
  };
  next();
};
