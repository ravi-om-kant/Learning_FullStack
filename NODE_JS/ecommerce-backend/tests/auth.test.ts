import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closePool,
  createUser,
  drainOutbox,
  http,
  loginAs,
  memoryEmails,
  memorySms,
  nextIp,
  resetDatabase,
  tokenFromEmail,
  uid,
} from './helpers.js';

describe('authentication', () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  afterAll(closePool);

  it('registers, sends a verification email, verifies it once, and logs in', async () => {
    const email = `shopper-${uid()}@test.shopwave`;
    const registered = await http('post', '/api/v1/auth/register', {
      body: { name: 'New Shopper', email, password: 'Sturdy-Pass-42' },
    });
    expect(registered.status).toBe(202);

    await drainOutbox();
    const token = tokenFromEmail('Verify your email', email);

    const verified = await http('post', '/api/v1/auth/verify-email', { body: { token } });
    expect(verified.status).toBe(200);
    expect(verified.body.data.verified).toBe(true);

    const replay = await http('post', '/api/v1/auth/verify-email', { body: { token } });
    expect(replay.status).toBe(422);
    expect(replay.body.error.code).toBe('INVALID_TOKEN');

    const session = await loginAs(email, 'Sturdy-Pass-42');
    expect(session.user.role).toBe('CUSTOMER');
  });

  it('answers the same way for an email that is already registered, so the API does not reveal accounts', async () => {
    const existing = await createUser({ email: `taken-${uid()}@test.shopwave` });
    const response = await http('post', '/api/v1/auth/register', {
      body: { name: 'Someone', email: existing.email, password: 'Another-Pass-9' },
    });
    expect(response.status).toBe(202);
    await drainOutbox();
    expect(memoryEmails.some((mail) => mail.subject.includes('already has an account') || mail.subject.includes('register'))).toBe(true);
  });

  it('rejects a wrong password with a generic message', async () => {
    const user = await createUser({ password: 'Right-Pass-123' });
    const response = await http('post', '/api/v1/auth/login', { body: { email: user.email, password: 'wrong-pass-1' } });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(response.body.error.message).toBe('Email or password is incorrect');
  });

  it('locks the account after five failed sign-ins', async () => {
    const user = await createUser({ password: 'Right-Pass-123' });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await http('post', '/api/v1/auth/login', { body: { email: user.email, password: 'nope-nope-1' } });
      expect(failed.status).toBe(401);
    }
    const locked = await http('post', '/api/v1/auth/login', { body: { email: user.email, password: 'Right-Pass-123' } });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rotates refresh tokens, and revokes the whole session when an old token is replayed', async () => {
    const user = await createUser({ password: 'Rotate-Pass-1' });
    const first = await loginAs(user.email, 'Rotate-Pass-1');

    const rotated = await http('post', '/api/v1/auth/refresh', { body: { refreshToken: first.refreshToken } });
    expect(rotated.status).toBe(200);
    const second = rotated.body.data.refreshToken as string;
    expect(second).not.toBe(first.refreshToken);

    // An attacker replays the token that was already used.
    const replay = await http('post', '/api/v1/auth/refresh', { body: { refreshToken: first.refreshToken } });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSED');

    // The legitimate newest token is dead as well, and so is the access token of that session.
    const afterReuse = await http('post', '/api/v1/auth/refresh', { body: { refreshToken: second } });
    expect(afterReuse.status).toBe(401);
    const me = await http('get', '/api/v1/users/me', { token: rotated.body.data.accessToken as string });
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('SESSION_REVOKED');
  });

  it('logs out a session and immediately blocks its access token', async () => {
    const user = await createUser({ password: 'Logout-Pass-1' });
    const session = await loginAs(user.email, 'Logout-Pass-1');

    const loggedOut = await http('post', '/api/v1/auth/logout', { body: { refreshToken: session.refreshToken } });
    expect(loggedOut.status).toBe(204);

    const me = await http('get', '/api/v1/users/me', { token: session.token });
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('SESSION_REVOKED');
  });

  it('resets a forgotten password and signs out every existing session', async () => {
    const user = await createUser({ password: 'Old-Pass-111' });
    const device = await loginAs(user.email, 'Old-Pass-111');

    const requested = await http('post', '/api/v1/auth/forgot-password', { body: { email: user.email } });
    expect(requested.status).toBe(202);
    await drainOutbox();
    const token = tokenFromEmail('Reset your', user.email);

    const reset = await http('post', '/api/v1/auth/reset-password', { body: { token, password: 'New-Pass-222' } });
    expect(reset.status).toBe(200);

    const oldDevice = await http('get', '/api/v1/users/me', { token: device.token });
    expect(oldDevice.status).toBe(401);

    const reused = await http('post', '/api/v1/auth/reset-password', { body: { token, password: 'Another-Pass-3' } });
    expect(reused.status).toBe(422);

    const relogin = await http('post', '/api/v1/auth/login', { body: { email: user.email, password: 'New-Pass-222' } });
    expect(relogin.status).toBe(200);
  });

  it('gives the same answer to forgot-password for unknown emails', async () => {
    const response = await http('post', '/api/v1/auth/forgot-password', { body: { email: `ghost-${uid()}@test.shopwave` } });
    expect(response.status).toBe(202);
    await drainOutbox();
    expect(memoryEmails.some((mail) => mail.subject.includes('Reset your'))).toBe(false);
  });

  it('signs in with a one-time code sent by SMS', async () => {
    const phone = `+1415555${String(Math.floor(1000 + Math.random() * 8999))}`;
    const requested = await http('post', '/api/v1/auth/otp/request', { body: { phone } });
    expect(requested.status).toBe(202);
    await drainOutbox();

    const sms = memorySms.find((message) => message.to === phone);
    const code = /code is (\d{6})/.exec(sms?.body ?? '')?.[1];
    expect(code).toBeDefined();

    const wrongCode = code === '000000' ? '111111' : '000000';
    const wrong = await http('post', '/api/v1/auth/otp/verify', { body: { phone, code: wrongCode } });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('OTP_INVALID');

    const ok = await http('post', '/api/v1/auth/otp/verify', { body: { phone, code } });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.phone).toBe(phone);
    expect(ok.body.data.accessToken).toBeTruthy();

    const reused = await http('post', '/api/v1/auth/otp/verify', { body: { phone, code } });
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('OTP_EXPIRED');
  });

  it('blocks suspended accounts from signing in', async () => {
    const user = await createUser({ status: 'SUSPENDED', password: 'Blocked-Pass-1' });
    const response = await http('post', '/api/v1/auth/login', { body: { email: user.email, password: 'Blocked-Pass-1' } });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('rate limits sign-in attempts per client address', async () => {
    const ip = nextIp();
    let last = 0;
    for (let attempt = 0; attempt < 31 && last !== 429; attempt += 1) {
      const response = await http('post', '/api/v1/auth/login', {
        ip,
        body: { email: `spray-${attempt}-${uid()}@test.shopwave`, password: 'whatever-1' },
      });
      last = response.status;
      if (last === 429) {
        expect(response.body.error.code).toBe('RATE_LIMITED');
      }
    }
    expect(last).toBe(429);
  });
});
