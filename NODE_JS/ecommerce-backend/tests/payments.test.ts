import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { signWebhookPayload } from '../src/modules/payments/signature.js';
import { closePool, drainOutbox, http, loginAs, memoryEmails, productRow, resetDatabase, uid, createUser } from './helpers.js';
import { checkout, shopper, simulatePayment, storefront } from './shop.js';

function webhookEvent(providerRef: string, type: string, eventId = `evt_${uid()}`) {
  return JSON.stringify({ id: eventId, type, data: { object: { id: providerRef, failure_message: 'Card declined' } } });
}

async function postWebhook(raw: string, signature: string) {
  return http('post', '/api/v1/webhooks/mock', {
    headers: { 'x-webhook-signature': signature, 'content-type': 'application/json' },
    body: raw,
  });
}

describe('payments, invoices and fulfilment', () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  afterAll(closePool);

  it('marks the order paid from a signed webhook, and processes a redelivered event only once', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const placed = await checkout(buyer);
    const orderId = placed.body.data.id as string;
    const providerRef = placed.body.data.payment.providerRef as string;

    const raw = webhookEvent(providerRef, 'payment_intent.succeeded');
    const signature = signWebhookPayload(env.PAYMENT_WEBHOOK_SECRET, raw);

    const first = await postWebhook(raw, signature);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);

    const redelivered = await postWebhook(raw, signature);
    expect(redelivered.status).toBe(200);
    expect(redelivered.body.duplicate).toBe(true);

    const order = await http('get', `/api/v1/orders/${orderId}`, { token: buyer.token });
    expect(order.body.data.status).toBe('PAID');
    expect(order.body.data.timeline.map((entry: { to: string }) => entry.to)).toContain('PAID');
  });

  it('generates the invoice after payment and emails it as a PDF attachment', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const placed = await checkout(buyer);
    const orderId = placed.body.data.id as string;

    const paid = await simulatePayment(buyer, placed.body.data.payment.providerRef as string);
    expect(paid.status).toBe(200);

    await drainOutbox();
    const confirmation = memoryEmails.find((mail) => mail.subject.includes('is confirmed'));
    expect(confirmation).toBeDefined();
    expect(confirmation?.attachments).toHaveLength(1);
    expect(confirmation?.attachments?.[0]?.filename).toMatch(/^INV-.+\.pdf$/);

    const invoice = await http('get', `/api/v1/orders/${orderId}/invoice`, { token: buyer.token }).buffer(true).parse(
      (res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      },
    );
    expect(invoice.status).toBe(200);
    expect(invoice.headers['content-type']).toContain('application/pdf');
    expect((invoice.body as Buffer).subarray(0, 4).toString('ascii')).toBe('%PDF');

    const stranger = await shopper();
    const denied = await http('get', `/api/v1/orders/${orderId}/invoice`, { token: stranger.token });
    expect(denied.status).toBe(404);
  });

  it('rejects webhooks with a bad signature or a stale timestamp', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const placed = await checkout(buyer);
    const raw = webhookEvent(placed.body.data.payment.providerRef as string, 'payment_intent.succeeded');

    const forged = await postWebhook(raw, 't=' + Math.floor(Date.now() / 1000) + ',v1=' + '0'.repeat(64));
    expect(forged.status).toBe(400);

    const stale = await postWebhook(raw, signWebhookPayload(env.PAYMENT_WEBHOOK_SECRET, raw, Math.floor(Date.now() / 1000) - 3600));
    expect(stale.status).toBe(400);

    const orderStatus = await http('get', `/api/v1/orders/${placed.body.data.id}`, { token: buyer.token });
    expect(orderStatus.body.data.status).toBe('PENDING_PAYMENT');
  });

  it('records a declined payment and lets the customer retry with a new payment attempt', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const placed = await checkout(buyer);
    const orderId = placed.body.data.id as string;
    const firstRef = placed.body.data.payment.providerRef as string;

    const declined = await simulatePayment(buyer, firstRef, 'failed');
    expect(declined.status).toBe(200);

    const status = await http('get', `/api/v1/orders/${orderId}/payment`, { token: buyer.token });
    expect(status.body.data.status).toBe('FAILED');
    expect(status.body.data.failureReason).toBe('Card declined (simulated)');

    const order = await http('get', `/api/v1/orders/${orderId}`, { token: buyer.token });
    expect(order.body.data.status).toBe('PENDING_PAYMENT');

    const retry = await http('post', `/api/v1/orders/${orderId}/payment`, { token: buyer.token });
    expect(retry.status).toBe(201);
    expect(retry.body.data.providerRef).not.toBe(firstRef);
  });

  it('refunds and restocks when the customer cancels a paid order', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 2);
    const placed = await checkout(buyer);
    const orderId = placed.body.data.id as string;
    await simulatePayment(buyer, placed.body.data.payment.providerRef as string);
    expect((await productRow(shop.productId))?.stock).toBe(3);

    const cancelled = await http('post', `/api/v1/orders/${orderId}/cancel`, {
      token: buyer.token,
      body: { reason: 'Changed my mind' },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    const payment = await http('get', `/api/v1/orders/${orderId}/payment`, { token: buyer.token });
    expect(payment.body.data.status).toBe('REFUNDED');
    expect((await productRow(shop.productId))?.stock).toBe(5);
  });

  it('runs fulfilment through the admin state machine and enforces its rules', async () => {
    const shop = await storefront(5, 2000);
    const buyer = await shopper(shop.productId, 1);
    const placed = await checkout(buyer);
    const orderId = placed.body.data.id as string;
    await simulatePayment(buyer, placed.body.data.payment.providerRef as string);

    const admin = await createUser({ role: 'ADMIN', password: 'Admin-Pass-123' });
    const adminToken = (await loginAs(admin.email, 'Admin-Pass-123')).token;
    const patch = (body: object) =>
      http('patch', `/api/v1/admin/orders/${orderId}/status`, { token: adminToken, body });

    expect((await patch({ status: 'PAID' })).status).toBe(422); // payment states are never set by hand
    expect((await patch({ status: 'PROCESSING' })).status).toBe(200);
    const noTracking = await patch({ status: 'SHIPPED' });
    expect(noTracking.status).toBe(422);
    expect(noTracking.body.error.code).toBe('TRACKING_REQUIRED');
    expect((await patch({ status: 'SHIPPED', trackingNumber: 'TRK-998877' })).status).toBe(200);
    expect((await patch({ status: 'DELIVERED' })).status).toBe(200);

    const backwards = await patch({ status: 'PROCESSING' });
    expect(backwards.status).toBe(422);
    expect(backwards.body.error.code).toBe('INVALID_ORDER_TRANSITION');

    const refund = await http('post', `/api/v1/admin/orders/${orderId}/refund`, { token: adminToken, body: { note: 'Damaged' } });
    expect(refund.status).toBe(200);
    expect(refund.body.data.status).toBe('REFUNDED');
    // Delivered goods are not restocked automatically.
    expect((await productRow(shop.productId))?.stock).toBe(4);

    const customerCall = await http('patch', `/api/v1/admin/orders/${orderId}/status`, {
      token: buyer.token,
      body: { status: 'PROCESSING' },
    });
    expect(customerCall.status).toBe(403);
  });
});
