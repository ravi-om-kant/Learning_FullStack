import { Router, type Response } from 'express';
import { isProduction } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { clientContext, requireAuth } from '../../lib/http.js';
import { parseOrThrow, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { rateLimitByIp } from '../../middleware/rateLimit.js';
import * as schemas from './auth.schemas.js';
import * as service from './auth.service.js';
import { requestOtp } from './otp.js';
import { rotateRefreshToken, type IssuedSession } from './sessions.js';

/**
 * HTTP layer for /api/v1/auth. Validates input, applies rate limits and calls the service.
 * The refresh token travels in an HttpOnly cookie for browsers, and it can also be sent in the JSON body for API clients.
 */

const REFRESH_COOKIE = 'refresh_token';
const COOKIE_PATH = '/api/v1/auth';

function setRefreshCookie(res: Response, session: IssuedSession): void {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    httpOnly: true, // not readable by JavaScript, so XSS cannot steal it
    secure: isProduction, // HTTPS only in production
    sameSite: 'strict', // not sent on cross-site requests (CSRF defence)
    path: COOKIE_PATH, // only sent to the auth endpoints
    expires: session.refreshTokenExpiresAt,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: isProduction, sameSite: 'strict', path: COOKIE_PATH });
}

function tokenBody(session: IssuedSession) {
  return {
    accessToken: session.accessToken,
    tokenType: 'Bearer',
    expiresIn: session.accessTokenExpiresIn,
    refreshToken: session.refreshToken,
    sessionId: session.sessionId,
  };
}

export const authRouter = Router();

authRouter.post('/register', rateLimitByIp('auth-register', 10, '1 h'), async (req, res) => {
  const input = parseOrThrow(schemas.registerSchema, req.body);
  res.status(202).json({ data: await service.register(input) });
});

authRouter.post('/verify-email', rateLimitByIp('auth-verify', 30, '15 m'), async (req, res) => {
  const { token } = parseOrThrow(schemas.verifyEmailSchema, req.body);
  res.json({ data: await service.verifyEmail(token) });
});

// The verification link in the email is a GET, so a browser can open it directly.
authRouter.get('/verify-email', rateLimitByIp('auth-verify', 30, '15 m'), async (req, res) => {
  const { token } = parseOrThrow(schemas.verifyEmailSchema, req.query);
  res.json({ data: await service.verifyEmail(token) });
});

authRouter.post('/resend-verification', rateLimitByIp('auth-resend', 20, '1 h'), async (req, res) => {
  const { email } = parseOrThrow(schemas.resendVerificationSchema, req.body);
  res.status(202).json({ data: await service.resendVerification(email) });
});

authRouter.post('/login', rateLimitByIp('auth-login', 30, '15 m'), async (req, res) => {
  const input = parseOrThrow(schemas.loginSchema, req.body);
  const { user, session } = await service.login(input, clientContext(req));
  setRefreshCookie(res, session);
  res.json({ data: { user, ...tokenBody(session) } });
});

authRouter.post('/otp/request', rateLimitByIp('auth-otp-ip', 20, '1 h'), async (req, res) => {
  const { phone } = parseOrThrow(schemas.otpRequestSchema, req.body);
  res.status(202).json({ data: await requestOtp(phone) });
});

authRouter.post('/otp/verify', rateLimitByIp('auth-otp-verify', 30, '15 m'), async (req, res) => {
  const { phone, code } = parseOrThrow(schemas.otpVerifySchema, req.body);
  const { user, session } = await service.loginWithOtp(phone, code, clientContext(req));
  setRefreshCookie(res, session);
  res.json({ data: { user, ...tokenBody(session) } });
});

authRouter.post('/refresh', rateLimitByIp('auth-refresh', 60, '15 m'), async (req, res) => {
  const body = parseOrThrow(schemas.refreshSchema, req.body ?? {});
  const raw: unknown = body.refreshToken ?? req.cookies?.[REFRESH_COOKIE];
  if (typeof raw !== 'string' || raw.length < 20) {
    throw Errors.unauthenticated('Refresh token is missing', 'INVALID_REFRESH');
  }
  const session = await rotateRefreshToken(raw, clientContext(req));
  setRefreshCookie(res, session);
  res.json({ data: tokenBody(session) });
});

authRouter.post('/logout', async (req, res) => {
  const body = parseOrThrow(schemas.refreshSchema, req.body ?? {});
  const raw: unknown = body.refreshToken ?? req.cookies?.[REFRESH_COOKIE];
  if (typeof raw === 'string') {
    await service.logoutByRefreshToken(raw);
  }
  clearRefreshCookie(res);
  res.status(204).end();
});

authRouter.post('/logout-all', authenticate, async (req, res) => {
  const who = requireAuth(req);
  const signedOut = await service.logoutAll(who.userId);
  clearRefreshCookie(res);
  res.json({ data: { signedOutSessions: signedOut } });
});

authRouter.post('/forgot-password', rateLimitByIp('auth-forgot-ip', 20, '1 h'), async (req, res) => {
  const { email } = parseOrThrow(schemas.forgotPasswordSchema, req.body);
  res.status(202).json({ data: await service.requestPasswordReset(email) });
});

authRouter.post('/reset-password', rateLimitByIp('auth-reset-ip', 20, '1 h'), async (req, res) => {
  const { token, password } = parseOrThrow(schemas.resetPasswordSchema, req.body);
  res.json({ data: await service.resetPassword(token, password) });
});

authRouter.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = parseOrThrow(schemas.changePasswordSchema, req.body);
  const who = requireAuth(req);
  res.json({ data: await service.changePassword(who.userId, who.sessionId, currentPassword, newPassword) });
});

authRouter.get('/sessions', authenticate, async (req, res) => {
  const who = requireAuth(req);
  res.json({ data: await service.listSessions(who.userId, who.sessionId) });
});

authRouter.delete('/sessions/:id', authenticate, async (req, res) => {
  const sessionId = parseOrThrow(uuidParam, req.params.id);
  const who = requireAuth(req);
  res.json({ data: await service.revokeOwnSession(who.userId, sessionId) });
});
