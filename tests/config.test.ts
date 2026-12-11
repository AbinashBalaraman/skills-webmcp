import { describe, it, expect } from 'vitest';
import { loadConfig, describeConfig } from '../server/config.js';

describe('configuration', () => {
  it('uses safe defaults', () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.env).toBe('development');
    expect(config.port).toBe(3000);
    expect(config.allowUnlicensed).toBe(false);
    expect(config.adminToken).toBe('');
    expect(config.enableAdminApi).toBe(true);
    expect(config.mcpAllowedOrigins).toEqual([]);
  });

  it('parses booleans without the z.coerce.boolean("false") trap', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      ALLOW_UNLICENSED: 'false',
      ENABLE_GITHUB_INGEST: '0',
      TRUST_PROXY: 'yes',
    } as NodeJS.ProcessEnv);
    expect(config.allowUnlicensed).toBe(false);
    expect(config.enableGithubIngest).toBe(false);
    expect(config.trustProxy).toBe(true);
  });

  it('clamps numeric values', () => {
    const config = loadConfig({
      PORT: '999999',
      RATE_LIMIT_PER_MINUTE: '-5',
      RATE_LIMIT_BURST: '0',
      MAX_BODY_BYTES: '1',
    } as NodeJS.ProcessEnv);
    expect(config.port).toBe(65535);
    expect(config.rateLimit.perMinute).toBe(0);
    expect(config.rateLimit.enabled).toBe(false);
    expect(config.rateLimit.burst).toBe(1);
    expect(config.maxBodyBytes).toBe(1024);
  });

  it('derives the MCP origin allowlist from APP_URL', () => {
    const config = loadConfig({ APP_URL: 'https://skills.example.com' } as NodeJS.ProcessEnv);
    expect(config.mcpAllowedOrigins).toEqual(['https://skills.example.com']);
  });

  it('splits comma-separated origins', () => {
    const config = loadConfig({
      MCP_ALLOWED_ORIGINS: 'https://a.example, https://b.example ,',
    } as NodeJS.ProcessEnv);
    expect(config.mcpAllowedOrigins).toEqual(['https://a.example', 'https://b.example']);
  });

  it('never exposes secrets in the redacted description', () => {
    const config = loadConfig({
      ADMIN_TOKEN: 'super-secret-admin-token',
      GITHUB_TOKEN: 'ghp_super_secret',
    } as NodeJS.ProcessEnv);
    const described = JSON.stringify(describeConfig(config));
    expect(described).not.toContain('super-secret-admin-token');
    expect(described).not.toContain('ghp_super_secret');
    expect(described).toContain('"adminTokenConfigured":true');
  });
});
