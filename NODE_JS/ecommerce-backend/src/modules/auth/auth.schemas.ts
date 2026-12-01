import { z } from 'zod';
import { isCommonPassword } from './password.js';

/**
 * Input schemas for auth. z.strictObject rejects unknown fields, so a client cannot sneak in
 * fields such as "role" or "status" (mass-assignment protection).
 */

const trimmedLower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export const emailField = z.preprocess(trimmedLower, z.email({ message: 'enter a valid email address' }).max(254));

/** NIST and OWASP guidance: long enough, not a known-bad password, and no forced composition rules. */
export const passwordField = z
  .string()
  .min(8, 'password must be at least 8 characters')
  .max(128, 'password must be at most 128 characters')
  .refine((value) => !isCommonPassword(value), 'this password is too common, choose another one');

/** E.164 phone format, for example +14155550123. */
export const phoneField = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'use international format, for example +14155550123');

const tokenField = z.string().min(20).max(200);

export const registerSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  email: emailField,
  password: passwordField,
});

export const loginSchema = z.strictObject({
  email: emailField,
  password: z.string().min(1).max(128),
});

export const refreshSchema = z.strictObject({
  refreshToken: tokenField.optional(),
});

export const verifyEmailSchema = z.strictObject({ token: tokenField });

export const resendVerificationSchema = z.strictObject({ email: emailField });

export const forgotPasswordSchema = z.strictObject({ email: emailField });

export const resetPasswordSchema = z.strictObject({
  token: tokenField,
  password: passwordField,
});

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordField,
});

export const otpRequestSchema = z.strictObject({ phone: phoneField });

export const otpVerifySchema = z.strictObject({
  phone: phoneField,
  code: z.string().regex(/^\d{6}$/, 'the code has 6 digits'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
