import { hash, verify, type Options } from '@node-rs/argon2';

/**
 * Argon2id is the variant the package enum calls Algorithm.Argon2id (value 2).
 * The literal is used because the package declares the enum as `const enum`, which the isolatedModules setting forbids.
 */
const ARGON2ID = 2 as NonNullable<Options['algorithm']>;

/**
 * Password hashing with Argon2id, using the OWASP minimum configuration:
 * 19 MiB memory, 2 iterations, parallelism 1 (see the Password Storage Cheat Sheet).
 * Argon2id is memory-hard, so cracking hashes on GPUs or ASICs is expensive.
 */
const HASH_OPTIONS: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

export function hashPassword(password: string): Promise<string> {
  return hash(password, HASH_OPTIONS);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}

let timingHash: Promise<string> | undefined;

/**
 * Login for an unknown email still performs one full hash check.
 * Without this, a fast "no such user" reply would reveal which emails are registered (user enumeration by timing).
 */
export async function burnPasswordTime(password: string): Promise<void> {
  timingHash ??= hashPassword('timing-equalizer-not-a-real-password');
  await verifyPassword(await timingHash, password).catch(() => false);
}

/** Passwords that appear in every breach list. Short list for the demo. A real app would use a larger breached-password list. */
const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'iloveyou',
  'letmein123',
  'welcome123',
  'admin12345',
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase());
}
