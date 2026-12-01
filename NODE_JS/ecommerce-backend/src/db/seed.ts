import { randomUUID } from 'node:crypto';
import { faker } from '@faker-js/faker';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { env, isProduction } from '../config/env.js';
import { randomToken } from '../lib/crypto.js';
import { invoiceNumber, orderNumber, slugify } from '../lib/ids.js';
import { calculatePricing } from '../lib/money.js';
import { hashPassword } from '../modules/auth/password.js';
import { processImage } from '../modules/files/images.js';
import { privateStorage, publicStorage } from '../modules/files/storage.js';
import { renderInvoicePdf } from '../modules/invoices/pdf.js';
import { bumpCatalogVersion } from '../redis/cache.js';
import { pool, db } from './client.js';
import * as s from './schema/index.js';
import { truncateAllTables } from './migrations.js';

/**
 * Dummy data for development. Deterministic: faker is seeded, so every run produces the same shop.
 *
 *   npm run db:seed            fills an empty database
 *   npm run db:seed -- --reset empties every table first
 *
 * Demo accounts (password shown for each role):
 *   admin@shopwave.test     Admin@12345      ADMIN
 *   seller@shopwave.test    Seller@12345     SELLER
 *   customer@shopwave.test  Customer@12345   CUSTOMER
 */

if (isProduction) {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}

faker.seed(42);
const reset = process.argv.includes('--reset');

type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED';

const CATEGORY_TREE: Array<{ name: string; children: string[] }> = [
  { name: 'Electronics', children: ['Audio', 'Computing'] },
  { name: 'Home & Kitchen', children: ['Kitchen', 'Home Decor'] },
  { name: 'Clothing', children: ['Outerwear', 'Activewear', 'Basics'] },
  { name: 'Books', children: ['Technology', 'Lifestyle'] },
  { name: 'Sports & Outdoors', children: ['Fitness', 'Camping'] },
  { name: 'Beauty & Personal Care', children: ['Skincare', 'Grooming'] },
];

/** [product name, leaf category, price in cents, accent colour] */
const PRODUCTS: Array<[string, string, number, string]> = [
  ['Noise-Cancelling Headphones', 'Audio', 19900, '#0f766e'],
  ['Wireless Earbuds Pro', 'Audio', 8999, '#0f766e'],
  ['Portable Bluetooth Speaker', 'Audio', 5950, '#0f766e'],
  ['Studio Monitor Headphones', 'Audio', 12900, '#0f766e'],
  ['USB Podcast Microphone', 'Audio', 7900, '#0f766e'],
  ['Soundbar 2.1 Channel', 'Audio', 24900, '#0f766e'],
  ['Mechanical Keyboard RGB', 'Computing', 10900, '#1d4ed8'],
  ['Ergonomic Wireless Mouse', 'Computing', 3999, '#1d4ed8'],
  ['27-inch 4K Monitor', 'Computing', 32900, '#1d4ed8'],
  ['USB-C Docking Station', 'Computing', 14900, '#1d4ed8'],
  ['1TB Portable SSD', 'Computing', 9900, '#1d4ed8'],
  ['Webcam 1080p', 'Computing', 5490, '#1d4ed8'],
  ['Aluminium Laptop Stand', 'Computing', 3500, '#1d4ed8'],
  ['Pour-Over Coffee Set', 'Kitchen', 4200, '#b45309'],
  ['Cast Iron Skillet 10in', 'Kitchen', 3850, '#b45309'],
  ["Chef's Knife 8-inch", 'Kitchen', 7900, '#b45309'],
  ['Stainless Electric Kettle', 'Kitchen', 4500, '#b45309'],
  ['Bamboo Cutting Board', 'Kitchen', 2400, '#b45309'],
  ['Digital Kitchen Scale', 'Kitchen', 1999, '#b45309'],
  ['Stand Mixer 5-Quart', 'Kitchen', 29900, '#b45309'],
  ['Smart LED Desk Lamp', 'Home Decor', 4900, '#7c3aed'],
  ['Cotton Throw Blanket', 'Home Decor', 3400, '#7c3aed'],
  ['Ceramic Plant Pot Set', 'Home Decor', 2800, '#7c3aed'],
  ['Scented Soy Candle', 'Home Decor', 1650, '#7c3aed'],
  ['Waterproof Rain Jacket', 'Outerwear', 11800, '#334155'],
  ['Merino Wool Crew Sweater', 'Basics', 8900, '#334155'],
  ['Slim Fit Chino Trousers', 'Basics', 5900, '#334155'],
  ['Lightweight Running Shorts', 'Activewear', 2900, '#be123c'],
  ['Performance Hoodie', 'Activewear', 6400, '#be123c'],
  ['Organic Cotton T-Shirt', 'Basics', 2200, '#334155'],
  ['Thermal Base Layer Set', 'Activewear', 5200, '#be123c'],
  ['The Practical Systems Handbook', 'Technology', 3400, '#92400e'],
  ['Learning Full-Stack Development', 'Technology', 2999, '#92400e'],
  ['Designing Data Services', 'Technology', 4150, '#92400e'],
  ['Mindful Budgeting Guide', 'Lifestyle', 1800, '#92400e'],
  ['Atlas of Coastal Birds', 'Lifestyle', 2700, '#92400e'],
  ['Insulated Water Bottle 1L', 'Fitness', 2600, '#15803d'],
  ['Non-Slip Yoga Mat', 'Fitness', 3500, '#15803d'],
  ['Adjustable Dumbbell Set', 'Fitness', 19900, '#15803d'],
  ['Resistance Bands Set', 'Fitness', 2299, '#15803d'],
  ['Trekking Poles Pair', 'Camping', 5800, '#166534'],
  ['LED Camping Lantern', 'Camping', 3100, '#166534'],
  ['Vitamin C Face Serum', 'Skincare', 2400, '#db2777'],
  ['Hydrating Night Cream', 'Skincare', 3150, '#db2777'],
  ['Sonic Electric Toothbrush', 'Grooming', 6900, '#0e7490'],
  ['Ionic Hair Dryer', 'Grooming', 7900, '#0e7490'],
];

