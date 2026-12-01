import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

/** Accepts a client-supplied X-Request-Id only if it is a short, safe token (prevents log injection). */
const SAFE_ID = /^[A-Za-z0-9._-]{8,100}$/;

/** Gives every request an id, returned in the X-Request-Id header and copied into every log line. */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
};
