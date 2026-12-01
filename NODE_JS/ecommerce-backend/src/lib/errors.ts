/**
 * Application errors. Every error the API returns on purpose is an AppError with an HTTP status,
 * a stable machine-readable code (for clients to branch on) and a human-readable message.
 * Anything that is NOT an AppError is treated as a bug: it is logged and returned as a generic 500.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  badRequest: (message = 'The request is malformed', details?: unknown) =>
    new AppError(400, 'BAD_REQUEST', message, details),

  unauthenticated: (message = 'Authentication is required', code = 'UNAUTHENTICATED') =>
    new AppError(401, code, message),

  forbidden: (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') =>
    new AppError(403, code, message),

  notFound: (message = 'The requested resource was not found') => new AppError(404, 'NOT_FOUND', message),

  conflict: (message: string, code = 'CONFLICT', details?: unknown) => new AppError(409, code, message, details),

  validation: (message = 'Request validation failed', details?: unknown) =>
    new AppError(422, 'VALIDATION_ERROR', message, details),

  unprocessable: (code: string, message: string, details?: unknown) => new AppError(422, code, message, details),

  tooManyRequests: (message: string, retryAfterSeconds: number, code = 'RATE_LIMITED') =>
    new AppError(429, code, message, undefined, { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) }),

  unavailable: (message = 'The service is temporarily unavailable, please retry shortly') =>
    new AppError(503, 'SERVICE_UNAVAILABLE', message),
};

/** PostgreSQL unique-violation check. Drizzle may wrap the driver error, so look in both places. */
export function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
  return code === '23505';
}
