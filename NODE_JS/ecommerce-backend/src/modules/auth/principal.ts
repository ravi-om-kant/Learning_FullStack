import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { cacheAside, deleteKeys } from '../../redis/cache.js';
import { rkey } from '../../redis/client.js';
import type { Role } from '../../rbac/permissions.js';

/** What the authorization layer needs to know about an account, cached for 60 seconds. */
export interface Principal {
  id: string;
  name: string;
  role: Role;
  status: 'ACTIVE' | 'SUSPENDED';
  emailVerified: boolean;
  phoneVerified: boolean;
}

const PRINCIPAL_TTL_SECONDS = 60;

export function principalCacheKey(userId: string): string {
  return rkey('cache', 'principal', userId);
}

export async function loadPrincipal(userId: string): Promise<Principal | null> {
  return cacheAside(principalCacheKey(userId), PRINCIPAL_TTL_SECONDS, async () => {
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        status: users.status,
        emailVerifiedAt: users.emailVerifiedAt,
        phoneVerifiedAt: users.phoneVerifiedAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.status,
      emailVerified: row.emailVerifiedAt !== null,
      phoneVerified: row.phoneVerifiedAt !== null,
    };
  });
}

/** Call after any change to role, status or verification, so the next request sees the new state at once. */
export async function invalidatePrincipal(userId: string): Promise<void> {
  await deleteKeys(principalCacheKey(userId));
}
