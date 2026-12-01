import { Router } from 'express';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { deleteReview } from './reviews.service.js';

export const reviewsRouter = Router();

reviewsRouter.delete('/reviews/:id', authenticate, requirePermission('review:delete:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await deleteReview(requireAuth(req), id) });
});
