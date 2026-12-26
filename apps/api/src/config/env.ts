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

const booleanDefaultTrueSchema = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

export const moderationEnvSchema = z.object({
  GEMINI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(0).default(400),
  GEMINI_SUMMARY_DAILY_LIMIT: z.coerce.number().int().min(0).max(320).optional(),
  GEMINI_MODERATION_RESERVE: z.coerce.number().int().min(0).default(100),
  GEMINI_LIFETIME_REQUEST_LIMIT: z.coerce.number().int().min(0).optional(),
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

export const commentaryEnvSchema = z.object({
  AI_COMMENTARY_ENABLED: booleanFlagSchema,
  AI_COMMENTARY_PROVIDER: z.enum(['gemini', 'cloudflare', 'disabled']).optional(),
  AI_COMMENTARY_MODEL: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,63}$/i, 'Invalid Gemini model identifier.')
    .default('gemini-3.5-flash-lite'),
  CLOUDFLARE_ACCOUNT_ID: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  CLOUDFLARE_API_TOKEN: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  CLOUDFLARE_AI_MODEL: z.string().trim().default('@cf/ibm-granite/granite-4.0-h-micro'),
  CLOUDFLARE_DAILY_NEURON_LIMIT: z.coerce.number().min(0).max(50_000).default(8000),
  AI_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(10_000).default(8000),
  AI_COMMENTARY_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  AI_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(6).default(2),
  AI_COMMENTARY_MAX_BATCH_WAIT_MS: z.coerce.number().int().min(0).max(15_000).default(2800),
  AI_COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  AI_COMMENTARY_RETRY_BASE_MS: z.coerce.number().int().min(100).max(30_000).default(2000),
  AI_COMMENTARY_RETRY_MAX_MS: z.coerce.number().int().min(500).max(120_000).default(30_000),
  AI_COMMENTARY_LEASE_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),
  AI_COMMENTARY_POLL_MS: z.coerce.number().int().min(500).max(60_000).default(5000),
  AI_COMMENTARY_MAX_JOB_AGE_MS: z.coerce.number().int().min(5_000).max(600_000).default(90_000),
});

export const askEnvSchema = z.object({
  ASK_AI_ENABLED: booleanDefaultTrueSchema,
  ASK_AI_MODEL: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,63}$/i, 'Invalid Gemini model identifier.')
    .default('gemini-3.5-flash-lite'),
  ASK_AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(10000),
  ASK_AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  ASK_RATE_LIMIT_GUEST: z.coerce.number().int().min(1).max(120).default(10),
  ASK_RATE_LIMIT_USER: z.coerce.number().int().min(1).max(240).default(20),
});

