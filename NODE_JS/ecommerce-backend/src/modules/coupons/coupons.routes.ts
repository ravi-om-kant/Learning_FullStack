import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { previewCoupon } from './coupons.service.js';

/** Customer-facing coupon preview. Admin management is under /admin/coupons. */

const validateQuery = z.object({
  code: z.string().trim().min(3).max(40),
  subtotalCents: z.coerce.number().int().min(0).max(100_000_000),
});

export const couponsRouter = Router();

couponsRouter.get(
  '/coupons/validate',
  authenticate,
  requirePermission('coupon:validate'),
  async (req, res) => {
    const query = parseOrThrow(validateQuery, req.query);
    res.json({ data: await previewCoupon(requireAuth(req).userId, query.code, query.subtotalCents) });
  },
);
