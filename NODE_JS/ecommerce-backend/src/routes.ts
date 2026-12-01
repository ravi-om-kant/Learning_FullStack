import { Router } from 'express';
import { accountRouter } from './modules/account/account.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { cartRouter } from './modules/cart/cart.routes.js';
import { catalogRouter } from './modules/catalog/catalog.routes.js';
import { couponsRouter } from './modules/coupons/coupons.routes.js';
import { ordersRouter } from './modules/orders/orders.routes.js';
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { reviewsRouter } from './modules/reviews/reviews.routes.js';

/**
 * Every API route under /api/v1. Each module router declares its own paths and per-route middleware,
 * so mounting several routers at the same prefix does not change who can reach what.
 */
export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use(catalogRouter);
apiRouter.use(cartRouter);
apiRouter.use(accountRouter);
apiRouter.use(couponsRouter);
apiRouter.use(ordersRouter);
apiRouter.use(paymentsRouter);
apiRouter.use(reviewsRouter);
apiRouter.use(adminRouter);