export const pushEnvSchema = z.object({
  PUSH_NOTIFICATIONS_ENABLED: booleanFlagSchema,
  PUSH_VAPID_PUBLIC_KEY: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  PUSH_VAPID_PRIVATE_KEY: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  PUSH_VAPID_SUBJECT: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  PUSH_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  PUSH_WORKER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(3),
  PUSH_WORKER_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(5000),
  PUSH_WORKER_LEASE_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),
  PUSH_WORKER_POLL_MS: z.coerce.number().int().min(500).max(60_000).default(5000),
  PUSH_WORKER_MAX_JOB_AGE_MS: z.coerce.number().int().min(5_000).max(300_000).default(60_000),
  PUSH_MAX_SUBSCRIPTIONS_PER_USER: z.coerce.number().int().min(1).max(20).default(5),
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
  ...commentaryEnvSchema.shape,
  ...askEnvSchema.shape,
  INNINGS_SUMMARY_ENABLED: booleanDefaultTrueSchema,
  INNINGS_SUMMARY_MODEL: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,63}$/i, 'Invalid Gemini model identifier.')
    .default('gemini-3.5-flash-lite'),
  INNINGS_SUMMARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(10_000),
  INNINGS_SUMMARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(2),
  INNINGS_SUMMARY_LEASE_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),
  INNINGS_SUMMARY_POLL_MS: z.coerce.number().int().min(500).max(60_000).default(3_000),
  INNINGS_SUMMARY_RETRY_BASE_MS: z.coerce.number().int().min(100).max(30_000).default(2_000),
  INNINGS_SUMMARY_RETRY_MAX_MS: z.coerce.number().int().min(500).max(120_000).default(20_000),
  ...pushEnvSchema.shape,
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
  geminiDailyRequestLimit?: number;
  geminiSummaryDailyLimit?: number;
  geminiModerationReserve?: number;
  geminiLifetimeRequestLimit?: number;
  aiProvider: AiProviderConfig;
  geminiApiKey?: string;
  aiModerationModel: string;
  aiModerationTimeoutMs: number;
  aiModerationMaxConcurrency: number;
  aiCommentaryEnabled: boolean;
  aiCommentaryProvider: 'gemini' | 'cloudflare' | 'disabled';
  aiCommentaryModel: string;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  cloudflareAiModel: string;
  cloudflareDailyNeuronLimit: number;
  aiCommentaryTimeoutMs: number;
  aiCommentaryMaxConcurrency: number;
  aiCommentaryBatchSize: number;
  aiCommentaryMaxBatchWaitMs: number;
  aiCommentaryMaxAttempts: number;
  aiCommentaryRetryBaseMs: number;
  aiCommentaryRetryMaxMs: number;
  aiCommentaryLeaseMs: number;
  aiCommentaryPollMs: number;
  aiCommentaryMaxJobAgeMs: number;
  askAiEnabled: boolean;
  askAiModel: string;
  askAiTimeoutMs: number;
  askAiMaxConcurrency: number;
  askRateLimitGuest: number;
  askRateLimitUser: number;
  inningsSummaryEnabled: boolean;
  inningsSummaryModel: string;
  inningsSummaryTimeoutMs: number;
  inningsSummaryMaxAttempts: number;
  inningsSummaryLeaseMs: number;
  inningsSummaryPollMs: number;
  inningsSummaryRetryBaseMs: number;
  inningsSummaryRetryMaxMs: number;
  pushNotificationsEnabled: boolean;
  pushVapidPublicKey?: string;
  pushVapidPrivateKey?: string;
  pushVapidSubject?: string;
  pushWorkerConcurrency: number;
  pushWorkerMaxAttempts: number;
  pushWorkerTimeoutMs: number;
  pushWorkerLeaseMs: number;
  pushWorkerPollMs: number;
  pushWorkerMaxJobAgeMs: number;
  pushMaxSubscriptionsPerUser: number;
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
    geminiDailyRequestLimit: data.GEMINI_DAILY_REQUEST_LIMIT,
    geminiSummaryDailyLimit: data.GEMINI_SUMMARY_DAILY_LIMIT,
    geminiModerationReserve: data.GEMINI_MODERATION_RESERVE,
    geminiLifetimeRequestLimit: data.GEMINI_LIFETIME_REQUEST_LIMIT,
    aiProvider: data.AI_PROVIDER,
    geminiApiKey: data.GEMINI_API_KEY,
    aiModerationModel: data.AI_MODERATION_MODEL,
    aiModerationTimeoutMs: data.AI_MODERATION_TIMEOUT_MS,
    aiModerationMaxConcurrency: data.AI_MODERATION_MAX_CONCURRENCY,
    aiCommentaryEnabled: data.AI_COMMENTARY_ENABLED,
    aiCommentaryProvider: data.AI_COMMENTARY_PROVIDER ?? data.AI_PROVIDER,
    aiCommentaryModel: data.AI_COMMENTARY_MODEL,
    cloudflareAccountId: data.CLOUDFLARE_ACCOUNT_ID,
    cloudflareApiToken: data.CLOUDFLARE_API_TOKEN,
    cloudflareAiModel: data.CLOUDFLARE_AI_MODEL,
    cloudflareDailyNeuronLimit: data.CLOUDFLARE_DAILY_NEURON_LIMIT,
    aiCommentaryTimeoutMs: data.AI_COMMENTARY_TIMEOUT_MS,
    aiCommentaryMaxConcurrency: data.AI_COMMENTARY_MAX_CONCURRENCY,
    aiCommentaryBatchSize: data.AI_COMMENTARY_BATCH_SIZE,
    aiCommentaryMaxBatchWaitMs: data.AI_COMMENTARY_MAX_BATCH_WAIT_MS,
    aiCommentaryMaxAttempts: data.AI_COMMENTARY_MAX_ATTEMPTS,
    aiCommentaryRetryBaseMs: data.AI_COMMENTARY_RETRY_BASE_MS,
    aiCommentaryRetryMaxMs: data.AI_COMMENTARY_RETRY_MAX_MS,
    aiCommentaryLeaseMs: data.AI_COMMENTARY_LEASE_MS,
    aiCommentaryPollMs: data.AI_COMMENTARY_POLL_MS,
    aiCommentaryMaxJobAgeMs: data.AI_COMMENTARY_MAX_JOB_AGE_MS,
    askAiEnabled: data.ASK_AI_ENABLED,
    askAiModel: data.ASK_AI_MODEL,
    askAiTimeoutMs: data.ASK_AI_TIMEOUT_MS,
    askAiMaxConcurrency: data.ASK_AI_MAX_CONCURRENCY,
    askRateLimitGuest: data.ASK_RATE_LIMIT_GUEST,
    askRateLimitUser: data.ASK_RATE_LIMIT_USER,
    inningsSummaryEnabled: data.INNINGS_SUMMARY_ENABLED,
    inningsSummaryModel: data.INNINGS_SUMMARY_MODEL,
    inningsSummaryTimeoutMs: data.INNINGS_SUMMARY_TIMEOUT_MS,
    inningsSummaryMaxAttempts: data.INNINGS_SUMMARY_MAX_ATTEMPTS,
    inningsSummaryLeaseMs: data.INNINGS_SUMMARY_LEASE_MS,
    inningsSummaryPollMs: data.INNINGS_SUMMARY_POLL_MS,
    inningsSummaryRetryBaseMs: data.INNINGS_SUMMARY_RETRY_BASE_MS,
    inningsSummaryRetryMaxMs: data.INNINGS_SUMMARY_RETRY_MAX_MS,
    pushNotificationsEnabled: data.PUSH_NOTIFICATIONS_ENABLED,
    pushVapidPublicKey: data.PUSH_VAPID_PUBLIC_KEY,
    pushVapidPrivateKey: data.PUSH_VAPID_PRIVATE_KEY,
    pushVapidSubject: data.PUSH_VAPID_SUBJECT,
    pushWorkerConcurrency: data.PUSH_WORKER_CONCURRENCY,
    pushWorkerMaxAttempts: data.PUSH_WORKER_MAX_ATTEMPTS,
    pushWorkerTimeoutMs: data.PUSH_WORKER_TIMEOUT_MS,
    pushWorkerLeaseMs: data.PUSH_WORKER_LEASE_MS,
    pushWorkerPollMs: data.PUSH_WORKER_POLL_MS,
    pushWorkerMaxJobAgeMs: data.PUSH_WORKER_MAX_JOB_AGE_MS,
    pushMaxSubscriptionsPerUser: data.PUSH_MAX_SUBSCRIPTIONS_PER_USER,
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
