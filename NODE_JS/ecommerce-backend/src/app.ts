import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { parse as parseYaml } from 'yaml';
import { env, isProduction } from './config/env.js';
import { logger } from './lib/logger.js';
import { publicUploadsDir } from './modules/files/storage.js';
import { healthRouter } from './modules/health/health.routes.js';
import { webhookRouter } from './modules/payments/payments.routes.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { rateLimitByIp } from './middleware/rateLimit.js';
import { apiRouter } from './routes.js';

/**
 * Builds the Express application. Nothing here starts a server, so the tests can call createApp() directly.
 * The order of the middleware matters, and each step is commented where the order is not obvious.
 */
export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id ?? randomUUID(),
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );

  // API documentation (Swagger UI) is served without the strict CSP, because the UI page needs inline assets.
  if (!isProduction) {
    const specPath = path.resolve(process.cwd(), 'docs/openapi.yaml');
    if (existsSync(specPath)) {
      const spec = parseYaml(readFileSync(specPath, 'utf8')) as Record<string, unknown>;
      app.use('/api/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(spec));
    }
  }

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  app.use(healthRouter);

  // Webhooks read the raw body, so they must come BEFORE the JSON parser.
  app.use('/api/v1', webhookRouter);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Public product images. Private files (invoices) are never mounted here.
  app.use('/uploads', express.static(publicUploadsDir, { maxAge: '7d', index: false, dotfiles: 'deny' }));

  // Global per-IP limit. Sensitive routes add stricter limits of their own.
  app.use('/api/v1', rateLimitByIp('global', 300, '1 m'));
  app.use('/api/v1', apiRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
