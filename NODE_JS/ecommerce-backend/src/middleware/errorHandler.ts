import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/** 404 for any route that did not match. */
export const notFound: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} does not exist`));
};

/**
 * The single place where errors become HTTP responses.
 * Known errors (AppError, zod, multer, body parser) map to their status codes with a clear message.
 * Anything else is a bug: it is logged with the request id and the client gets a generic 500,
 * so internal details (stack traces, SQL) never leak.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }
  const requestId = req.id;

  if (error instanceof AppError) {
    if (error.headers) {
      for (const [name, value] of Object.entries(error.headers)) {
        res.setHeader(name, value);
      }
    }
    if (error.status >= 500) {
      logger.error({ err: error, requestId }, error.message);
    }
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details, requestId },
    });
  }

  if (error instanceof ZodError) {
    return res.status(422).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        requestId,
      },
    });
  }

  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      error: {
        code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'UPLOAD_ERROR',
        message: tooLarge ? 'The file is larger than the allowed size' : error.message,
        requestId,
      },
    });
  }

  const httpError = error as { type?: string; status?: number };
  if (httpError.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large', requestId } });
  }
  if (httpError.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Request body is not valid JSON', requestId } });
  }

  logger.error({ err: error, requestId, method: req.method, path: req.path }, 'unhandled error');
  return res.status(500).json({
    error: { code: 'INTERNAL', message: 'Something went wrong on our side', requestId },
  });
};