const SKU_PREFIX = (index: number) => `SW-${String(index + 1).padStart(4, '0')}`;

/** Placeholder product image: a coloured tile with the product's initials, rendered to PNG by sharp. */
async function placeholderImage(name: string, colour: string): Promise<Buffer> {
  const initials = name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z]/.test(word))
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${colour}"/><stop offset="1" stop-color="#111827"/></linearGradient></defs>
    <rect width="800" height="800" fill="url(#g)"/>
    <text x="400" y="440" font-family="Arial, sans-serif" font-size="220" font-weight="700" fill="#ffffff" text-anchor="middle">${initials}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function main(): Promise<void> {
  console.log(`Seeding ${env.DATABASE_URL.replace(/:\/\/([^:]+):[^@]+@/, '://$1:****@')} ...`);
  if (reset) {
    await truncateAllTables(env.DATABASE_URL);
    console.log('  existing data removed (--reset)');
  }

  // ----- Users -----
  const adminHash = await hashPassword('Admin@12345');
  const sellerHash = await hashPassword('Seller@12345');
  const customerHash = await hashPassword('Customer@12345');
  const now = new Date();

  const [admin, seller, customer, suspended, phoneOnly] = await db
    .insert(s.users)
    .values([
      { name: 'Ava Admin', email: 'admin@shopwave.test', passwordHash: adminHash, role: 'ADMIN', emailVerifiedAt: now },
      { name: 'Sam Seller', email: 'seller@shopwave.test', passwordHash: sellerHash, role: 'SELLER', emailVerifiedAt: now },
      { name: 'Chris Customer', email: 'customer@shopwave.test', passwordHash: customerHash, role: 'CUSTOMER', emailVerifiedAt: now },
      { name: 'Sid Suspended', email: 'suspended@shopwave.test', passwordHash: customerHash, role: 'CUSTOMER', status: 'SUSPENDED', emailVerifiedAt: now },
      { name: 'Priya Phone', phone: '+14155550100', role: 'CUSTOMER', phoneVerifiedAt: now },
    ])
    .returning();
  if (!admin || !seller || !customer || !suspended || !phoneOnly) throw new Error('user seed failed');

  const extraCustomers = await db
    .insert(s.users)
    .values(
      Array.from({ length: 12 }, () => {
        const first = faker.person.firstName();
        const last = faker.person.lastName();
        return {
          name: `${first} ${last}`,
          email: faker.internet.email({ firstName: first, lastName: last, provider: 'shopwave.test' }).toLowerCase(),
          passwordHash: customerHash,
          role: 'CUSTOMER' as const,
          emailVerifiedAt: faker.date.past({ years: 1 }),
          createdAt: faker.date.past({ years: 1 }),
        };
      }),
    )
    .returning();
  const customers = [customer, ...extraCustomers];
  console.log(`  users: ${customers.length + 4} (4 demo accounts + ${customers.length - 1} customers)`);

  // ----- Addresses -----
  for (const person of [...customers, phoneOnly]) {
    await db.insert(s.addresses).values({
      userId: person.id,
      label: 'Home',
      fullName: person.name,
      phone: person.phone ?? '+14155550199',
      line1: faker.location.streetAddress(),
      city: faker.location.city(),
      state: faker.location.state({ abbreviated: true }),
      postalCode: faker.location.zipCode('#####'),
      country: 'US',
      isDefault: true,
    });
  }
  await db.insert(s.addresses).values({
    userId: customer.id,
    label: 'Work',
    fullName: customer.name,
    phone: '+14155550111',
    line1: faker.location.streetAddress(),
    city: faker.location.city(),
    state: faker.location.state({ abbreviated: true }),
    postalCode: faker.location.zipCode('#####'),
    country: 'US',
  });

  // ----- Categories -----
  const leafIds = new Map<string, string>();
  for (const parent of CATEGORY_TREE) {
    const [parentRow] = await db
      .insert(s.categories)
      .values({ name: parent.name, slug: slugify(parent.name) })
      .returning({ id: s.categories.id });
    if (!parentRow) throw new Error('category seed failed');
    for (const child of parent.children) {
      const [childRow] = await db
        .insert(s.categories)
        .values({ name: child, slug: slugify(child), parentId: parentRow.id })
        .returning({ id: s.categories.id });
      if (childRow) leafIds.set(child, childRow.id);
    }
  }
  console.log(`  categories: ${CATEGORY_TREE.length} parents, ${leafIds.size} sub-categories`);

  // ----- Products and images (through the real image pipeline) -----
  const productRows: Array<{ id: string; name: string; sku: string; priceCents: number; stock: number; slug: string }> = [];
  for (const [index, [name, leaf, priceCents, colour]] of PRODUCTS.entries()) {
    const categoryId = leafIds.get(leaf);
    if (!categoryId) throw new Error(`missing category ${leaf}`);
    const stock = index % 11 === 0 ? 0 : faker.number.int({ min: 5, max: 120 });
    const status = index === PRODUCTS.length - 1 ? 'DRAFT' : 'PUBLISHED';
    const [row] = await db
      .insert(s.products)
      .values({
        sellerId: seller.id,
        categoryId,
        name,
        slug: slugify(name),
        sku: SKU_PREFIX(index),
        description: faker.commerce.productDescription(),
        priceCents,
        compareAtCents: index % 4 === 0 ? Math.round(priceCents * 1.2) : null,
        stock,
        status,
      })
      .returning({ id: s.products.id, slug: s.products.slug });
    if (!row) throw new Error('product seed failed');

    const picture = await processImage(await placeholderImage(name, colour));
    const imageId = randomUUID();
    const storageKey = `products/${row.id}/${imageId}.webp`;
    const thumbKey = `products/${row.id}/${imageId}-thumb.webp`;
    await publicStorage.put(storageKey, picture.main);
    await publicStorage.put(thumbKey, picture.thumb);
    await db.insert(s.productImages).values({
      productId: row.id,
      storageKey,
      thumbKey,
      mimeType: 'image/webp',
      sizeBytes: picture.main.length,
      position: 0,
    });
    productRows.push({ id: row.id, name, sku: SKU_PREFIX(index), priceCents, stock, slug: row.slug });
  }
  console.log(`  products: ${productRows.length} with generated images (stored under storage/uploads/products)`);

  // ----- Coupons -----
  const couponRows = await db
    .insert(s.coupons)
    .values([
      { code: 'WELCOME10', kind: 'PERCENT', value: 10, minSubtotalCents: 0 },
      { code: 'SAVE5', kind: 'FIXED', value: 500, minSubtotalCents: 5000 },
      { code: 'FALL20', kind: 'PERCENT', value: 20, minSubtotalCents: 10000, maxRedemptions: 50, expiresAt: new Date(Date.now() + 90 * 86_400_000) },
      { code: 'OLDDEAL15', kind: 'PERCENT', value: 15, expiresAt: new Date(Date.now() - 86_400_000) },
    ])
    .returning();
  const welcome = couponRows.find((coupon) => coupon.code === 'WELCOME10');
  const redeemedCount = new Map<string, number>();

  // ----- Orders in every status -----
  const plan: Array<[OrderStatus, number]> = [
    ['PENDING_PAYMENT', 3],
    ['PAID', 4],
    ['PROCESSING', 3],
    ['SHIPPED', 3],
    ['DELIVERED', 6],
    ['CANCELLED', 3],
    ['REFUNDED', 2],
  ];
  const usedWelcome = new Set<string>();
  const purchased: Array<{ userId: string; productId: string }> = [];
  const ratingTotals = new Map<string, { sum: number; count: number }>();
  let orderIndex = 0;

  for (const [status, count] of plan) {
    for (let n = 0; n < count; n += 1) {
      orderIndex += 1;
      const buyer = customers[orderIndex % customers.length];
      if (!buyer) continue;
      const createdAt = faker.date.recent({ days: 60 });
      const itemCount = faker.number.int({ min: 1, max: 3 });
      const chosen = faker.helpers.uniqueArray(productRows, itemCount);

      const lines = chosen.map((product) => ({
        product,
        quantity: faker.number.int({ min: 1, max: 2 }),
      }));
      const subtotalCents = lines.reduce((sum, line) => sum + line.product.priceCents * line.quantity, 0);

      const useWelcome = welcome !== undefined && orderIndex % 4 === 0 && !usedWelcome.has(buyer.id);
      const discountCents = useWelcome && welcome ? Math.floor((subtotalCents * welcome.value) / 100) : 0;
      if (useWelcome) usedWelcome.add(buyer.id);
      const pricing = calculatePricing(subtotalCents, discountCents);

      const [shipTo] = await db.select().from(s.addresses).where(eq(s.addresses.userId, buyer.id)).limit(1);
      if (!shipTo) continue;

      const paidAt = status === 'PENDING_PAYMENT' ? null : new Date(createdAt.getTime() + 8 * 60_000);
      const shippedAt = status === 'SHIPPED' || status === 'DELIVERED' ? new Date(createdAt.getTime() + 26 * 3_600_000) : null;
      const deliveredAt = status === 'DELIVERED' ? new Date(createdAt.getTime() + 80 * 3_600_000) : null;
      const cancelledAt = status === 'CANCELLED' ? new Date(createdAt.getTime() + 15 * 60_000) : null;

      const [order] = await db
        .insert(s.orders)
        .values({
          orderNumber: orderNumber(createdAt),
          userId: buyer.id,
          status,
          currency: env.CURRENCY,
          subtotalCents: pricing.subtotalCents,
          discountCents: pricing.discountCents,
          taxCents: pricing.taxCents,
          shippingCents: pricing.shippingCents,
          totalCents: pricing.totalCents,
          couponId: useWelcome && welcome ? welcome.id : null,
          couponCode: useWelcome && welcome ? welcome.code : null,
          shippingAddress: {
            fullName: shipTo.fullName,
            phone: shipTo.phone,
            line1: shipTo.line1,
            line2: shipTo.line2,
            city: shipTo.city,
            state: shipTo.state,
            postalCode: shipTo.postalCode,
            country: shipTo.country,
          },
          idempotencyKey: `seed-${orderIndex}-${randomToken(6)}`,
          trackingNumber: status === 'SHIPPED' || status === 'DELIVERED' ? `1Z${randomCodeDigits(12)}` : null,
          cancelReason: status === 'CANCELLED' ? 'Customer changed their mind' : null,
          expiresAt: new Date(createdAt.getTime() + env.ORDER_PAYMENT_TIMEOUT_MINUTES * 60_000),
          paidAt,
          shippedAt,
          deliveredAt,
          cancelledAt,
          createdAt,
          updatedAt: createdAt,
        })
        .returning();
      if (!order) throw new Error('order seed failed');

      await db.insert(s.orderItems).values(
        lines.map((line) => ({
          orderId: order.id,
          productId: line.product.id,
          productName: line.product.name,
          sku: line.product.sku,
          unitPriceCents: line.product.priceCents,
          quantity: line.quantity,
          lineTotalCents: line.product.priceCents * line.quantity,
        })),
      );

      // Status history: the path the order travelled.
      const path: Array<[OrderStatus | null, OrderStatus]> = [[null, 'PENDING_PAYMENT']];
      if (status === 'PAID') path.push(['PENDING_PAYMENT', 'PAID']);
      if (status === 'PROCESSING') path.push(['PENDING_PAYMENT', 'PAID'], ['PAID', 'PROCESSING']);
      if (status === 'SHIPPED') path.push(['PENDING_PAYMENT', 'PAID'], ['PAID', 'PROCESSING'], ['PROCESSING', 'SHIPPED']);
      if (status === 'DELIVERED') path.push(['PENDING_PAYMENT', 'PAID'], ['PAID', 'PROCESSING'], ['PROCESSING', 'SHIPPED'], ['SHIPPED', 'DELIVERED']);
      if (status === 'CANCELLED') path.push(['PENDING_PAYMENT', 'CANCELLED']);
      if (status === 'REFUNDED') path.push(['PENDING_PAYMENT', 'PAID'], ['PAID', 'REFUNDED']);
      await db.insert(s.orderStatusHistory).values(
        path.map(([from, to], step) => ({
          orderId: order.id,
          fromStatus: from,
          toStatus: to,
          actorId: step === 0 ? buyer.id : admin.id,
          note: step === 0 ? 'order placed' : 'status updated',
          createdAt: new Date(createdAt.getTime() + step * 60_000),
        })),
      );

      // Payment attempt
      const paymentStatus =
        status === 'PENDING_PAYMENT'
          ? 'REQUIRES_ACTION'
          : status === 'CANCELLED'
            ? 'CANCELED'
            : status === 'REFUNDED'
              ? 'REFUNDED'
              : 'SUCCEEDED';
      await db.insert(s.payments).values({
        orderId: order.id,
        provider: env.PAYMENT_PROVIDER,
        providerRef: `mock_pi_${randomToken(12)}`,
        status: paymentStatus,
        amountCents: pricing.totalCents,
        currency: env.CURRENCY,
        createdAt,
      });

      // Invoice for delivered orders, stored in the private folder
      if (status === 'DELIVERED') {
        const issued = deliveredAt ?? createdAt;
        const pdf = await renderInvoicePdf({
          invoiceNumber: invoiceNumber(order.orderNumber),
          orderNumber: order.orderNumber,
          issuedAt: issued,
          paidAt,
          status,
          currency: env.CURRENCY,
          company: env.COMPANY_NAME,
          customer: { name: buyer.name, email: buyer.email, phone: buyer.phone },
          shippingAddress: {
            fullName: shipTo.fullName,
            line1: shipTo.line1,
            line2: shipTo.line2,
            city: shipTo.city,
            state: shipTo.state,
            postalCode: shipTo.postalCode,
            country: shipTo.country,
          },
          lines: lines.map((line) => ({
            name: line.product.name,
            sku: line.product.sku,
            quantity: line.quantity,
            unitPriceCents: line.product.priceCents,
            lineTotalCents: line.product.priceCents * line.quantity,
          })),
          subtotalCents: pricing.subtotalCents,
          discountCents: pricing.discountCents,
          taxCents: pricing.taxCents,
          shippingCents: pricing.shippingCents,
          totalCents: pricing.totalCents,
          couponCode: order.couponCode,
          taxRatePercent: env.TAX_RATE_BPS / 100,
        });
        const key = `invoices/${issued.getUTCFullYear()}/${String(issued.getUTCMonth() + 1).padStart(2, '0')}/${order.orderNumber}.pdf`;
        await privateStorage.put(key, pdf);
        await db.update(s.orders).set({ invoiceKey: key }).where(eq(s.orders.id, order.id));
      }

      // Coupon redemption (kept consistent with the counter)
      if (useWelcome && welcome) {
        await db.insert(s.couponRedemptions).values({ couponId: welcome.id, userId: buyer.id, orderId: order.id });
        redeemedCount.set(welcome.id, (redeemedCount.get(welcome.id) ?? 0) + 1);
      }

      // Records used for reviews and wishlists
      if (status === 'PAID' || status === 'PROCESSING' || status === 'SHIPPED' || status === 'DELIVERED') {
        for (const line of lines) purchased.push({ userId: buyer.id, productId: line.product.id });
      }
    }
  }

  for (const [couponId, count] of redeemedCount) {
    await db.update(s.coupons).set({ redeemedCount: count }).where(eq(s.coupons.id, couponId));
  }
  console.log(`  orders: ${orderIndex} across every status (invoices generated for DELIVERED orders)`);

  // ----- Reviews from verified buyers (one per buyer and product) -----
  const reviewed = new Set<string>();
  const reviewRows: Array<typeof s.reviews.$inferInsert> = [];
  for (const purchase of purchased) {
    const key = `${purchase.userId}:${purchase.productId}`;
    if (reviewed.has(key) || faker.number.float({ min: 0, max: 1 }) < 0.5) continue;
    reviewed.add(key);
    const rating = faker.number.int({ min: 3, max: 5 });
    reviewRows.push({
      productId: purchase.productId,
      userId: purchase.userId,
      rating,
      title: faker.lorem.words({ min: 2, max: 4 }),
      body: faker.lorem.sentences({ min: 1, max: 3 }),
      createdAt: faker.date.recent({ days: 30 }),
    });
    const total = ratingTotals.get(purchase.productId) ?? { sum: 0, count: 0 };
    total.sum += rating;
    total.count += 1;
    ratingTotals.set(purchase.productId, total);
  }
  if (reviewRows.length > 0) await db.insert(s.reviews).values(reviewRows);
  for (const [productId, totals] of ratingTotals) {
    await db.update(s.products).set({ ratingSum: totals.sum, ratingCount: totals.count }).where(eq(s.products.id, productId));
  }
  console.log(`  reviews: ${reviewRows.length} from verified buyers`);

  // ----- Wishlist for the demo customer -----
  const wishlistPicks = faker.helpers.uniqueArray(productRows, 4);
  await db.insert(s.wishlistItems).values(
    wishlistPicks.map((product) => ({ userId: customer.id, productId: product.id })),
  );

  // ----- A few audit entries so the admin audit page is not empty -----
  await db.insert(s.auditLogs).values([
    { actorId: admin.id, action: 'user.update', entityType: 'user', entityId: suspended.id, metadata: { after: { status: 'SUSPENDED' } } },
    { actorId: admin.id, action: 'coupon.create', entityType: 'coupon', entityId: couponRows[0]?.id ?? null, metadata: { code: 'WELCOME10' } },
  ]);

  await bumpCatalogVersion().catch(() => undefined);
  console.log('\nDone. Demo accounts:');
  console.log('  admin@shopwave.test     Admin@12345     (ADMIN)');
  console.log('  seller@shopwave.test    Seller@12345   (SELLER)');
  console.log('  customer@shopwave.test  Customer@12345 (CUSTOMER)');
  console.log('  suspended@shopwave.test (suspended, cannot log in)');
  console.log(`  Coupons: WELCOME10, SAVE5, FALL20 (OLDDEAL15 is expired)`);
  console.log(`  Try: GET /api/v1/products   |   Swagger UI: http://localhost:${env.PORT}/api/docs`);
}

function randomCodeDigits(length: number): string {
  return Array.from({ length }, () => faker.number.int({ min: 0, max: 9 })).join('');
}

try {
  await main();
} catch (error) {
  console.error('Seeding failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
