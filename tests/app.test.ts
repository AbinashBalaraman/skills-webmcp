import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { SkillsRegistry } from '../server/skills-registry.js';
import { MCPServerEngine } from '../server/mcp-server.js';
import { WebMCPEngine } from '../server/webmcp-engine.js';
import { silentLogger } from '../server/logger.js';
import type { AgentSkill } from '../src/types.js';

const baseEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  RATE_LIMIT_PER_MINUTE: '0',
  ENABLE_ADMIN_API: 'true',
} as NodeJS.ProcessEnv;

function sampleSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: 'skill-docker-expert',
    name: 'Docker Expert',
    repoId: 'test-repo',
    repoName: 'acme/skills',
    category: 'DevOps & Cloud',
    description: 'Build, ship and debug Docker containers and Compose stacks safely.',
    tags: ['docker', 'containers', 'devops'],
    readmeContent:
      '# Docker Expert\n\nUse this skill when the user asks about Docker images, Compose, or container debugging.\n\n## Steps\n1. Inspect the Dockerfile.\n2. Build with a pinned base image.\n\n```bash\ndocker build -t app .\n```\n',
    frontmatter: { name: 'Docker Expert', description: 'Docker containers' },
    tools: [],
    isPinnedDirectTool: false,
    compatibility: ['claude', 'gemini'],
    pathInRepo: 'skills/docker-expert/SKILL.md',
    ...overrides,
  };
}

async function buildApp(env: NodeJS.ProcessEnv = baseEnv): Promise<{ app: Express; registry: SkillsRegistry; mcp: MCPServerEngine }> {
  const registry = new SkillsRegistry();
  registry.upsertSkill(sampleSkill());
  registry.upsertSkill(
    sampleSkill({
      id: 'skill-react-forms',
      name: 'React Forms',
      description: 'Accessible React forms with validation and optimistic updates.',
      tags: ['react', 'forms', 'frontend'],
      category: 'Frontend',
      readmeContent: '# React Forms\n\nBuild accessible forms with labels and error messages.\n',
      pathInRepo: 'skills/react-forms/SKILL.md',
    }),
  );
  const config = loadConfig(env);
  const mcp = new MCPServerEngine();
  const app = await createApp({
    config,
    registry,
    mcp,
    webmcp: WebMCPEngine.getInstance(),
    logger: silentLogger,
    withFrontend: false,
  });
  return { app, registry, mcp };
}

