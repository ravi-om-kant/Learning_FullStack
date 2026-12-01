import type { Permission, Role } from '../rbac/permissions.js';

/**
 * Extends Express' Request type so handlers get typed access to the authenticated principal.
 * Only the authenticate middleware sets `auth`, so protected handlers can rely on it.
 */
declare global {
  namespace Express {
    interface Request {
      /** Correlation id, also returned to the client as X-Request-Id. */
      id?: string;
      /** Set by the authenticate middleware on protected routes. */
      auth?: {
        userId: string;
        sessionId: string;
        role: Role;
        permissions: ReadonlySet<Permission>;
        /** True when the email or the phone number has been verified (checkout requires one of them). */
        contactVerified: boolean;
      };
    }
  }
}

export {};
