import { and, asc, count, desc, eq, ne } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { addresses } from '../../db/schema/index.js';
import { Errors } from '../../lib/errors.js';

/**
 * Saved addresses. Each user has at most one default address (enforced by a partial unique index).
 * An order copies the address it ships to, so editing an address later never changes a past order.
 */

const MAX_ADDRESSES = 10;

export interface AddressInput {
  label?: string;
  fullName: string;
  phone: string;
  line1: string;
  line2?: string | null;
  city: string;
  state?: string | null;
  postalCode: string;
  country: string;
  isDefault?: boolean;
}

async function ownAddress(userId: string, addressId: string) {
  const [row] = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.id, addressId), eq(addresses.userId, userId)))
    .limit(1);
  if (!row) throw Errors.notFound('Address not found');
  return row;
}

export async function listAddresses(userId: string) {
  return db
    .select()
    .from(addresses)
    .where(eq(addresses.userId, userId))
    .orderBy(desc(addresses.isDefault), asc(addresses.createdAt));
}

export async function createAddress(userId: string, input: AddressInput) {
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(addresses).where(eq(addresses.userId, userId));
  if (total >= MAX_ADDRESSES) {
    throw Errors.unprocessable('ADDRESS_LIMIT', `You can save at most ${MAX_ADDRESSES} addresses`);
  }
  const makeDefault = input.isDefault === true || total === 0;

  return db.transaction(async (tx) => {
    if (makeDefault) {
      await tx
        .update(addresses)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
    }
    const [created] = await tx
      .insert(addresses)
      .values({ ...input, label: input.label ?? 'Home', userId, isDefault: makeDefault, line2: input.line2 ?? null, state: input.state ?? null })
      .returning();
    return created;
  });
}

export async function updateAddress(userId: string, addressId: string, patch: Partial<AddressInput>) {
  await ownAddress(userId, addressId);
  return db.transaction(async (tx) => {
    if (patch.isDefault === true) {
      await tx
        .update(addresses)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true), ne(addresses.id, addressId)));
    }
    const [updated] = await tx
      .update(addresses)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(addresses.id, addressId))
      .returning();
    return updated;
  });
}

export async function deleteAddress(userId: string, addressId: string) {
  const address = await ownAddress(userId, addressId);
  await db.transaction(async (tx) => {
    await tx.delete(addresses).where(eq(addresses.id, addressId));
    if (address.isDefault) {
      // Promote the most recent remaining address, so the user always keeps a default when one exists.
      const [next] = await tx
        .select({ id: addresses.id })
        .from(addresses)
        .where(eq(addresses.userId, userId))
        .orderBy(desc(addresses.createdAt))
        .limit(1);
      if (next) {
        await tx.update(addresses).set({ isDefault: true, updatedAt: new Date() }).where(eq(addresses.id, next.id));
      }
    }
  });
  return { id: addressId, deleted: true };
}

export async function setDefaultAddress(userId: string, addressId: string) {
  return updateAddress(userId, addressId, { isDefault: true });
}