describe('HTTP app', () => {
  it('serves liveness and readiness', async () => {
    const { app } = await buildApp();
    const health = await request(app).get('/api/health').expect(200);
    expect(health.body).toMatchObject({ status: 'ok', service: 'skills-webmcp' });
    const ready = await request(app).get('/api/ready').expect(200);
    expect(ready.body.counts.skills).toBe(2);
  });

  it('adds security and request-id headers', async () => {
    const { app } = await buildApp();
    const res = await request(app).get('/api/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['permissions-policy']).toContain('tools=(self)');
  });

  it('paginates the catalog and never leaks a negative page', async () => {
    const { app } = await buildApp();
    const res = await request(app).get('/api/skills?page=-5&limit=-2').expect(200);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(1);
    expect(res.body.skills).toHaveLength(1);
  });

  it('searches through the WebMCP invoke endpoint', async () => {
    const { app } = await buildApp();
    const res = await request(app)
      .post('/api/webmcp/invoke')
      .send({ name: 'search_skills', args: { keyword: 'docker' } })
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.skills[0].id).toBe('skill-docker-expert');
  });

  it('loads the SKILL.md manual', async () => {
    const { app } = await buildApp();
    const res = await request(app)
      .post('/api/webmcp/invoke')
      .send({ name: 'get_skill_manual', args: { skillIdOrName: 'skill-docker-expert' } })
      .expect(200);
    expect(JSON.stringify(res.body)).toContain('# Docker Expert');
  });

  it('rejects an invoke without a tool name', async () => {
    const { app } = await buildApp();
    const res = await request(app).post('/api/webmcp/invoke').send({ args: {} }).expect(400);
    expect(res.body.success).toBe(false);
    expect(Array.isArray(res.body.availableTools)).toBe(true);
  });

  it('returns an ETag and 304 for unchanged SKILL.md', async () => {
    const { app } = await buildApp();
    const first = await request(app).get('/api/skills/skill-docker-expert/raw').expect(200);
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();
    await request(app).get('/api/skills/skill-docker-expert/raw').set('If-None-Match', etag).expect(304);
  });

  it('returns JSON 404s for unknown API routes', async () => {
    const { app } = await buildApp();
    const res = await request(app).get('/api/nope').expect(404);
    expect(res.body.error).toBe('not_found');
  });

  it('locks mutating routes in production when ADMIN_TOKEN is unset', async () => {
    const { app } = await buildApp({ ...baseEnv, NODE_ENV: 'production' });
    const res = await request(app)
      .post('/api/skills/toggle-pin')
      .send({ skillId: 'skill-docker-expert', pinned: true })
      .expect(403);
    expect(res.body.error).toBe('admin_api_locked');
  });

  it('accepts a valid admin token', async () => {
    const { app } = await buildApp({
      ...baseEnv,
      NODE_ENV: 'production',
      ADMIN_TOKEN: 'test-admin-token-1234567890',
    });
    await request(app)
      .post('/api/skills/toggle-pin')
      .set('Authorization', 'Bearer test-admin-token-1234567890')
      .send({ skillId: 'skill-docker-expert', pinned: true })
      .expect(200);
    await request(app)
      .post('/api/skills/toggle-pin')
      .set('Authorization', 'Bearer wrong-token')
      .send({ skillId: 'skill-docker-expert', pinned: false })
      .expect(401);
  });

  it('rate limits abusive clients', async () => {
    const { app } = await buildApp({
      ...baseEnv,
      RATE_LIMIT_PER_MINUTE: '1',
      RATE_LIMIT_BURST: '1',
    });
    await request(app).get('/api/skills').expect(200);
    const blocked = await request(app).get('/api/skills').expect(429);
    expect(blocked.body.error).toBe('rate_limit_exceeded');
  });


  it('serves JSON discovery on GET /api/mcp', async () => {
    const { app } = await buildApp();
    const res = await request(app).get('/api/mcp').expect(200);
    expect(res.body.protocolVersion).toBe('2025-11-25');
    expect(res.body.transports.streamableHttp).toContain('/api/mcp');
  });

  it('performs the MCP Streamable HTTP handshake and session lifecycle', async () => {
    const { app } = await buildApp();
    const init = await request(app)
      .post('/api/mcp')
      .set('Accept', 'application/json')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'vitest', version: '1' },
        },
      })
      .expect(200);
    const sessionId = init.headers['mcp-session-id'];
    expect(sessionId).toBeTruthy();
    expect(init.headers['mcp-protocol-version']).toBe('2025-11-25');
    expect(init.body.result.protocolVersion).toBe('2025-11-25');

    const notification = await request(app)
      .post('/api/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Mcp-Session-Id', sessionId)
      .set('MCP-Protocol-Version', '2025-11-25')
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      .expect(202);
    expect(notification.text).toBe('');

    const list = await request(app)
      .post('/api/mcp')
      .set('Accept', 'application/json')
      .set('Mcp-Session-Id', sessionId)
      .set('MCP-Protocol-Version', '2025-11-25')
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      .expect(200);
    expect(list.body.result.tools.length).toBeGreaterThan(0);

    await request(app)
      .delete('/api/mcp')
      .set('Mcp-Session-Id', sessionId)
      .set('MCP-Protocol-Version', '2025-11-25')
      .expect(200);

    const after = await request(app)
      .post('/api/mcp')
      .set('Accept', 'application/json')
      .set('Mcp-Session-Id', sessionId)
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
      .expect(404);
    expect(after.body.error).toBeTruthy();
  });

  it('rejects a missing session with 400 and a hostile Origin with 403', async () => {
    const { app } = await buildApp();
    const missing = await request(app)
      .post('/api/mcp')
      .set('Accept', 'application/json')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(400);
    expect(missing.body.error).toBeTruthy();

    await request(app)
      .post('/api/mcp')
      .set('Origin', 'https://evil.example')
      .set('Accept', 'application/json')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
      .expect(403);
  });


  it('validates repository ingestion identifiers before any network call', async () => {
    const { app } = await buildApp();
    const res = await request(app)
      .post('/api/skills/fetch-repo')
      .send({ owner: '../etc', repo: 'passwd' })
      .expect(400);
    expect(res.body.error).toBe('invalid_repository');
  });

  it('can disable GitHub ingestion', async () => {
    const { app } = await buildApp({ ...baseEnv, ENABLE_GITHUB_INGEST: 'false' });
    const res = await request(app)
      .post('/api/skills/fetch-repo')
      .send({ owner: 'acme', repo: 'skills' })
      .expect(403);
    expect(res.body.error).toBe('ingestion_disabled');
  });

  it('redacts secrets in the MCP log by default', async () => {
    const { app, mcp } = await buildApp();
    mcp.addLogEntry({
      type: 'request',
      method: 'tools/call',
      payload: { apiKey: 'super-secret', nested: { password: 'hunter2' } },
    });
    const res = await request(app).get('/api/mcp/logs').expect(200);
    expect(JSON.stringify(res.body)).not.toContain('super-secret');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    expect(JSON.stringify(res.body)).toContain('[redacted]');
  });

  it('never exposes secrets in /api/config', async () => {
    const { app } = await buildApp({
      ...baseEnv,
      ADMIN_TOKEN: 'admin-secret-value',
      GITHUB_TOKEN: 'ghp_secret_value',
    });
    const res = await request(app).get('/api/config').expect(200);
    expect(JSON.stringify(res.body)).not.toContain('admin-secret-value');
    expect(JSON.stringify(res.body)).not.toContain('ghp_secret_value');
  });

  it('serves LLM discovery documents', async () => {
    const { app } = await buildApp();
    const txt = await request(app).get('/llms.txt').expect(200);
    expect(txt.text).toContain('/api/webmcp/invoke');
    const robots = await request(app).get('/robots.txt').expect(200);
    expect(robots.text).toContain('User-agent');
    const openapi = await request(app).get('/openapi.json').expect(200);
    expect(openapi.body.openapi).toBe('3.1.0');
  });
});
