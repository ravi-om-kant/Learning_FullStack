import express, { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../../lib/errors.js';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { assertCanSimulate, handleWebhook, simulateMockPayment } from './payments.service.js';
import { activeProvider } from './provider.js';

/**
 * Webhooks are mounted BEFORE the global JSON body parser (see app.ts), because the signature must be
 * checked against the exact bytes the provider sent. Parsing first would change those bytes.
 */
export const webhookRouter = Router();

webhookRouter.post('/webhooks/:provider', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  if (req.params.provider !== activeProvider().name) {
    throw Errors.notFound('Unknown webhook provider');
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = await handleWebhook(rawBody, req.headers);
  res.json({ received: true, duplicate: result.duplicate });
});

export const paymentsRouter = Router();

const simulateBody = z.strictObject({
  outcome: z.enum(['succeeded', 'failed']).default('succeeded'),
});

/** Development only: pretends the customer completed (or declined) a payment. Returns 404 in production. */
paymentsRouter.post('/payments/mock/:providerRef/simulate', authenticate, async (req, res) => {
  const { outcome } = parseOrThrow(simulateBody, req.body ?? {});
  const providerRef = parseOrThrow(z.string().min(1).max(100), req.params.providerRef);
  await assertCanSimulate(providerRef, requireAuth(req));
  res.json({ data: await simulateMockPayment(providerRef, outcome) });
});
