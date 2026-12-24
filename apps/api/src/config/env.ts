import { z } from 'zod';

const trustProxySchema = z
  .string()
  .optional()
  .transform((val) => {
    if (val === undefined || val === '' || val === 'false' || val === '0') {
      return false as const;
    }
    if (val === 'true') {
      return true as const;
    }
    if (/^\d+$/.test(val)) {
      return Number(val);
    }
    return val;
  });

// Numeric strings are interpreted as milliseconds by jsonwebtoken. Require a
// unit and pass whole seconds to the signer instead.
const secondsPerUnit: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const tokenLifetime = z
  .string()
  .trim()
  .default('1h')
  .transform((value, ctx) => {
    const match = /^([1-9]\d*)([smhdw])$/.exec(value);
    const seconds = match ? Number(match[1]) * secondsPerUnit[match[2]!]! : NaN;
    if (!Number.isSafeInteger(seconds + Math.floor(Date.now() / 1000))) {
      ctx.addIssue({
        code: 'custom',
        message: 'Expected a positive duration such as 30m, 1h or 7d.',
      });
      return z.NEVER;
    }
    return seconds;
  });

const booleanFlagSchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const moderationEnvSchema = z.object({
  AI_PROVIDER: z.enum(['gemini', 'disabled']).default('gemini'),
  GEMINI_API_KEY: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  AI_MODERATION_MODEL: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,63}$/i, 'Invalid Gemini model identifier.')
    .default('gemini-3.5-flash-lite'),
  AI_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(10_000).default(8000),
  AI_MODERATION_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
});

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z
    .string()
    .min(
      32,
      'JWT_SECRET must be at least 32 characters long. Generate one with: openssl rand -hex 32',
    ),
  JWT_EXPIRES_IN: tokenLifetime,
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: trustProxySchema,
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  READINESS_TIMEOUT_MS: z.coerce.number().int().min(100).max(10000).default(2000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SIMULATOR_ENABLED: booleanFlagSchema,
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(1000).max(2700).default(2500),
  SIMULATOR_MATCH_ID: z.string().trim().min(1).default('demo'),
  SIMULATOR_SEED: z.coerce.number().int().min(0).max(4294967295).default(20261221),
  SIMULATOR_RECOVERY_POLICY: z.enum(['fail', 'abort_and_restart']).default('fail'),
  ...moderationEnvSchema.shape,
});

export type SimulatorRecoveryPolicy = 'fail' | 'abort_and_restart';
export type AiProviderConfig = 'gemini' | 'disabled';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: number;
  clientOrigins: string[];
  trustProxy: boolean | number | string;
  authRateLimitWindowMs: number;
  authRateLimitMax: number;
  readinessTimeoutMs: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  simulatorMatchId: string;
  simulatorSeed: number;
  simulatorRecoveryPolicy: SimulatorRecoveryPolicy;
  aiProvider: AiProviderConfig;
  geminiApiKey?: string;
  aiModerationModel: string;
  aiModerationTimeoutMs: number;
  aiModerationMaxConcurrency: number;
}

export function loadAppConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const messages = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${messages}`);
  }

  const data = parsed.data;
  const clientOrigins = data.CLIENT_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return {
    nodeEnv: data.NODE_ENV,
    port: data.PORT,
    host: data.HOST,
    databaseUrl: data.DATABASE_URL,
    jwtSecret: data.JWT_SECRET,
    jwtExpiresIn: data.JWT_EXPIRES_IN,
    clientOrigins,
    trustProxy: data.TRUST_PROXY,
    authRateLimitWindowMs: data.AUTH_RATE_LIMIT_WINDOW_MS,
    authRateLimitMax: data.AUTH_RATE_LIMIT_MAX,
    readinessTimeoutMs: data.READINESS_TIMEOUT_MS,
    logLevel: data.LOG_LEVEL,
    simulatorEnabled: data.SIMULATOR_ENABLED,
    simulatorIntervalMs: data.SIMULATOR_INTERVAL_MS,
    simulatorMatchId: data.SIMULATOR_MATCH_ID,
    simulatorSeed: data.SIMULATOR_SEED,
    simulatorRecoveryPolicy: data.SIMULATOR_RECOVERY_POLICY,
    aiProvider: data.AI_PROVIDER,
    geminiApiKey: data.GEMINI_API_KEY,
    aiModerationModel: data.AI_MODERATION_MODEL,
    aiModerationTimeoutMs: data.AI_MODERATION_TIMEOUT_MS,
    aiModerationMaxConcurrency: data.AI_MODERATION_MAX_CONCURRENCY,
  };
}

export function getDatabaseUrl(source: NodeJS.ProcessEnv = process.env): string {
  const url = source.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL is required.');
  }
  return url;
}

export interface AdminSeedConfig {
  email: string;
  password: string;
}

export function getAdminSeedConfig(
  source: NodeJS.ProcessEnv = process.env,
): AdminSeedConfig | null {
  const email = source.ADMIN_EMAIL?.trim() ?? '';
  const password = source.ADMIN_PASSWORD ?? '';

  if (email.length === 0 && password.length === 0) {
    return null;
  }

  if (email.length === 0 || password.length === 0) {
    throw new Error(
      'Incomplete admin seed configuration: both ADMIN_EMAIL and ADMIN_PASSWORD must be provided together.',
    );
  }

  const emailCheck = z.string().email().safeParse(email);
  if (!emailCheck.success) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }

  if (password.length < 8 || password.length > 128) {
    throw new Error('ADMIN_PASSWORD must be between 8 and 128 characters.');
  }

  return {
    email: email.toLowerCase(),
    password,
  };
}
