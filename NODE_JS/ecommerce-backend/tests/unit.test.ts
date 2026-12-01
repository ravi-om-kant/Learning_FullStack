import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { invoiceNumber, orderNumber, slugify } from '../src/lib/ids.js';
import { calculateDiscount, calculatePricing } from '../src/lib/money.js';
import { canTransition } from '../src/modules/orders/order-state.js';
import { hashPassword, isCommonPassword, verifyPassword } from '../src/modules/auth/password.js';
import { detectImageKind } from '../src/modules/files/images.js';
import { LocalStorageDriver } from '../src/modules/files/storage.js';
import { signWebhookPayload, verifyWebhookSignature } from '../src/modules/payments/signature.js';
import { randomDigits, safeEqual, sha256 } from '../src/lib/crypto.js';

describe('money', () => {
  it('rounds percentage discounts down and caps fixed discounts at the subtotal', () => {
    expect(calculateDiscount(1999, { kind: 'PERCENT', value: 10 })).toBe(199);
    expect(calculateDiscount(1000, { kind: 'FIXED', value: 5000 })).toBe(1000);
  });

  it('computes tax and shipping in integer cents', () => {
    // Test defaults: 10% tax (1000 bps), 5.99 shipping below 50.00.
    expect(calculatePricing(4000, 0)).toEqual({
      subtotalCents: 4000,
      discountCents: 0,
      taxCents: 400,
      shippingCents: 599,
      totalCents: 4999,
    });
    expect(calculatePricing(6000, 0).shippingCents).toBe(0);
  });
});

describe('webhook signatures (Stripe-style t=,v1=)', () => {
  const secret = 'test-webhook-secret-123';
  const body = Buffer.from('{"id":"evt_1","type":"payment_intent.succeeded"}');

  it('accepts a body that was signed with the shared secret', () => {
    const header = signWebhookPayload(secret, body.toString('utf8'));
    expect(() => verifyWebhookSignature(secret, body, header)).not.toThrow();
  });

  it('rejects a body that was changed after signing', () => {
    const header = signWebhookPayload(secret, body.toString('utf8'));
    const tampered = Buffer.from('{"id":"evt_1","type":"payment_intent.succeeded","amount":1}');
    expect(() => verifyWebhookSignature(secret, tampered, header)).toThrow(/signature/i);
  });

  it('rejects a signature made with the wrong secret', () => {
    const header = signWebhookPayload('some-other-secret-value', body.toString('utf8'));
    expect(() => verifyWebhookSignature(secret, body, header)).toThrow(/signature/i);
  });

  it('rejects requests older than the 5 minute tolerance (replay protection)', () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const header = signWebhookPayload(secret, body.toString('utf8'), tenMinutesAgo);
    expect(() => verifyWebhookSignature(secret, body, header)).toThrow(/window/i);
  });

  it('rejects a missing header', () => {
    expect(() => verifyWebhookSignature(secret, body, undefined)).toThrow(/signature/i);
  });
});

describe('passwords', () => {
  it('hashes with Argon2id and verifies the right password only', async () => {
    const hash = await hashPassword('Correct-Horse-1');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'Correct-Horse-1')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-guess')).toBe(false);
  });

  it('flags well-known weak passwords', () => {
    expect(isCommonPassword('Password123')).toBe(true);
    expect(isCommonPassword('a-much-longer-unique-passphrase')).toBe(false);
  });
});

describe('order state machine', () => {
  it('allows only the transitions that the business rules define', () => {
    expect(canTransition('PENDING_PAYMENT', 'PAID')).toBe(true);
    expect(canTransition('PAID', 'PROCESSING')).toBe(true);
    expect(canTransition('SHIPPED', 'CANCELLED')).toBe(false);
    expect(canTransition('REFUNDED', 'PAID')).toBe(false);
    expect(canTransition('CANCELLED', 'PAID')).toBe(false);
  });
});

describe('identifiers and slugs', () => {
  it('builds readable slugs', () => {
    expect(slugify("Chef's Knife 8-inch!")).toBe('chef-s-knife-8-inch');
    expect(slugify('Crème brûlée')).toBe('creme-brulee');
  });

  it('builds order and invoice numbers that match each other', () => {
    const number = orderNumber(new Date('2026-11-30T12:00:00Z'));
    expect(number).toMatch(/^ORD-20261130-[2-9A-HJ-NP-Z]{6}$/);
    expect(invoiceNumber(number)).toBe(number.replace('ORD-', 'INV-'));
  });

  it('generates numeric OTP codes of the requested length', () => {
    expect(randomDigits(6)).toMatch(/^\d{6}$/);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(sha256('hello')).toHaveLength(64);
  });
});

describe('uploads', () => {
  it('recognises real JPEG, PNG and WebP signatures and rejects anything else', () => {
    expect(detectImageKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('jpeg');
    expect(detectImageKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe('png');
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
    expect(detectImageKind(webp)).toBe('webp');
    expect(detectImageKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  });

  it('refuses storage keys that try to escape the storage folder', async () => {
    const driver = new LocalStorageDriver(path.join(os.tmpdir(), 'shopwave-unit'));
    await expect(driver.put('../evil.txt', Buffer.from('x'))).rejects.toThrow(/invalid|escapes/);
    await expect(driver.get('/etc/passwd')).rejects.toThrow(/invalid|escapes/);
  });
});
