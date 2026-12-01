import { and, eq, isNull } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { orderItems, orders, users } from '../../db/schema/index.js';
import { invoiceNumber } from '../../lib/ids.js';
import { logger } from '../../lib/logger.js';
import { privateStorage } from '../files/storage.js';
import { enqueue } from '../outbox/outbox.js';
import { renderInvoicePdf } from './pdf.js';

/**
 * Invoice generation, run by the outbox worker (topic INVOICE_GENERATE).
 *
 * The PDF is written to the PRIVATE folder and never served directly. The download endpoint checks the caller first.
 * The invoice key and the confirmation email are written in one transaction, so the email is queued exactly once.
 * Running this twice is safe: the second run sees invoiceKey already set and does nothing.
 */

const PAID_STATUSES = ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'REFUNDED'];

export async function generateInvoice(orderId: string): Promise<{ key: string | null; skipped: boolean }> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) {
    throw new Error(`order ${orderId} not found for invoice generation`);
  }
  if (order.invoiceKey) {
    return { key: order.invoiceKey, skipped: true };
  }
  if (!PAID_STATUSES.includes(order.status)) {
    logger.info({ orderId, status: order.status }, 'invoice skipped, order is not paid');
    return { key: null, skipped: true };
  }

  const [customer] = await db.select().from(users).where(eq(users.id, order.userId)).limit(1);
  const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));

  const address = order.shippingAddress as {
    fullName: string;
    line1: string;
    line2?: string | null;
    city: string;
    state?: string | null;
    postalCode: string;
    country: string;
  };

  const pdf = await renderInvoicePdf({
    invoiceNumber: invoiceNumber(order.orderNumber),
    orderNumber: order.orderNumber,
    issuedAt: new Date(),
    paidAt: order.paidAt,
    status: order.status,
    currency: order.currency,
    company: env.COMPANY_NAME,
    customer: { name: customer?.name ?? 'Customer', email: customer?.email ?? null, phone: customer?.phone ?? null },
    shippingAddress: address,
    lines: lines.map((line) => ({
      name: line.productName,
      sku: line.sku,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
    })),
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    taxCents: order.taxCents,
    shippingCents: order.shippingCents,
    totalCents: order.totalCents,
    couponCode: order.couponCode,
    taxRatePercent: env.TAX_RATE_BPS / 100,
  });

  const issued = new Date();
  const key = `invoices/${issued.getUTCFullYear()}/${String(issued.getUTCMonth() + 1).padStart(2, '0')}/${order.orderNumber}.pdf`;
  await privateStorage.put(key, pdf);

  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(orders)
      .set({ invoiceKey: key, updatedAt: new Date() })
      .where(and(eq(orders.id, order.id), isNull(orders.invoiceKey)))
      .returning({ id: orders.id });
    if (claimed.length === 0) return;

    const template = 'order-confirmation';
    const data = {
      name: customer?.name ?? 'there',
      orderNumber: order.orderNumber,
      total: `${order.currency} ${(order.totalCents / 100).toFixed(2)}`,
      items: lines.map((line) => ({
        name: line.productName,
        quantity: line.quantity,
        lineTotal: `${order.currency} ${(line.lineTotalCents / 100).toFixed(2)}`,
      })),
      invoiceAttached: true,
    };

    if (customer?.email) {
      await enqueue(tx, 'EMAIL_SEND', {
        to: customer.email,
        template,
        data,
        attachments: [{ key, filename: `${invoiceNumber(order.orderNumber)}.pdf`, contentType: 'application/pdf' }],
      });
    } else if (customer?.phone) {
      await enqueue(tx, 'SMS_SEND', {
        to: customer.phone,
        template: 'order-confirmation',
        body: `${env.COMPANY_NAME}: order ${order.orderNumber} is confirmed. Total ${data.total}.`,
      });
    }
  });

  return { key, skipped: false };
}
