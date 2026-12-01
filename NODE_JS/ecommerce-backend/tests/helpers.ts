import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { db, pool } from '../src/db/client.js';
import { truncateAllTables } from '../src/db/migrations.js';
import * as s from '../src/db/schema/index.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { memoryEmails } from '../src/modules/notifications/email.js';
import { memorySms } from '../src/modules/notifications/sms.js';
import { processOutboxBatch } from '../src/modules/outbox/worker.js';

export { memoryEmails, memorySms };

export const app = createApp();

let ipCounter = 0;
/** A unique client address, so per-IP rate limits never leak between tests. */
export function nextIp(): string {
  ipCounter += 1;
  return `10.${Math.floor(ipCounter / 65_536) % 256}.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
}

export const uid = () => randomUUID().slice(0, 8);

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

export interface HttpOptions {
  token?: string | undefined;
  body?: unknown;
  headers?: Record<string, string>;
  ip?: string;
  cookie?: string;
}

/** Starts a request against the app. The returned object can be awaited, or chained (for example with .attach()). */
export function http(method: Method, url: string, options: HttpOptions = {}): request.Test {
  const agent = request(app);
  let test: request.Test;
  switch (method) {
    case 'get':
      test = agent.get(url);
      break;
    case 'post':
      test = agent.post(url);
      break;
    case 'patch':
      test = agent.patch(url);
      break;
    case 'put':
      test = agent.put(url);
      break;
    case 'delete':
      test = agent.delete(url);
      break;
  }
  test = test.set('X-Forwarded-For', options.ip ?? nextIp());
  if (options.token) test = test.set('Authorization', `Bearer ${options.token}`);
  if (options.cookie) test = test.set('Cookie', options.cookie);
  if (options.headers) test = test.set(options.headers);
  if (options.body !== undefined) test = test.send(options.body as object);
  return test;
}

/** Empties every table and the in-memory mailboxes. Called before each test. */
export async function resetDatabase(): Promise<void> {
  await truncateAllTables(env.DATABASE_URL);
  memoryEmails.length = 0;
  memorySms.length = 0;
}

export async function createUser(options: {
  role?: 'CUSTOMER' | 'SELLER' | 'ADMIN';
  email?: string;
  password?: string;
  verified?: boolean;
  status?: 'ACTIVE' | 'SUSPENDED';
  phone?: string;
  name?: string;
} = {}) {
  const email = options.email ?? `user-${uid()}@test.shopwave`;
  const password = options.password ?? 'Passw0rd-test';
  const [user] = await db
    .insert(s.users)
    .values({
      name: options.name ?? 'Test User',
      email,
      passwordHash: await hashPassword(password),
      role: options.role ?? 'CUSTOMER',
      status: options.status ?? 'ACTIVE',
      emailVerifiedAt: options.verified === false ? null : new Date(),
      phone: options.phone ?? null,
      phoneVerifiedAt: options.phone ? new Date() : null,
    })
    .returning();
  if (!user) throw new Error('could not create test user');
  // The column is nullable in the schema, but every test user created here has an email.
  return { ...user, email, password };
}

/** Logs in through the real endpoint and returns the tokens, so the auth path is exercised in every test. */
export async function loginAs(email: string, password: string) {
  const response = await http('post', '/api/v1/auth/login', { body: { email, password } });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return {
    token: response.body.data.accessToken as string,
    refreshToken: response.body.data.refreshToken as string,
    sessionId: response.body.data.sessionId as string,
    user: response.body.data.user as { id: string; role: string },
    cookie: (response.headers['set-cookie'] ?? [])[0]?.split(';')[0] ?? '',
  };
}

export async function createCategory(name = 'Test Category') {
  const [category] = await db
    .insert(s.categories)
    .values({ name, slug: `${name.toLowerCase().replace(/\s+/g, '-')}-${uid()}` })
    .returning();
  if (!category) throw new Error('could not create category');
  return category;
}

export async function createAddress(userId: string) {
  const [address] = await db
    .insert(s.addresses)
    .values({
      userId,
      fullName: 'Test Shopper',
      phone: '+14155550100',
      line1: '1 Market Street',
      city: 'Testville',
      state: 'CA',
      postalCode: '94105',
      country: 'US',
      isDefault: true,
    })
    .returning();
  if (!address) throw new Error('could not create address');
  return address;
}

/** Processes outbox messages until none are ready. Returns how many were handled. */
export async function drainOutbox(): Promise<number> {
  let total = 0;
  let handled: number;
  do {
    handled = await processOutboxBatch();
    total += handled;
  } while (handled > 0);
  return total;
}

/** Pulls the first token from a link such as ...verify-email?token=XYZ out of a captured email. */
export function tokenFromEmail(subjectPart: string, to?: string): string {
  const mail = memoryEmails.find((message) => message.subject.includes(subjectPart) && (!to || message.to === to));
  const match = mail ? /token=([A-Za-z0-9_-]+)/.exec(mail.html) : null;
  if (!match?.[1]) throw new Error(`no email containing "${subjectPart}" with a token was captured`);
  return match[1];
}

export async function productRow(productId: string) {
  const [row] = await db.select().from(s.products).where(eq(s.products.id, productId)).limit(1);
  return row;
}

export async function closePool(): Promise<void> {
  await pool.end();
}
