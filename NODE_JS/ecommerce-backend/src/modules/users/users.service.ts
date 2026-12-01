import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { AppError, Errors } from '../../lib/errors.js';
import { invalidatePrincipal } from '../auth/principal.js';
import { detectImageKind, processImage } from '../files/images.js';
import { publicStorage, publicUrlFor } from '../files/storage.js';

/** Profile changes for the signed-in user. Email and phone changes need verification, so they are handled elsewhere. */

export async function updateProfile(userId: string, patch: { name?: string }) {
  const [updated] = await db
    .update(users)
    .set({ name: patch.name, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ id: users.id, name: users.name });
  if (!updated) throw Errors.notFound('Account not found');
  await invalidatePrincipal(userId);
  return updated;
}

export async function setAvatar(userId: string, file: Express.Multer.File) {
  if (!detectImageKind(file.buffer)) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only JPEG, PNG and WebP images are accepted');
  }
  const processed = await processImage(file.buffer).catch(() => {
    throw Errors.unprocessable('IMAGE_INVALID', 'The image could not be read');
  });

  const key = `avatars/${userId}/${randomUUID()}.webp`;
  await publicStorage.put(key, processed.main);
  await db.update(users).set({ avatarKey: key, updatedAt: new Date() }).where(eq(users.id, userId));
  return { avatarUrl: publicUrlFor(key) };
}
