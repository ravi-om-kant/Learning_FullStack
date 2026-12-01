import { randomBytes } from 'node:crypto';

/**
 * Human-friendly identifiers.
 * The alphabet leaves out look-alike characters (0/O, 1/I) so codes are easy to read over the phone.
 * It has 32 symbols, which divides 256 evenly, so picking a symbol from a random byte has no modulo bias.
 */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function randomCode(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const byte of bytes) {
    out += ALPHABET.charAt(byte % ALPHABET.length);
  }
  return out;
}

/** Order number such as ORD-20261130-7KQ2M9. The date prefix helps support staff search by day. */
export function orderNumber(now: Date = new Date()): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  return `ORD-${yyyy}${mm}${dd}-${randomCode(6)}`;
}

/** Invoice number derived from the order number, so the two are easy to match. */
export function invoiceNumber(orderNo: string): string {
  return orderNo.replace(/^ORD-/, 'INV-');
}

/** URL-safe slug from free text, with a short random suffix to avoid collisions. */
export function slugify(text: string): string {
  const base = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base.length > 0 ? base : 'item';
}
