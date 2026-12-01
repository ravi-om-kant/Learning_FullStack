import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment configuration, validated once at startup.
 * If a required value is missing or malformed, the process fails fast with a clear message
 * instead of failing later in the middle of a request.
 */

/** Reads "true"/"false" from the environment. An empty value means "use the fallback". */
const flag = (fallback: boolean) =>
  z
    .preprocess((value) => (value === '' ? undefined : value), z.enum(['true', 'false']).optional())
    .transform((value) => (value === undefined ? fallback : value === 'true'));

/** Reads a comma-separated list such as CORS_ORIGINS. */
const commaList = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    );

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_NAME: z.string().min(1).default('ShopWave'),
  APP_URL: z.url().default('http://localhost:4000'),
  CORS_ORIGINS: commaList('http://localhost:3000,http://localhost:4001'),
  TRUST_PROXY: flag(false),
  // Multiplies every rate limit. Keep 1 in production. Raise it locally to re-run API test suites often.
  RATE_LIMIT_SCALE: z.coerce.number().min(0.1).max(1000).default(1),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  UPSTASH_REDIS_REST_URL: z.url({ message: 'UPSTASH_REDIS_REST_URL must be a URL' }),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1, 'UPSTASH_REDIS_REST_TOKEN is required'),
  REDIS_KEY_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9:_-]+$/, 'letters, digits, colon, underscore or dash only')
    .default('ecom'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('shopwave-api'),
  JWT_AUDIENCE: z.string().min(1).default('shopwave-web'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  EMAIL_PROVIDER: z.enum(['ethereal', 'smtp', 'console', 'memory']).default('console'),
  EMAIL_FROM: z.string().min(1).default('ShopWave <no-reply@shopwave.test>'),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: flag(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),

  SMS_PROVIDER: z.enum(['console', 'textbelt', 'twilio', 'memory']).default('console'),
  TEXTBELT_KEY: z.string().default('textbelt'),
  TWILIO_ACCOUNT_SID: z.string().default(''),
  TWILIO_AUTH_TOKEN: z.string().default(''),
  TWILIO_FROM_NUMBER: z.string().default(''),

  PAYMENT_PROVIDER: z.enum(['mock', 'stripe']).default('mock'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16, 'PAYMENT_WEBHOOK_SECRET must be at least 16 characters').default('dev-only-webhook-secret'),
  STRIPE_SECRET_KEY: z.string().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().default(''),

  STORAGE_DIR: z.string().min(1).default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(25).default(5),
  CURRENCY: z.string().regex(/^[A-Z]{3}$/, 'use a 3-letter ISO currency code').default('USD'),
  TAX_RATE_BPS: z.coerce.number().int().min(0).max(5000).default(1000),
  SHIPPING_FEE_CENTS: z.coerce.number().int().min(0).default(599),
  FREE_SHIPPING_THRESHOLD_CENTS: z.coerce.number().int().min(0).default(5000),
  ORDER_PAYMENT_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  RUN_WORKER_IN_API: flag(true),
  COMPANY_NAME: z.string().min(1).default('ShopWave Demo Store'),
});

/** Cross-field rules: things that are only required for some provider choices. */
const schema = baseSchema.superRefine((cfg, ctx) => {
  const need = (condition: boolean, path: keyof typeof cfg, message: string) => {
    if (condition) ctx.addIssue({ code: 'custom', path: [path], message });
  };

  if (cfg.NODE_ENV === 'production') {
    need(cfg.JWT_ACCESS_SECRET.includes('change'), 'JWT_ACCESS_SECRET', 'replace the placeholder secret before running in production');
    need(cfg.EMAIL_PROVIDER === 'ethereal' || cfg.EMAIL_PROVIDER === 'memory', 'EMAIL_PROVIDER', 'ethereal and memory are for development only');
    need(cfg.PAYMENT_PROVIDER === 'mock', 'PAYMENT_PROVIDER', 'the mock payment provider is for development only');
  }
  need(cfg.EMAIL_PROVIDER === 'smtp' && cfg.SMTP_HOST === '', 'SMTP_HOST', 'required when EMAIL_PROVIDER=smtp');
  need(cfg.SMS_PROVIDER === 'twilio' && (cfg.TWILIO_ACCOUNT_SID === '' || cfg.TWILIO_AUTH_TOKEN === '' || cfg.TWILIO_FROM_NUMBER === ''), 'TWILIO_ACCOUNT_SID', 'Twilio needs SID, auth token and from number');
  need(cfg.PAYMENT_PROVIDER === 'stripe' && (cfg.STRIPE_SECRET_KEY === '' || cfg.STRIPE_WEBHOOK_SECRET === ''), 'STRIPE_SECRET_KEY', 'Stripe needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET');
});

function loadEnv() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export type Env = z.infer<typeof schema>;
export const env: Env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
