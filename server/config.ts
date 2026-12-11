import { z } from 'zod';

/**
 * Runtime configuration.
 *
 * Every value comes from the environment so the server can run unchanged on a
 * laptop, in Docker, on Render, or as a Vercel function. Secrets are never
 * logged; `describeConfig()` returns a redacted view.
 */

const booleanString = (defaultValue: boolean) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'])
    .optional()
    .transform((value) => {
      if (value === undefined) return defaultValue;
      return ['true', '1', 'yes', 'on'].includes(value);
    });

const csv = z
  .string()
  .optional()
  .transform((value) =>
    (value || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  );

const intFromEnv = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((value) => {
      const parsed = Number.parseInt(value ?? '', 10);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.min(Math.max(parsed, min), max);
    });

const rawSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: intFromEnv(3000, 1, 65535),
  APP_URL: z.string().trim().optional(),
  GITHUB_TOKEN: z.string().trim().optional(),
  ADMIN_TOKEN: z.string().trim().optional(),
  MCP_ALLOWED_ORIGINS: csv,
  CORS_ALLOWED_ORIGINS: csv,
  TRUST_PROXY: booleanString(false),
  RATE_LIMIT_PER_MINUTE: intFromEnv(240, 0, 100_000),
  RATE_LIMIT_BURST: intFromEnv(80, 1, 100_000),
  MAX_BODY_BYTES: intFromEnv(1_000_000, 1024, 25_000_000),
  ALLOW_UNLICENSED: booleanString(false),
  ENABLE_ADMIN_API: booleanString(true),
  ENABLE_GITHUB_INGEST: booleanString(true),
  ENABLE_VITE: booleanString(false),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  SYNC_INTERVAL_HOURS: intFromEnv(24, 1, 24 * 30),
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = rawSchema.parse(env);
  const isProduction = parsed.NODE_ENV === 'production';
  const mcpAllowedOrigins =
    parsed.MCP_ALLOWED_ORIGINS.length > 0
      ? parsed.MCP_ALLOWED_ORIGINS
      : parsed.APP_URL
        ? [parsed.APP_URL]
        : [];

  return {
    env: parsed.NODE_ENV,
    isProduction,
    isTest: parsed.NODE_ENV === 'test',
    port: parsed.PORT,
    appUrl: parsed.APP_URL || '',
    githubToken: parsed.GITHUB_TOKEN || '',
    adminToken: parsed.ADMIN_TOKEN || '',
    mcpAllowedOrigins,
    corsAllowedOrigins:
      parsed.CORS_ALLOWED_ORIGINS.length > 0 ? parsed.CORS_ALLOWED_ORIGINS : ['*'],
    trustProxy: parsed.TRUST_PROXY,
    rateLimit: {
      enabled: parsed.RATE_LIMIT_PER_MINUTE > 0,
      perMinute: parsed.RATE_LIMIT_PER_MINUTE,
      burst: parsed.RATE_LIMIT_BURST,
    },
    maxBodyBytes: parsed.MAX_BODY_BYTES,
    allowUnlicensed: parsed.ALLOW_UNLICENSED,
    enableAdminApi: parsed.ENABLE_ADMIN_API,
    enableGithubIngest: parsed.ENABLE_GITHUB_INGEST,
    enableVite: parsed.ENABLE_VITE,
    logLevel: parsed.LOG_LEVEL,
    syncIntervalHours: parsed.SYNC_INTERVAL_HOURS,
  };
}

export type LoadedConfig = ReturnType<typeof loadConfig>;

/** Safe-to-log configuration summary. Never includes secrets. */
export function describeConfig(config: LoadedConfig) {
  return {
    env: config.env,
    port: config.port,
    appUrl: config.appUrl || null,
    adminApi: config.enableAdminApi,
    adminTokenConfigured: Boolean(config.adminToken),
    githubTokenConfigured: Boolean(config.githubToken),
    githubIngest: config.enableGithubIngest,
    allowUnlicensed: config.allowUnlicensed,
    mcpAllowedOrigins: config.mcpAllowedOrigins,
    corsAllowedOrigins: config.corsAllowedOrigins,
    rateLimit: config.rateLimit.enabled
      ? `${config.rateLimit.perMinute}/min (burst ${config.rateLimit.burst})`
      : 'disabled',
    maxBodyBytes: config.maxBodyBytes,
    logLevel: config.logLevel,
  };
}
