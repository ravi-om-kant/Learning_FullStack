import pino from 'pino';
import { env } from '../config/env.js';

/**
 * Structured JSON logger.
 * In development the output is pretty-printed. Sensitive fields are redacted so that
 * passwords, tokens and cookies never reach the logs, even if a developer logs a whole object.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'shopwave-api', env: env.NODE_ENV },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'password',
      'newPassword',
      'currentPassword',
      'token',
      'refreshToken',
      'accessToken',
      'code',
      'secret',
      'passwordHash',
      '*.password',
      '*.newPassword',
      '*.currentPassword',
      '*.token',
      '*.refreshToken',
      '*.accessToken',
      '*.code',
      '*.passwordHash',
    ],
    censor: '[REDACTED]',
  },
  // Pretty output only for an interactive development terminal. Containers and CI get JSON lines,
  // which log collectors can parse.
  transport:
    env.NODE_ENV === 'development' && process.stdout.isTTY
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } }
      : undefined,
});
