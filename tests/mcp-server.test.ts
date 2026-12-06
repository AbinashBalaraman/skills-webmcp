import { describe, it, expect, beforeAll } from 'vitest';
import { MCPServerEngine } from '../server/mcp-server.js';
import { skillsRegistry } from '../server/skills-registry.js';
import type { AgentSkill } from '../src/types.js';

const engine = new MCPServerEngine();

function sample(overrides: Partial<AgentSkill>): AgentSkill {
  return {
    id: 'skill-test-docker',
    name: 'Docker Deploy',
    repoId: 'test-repo',
    repoName: 'acme/skills',
    category: 'DevOps & Cloud',
    description: 'Deploy containers safely',
    tags: ['docker'],
    readmeContent: '# Docker Deploy\n\nBuild and run containers.\n',
    frontmatter: {},
    tools: [],
    isPinnedDirectTool: false,
    compatibility: ['claude'],
    pathInRepo: 'skills/docker/SKILL.md',
    ...overrides,
  };
}

beforeAll(() => {
  skillsRegistry.upsertSkill(sample({}));
  skillsRegistry.upsertSkill(
    sample({
      id: 'skill-test-react',
      name: 'React Patterns',
      category: 'Frontend',
      description: 'Compose React components',
      tags: ['react'],
      readmeContent: '# React Patterns\n\nPrefer composition.\n',
      pathInRepo: 'skills/react/SKILL.md',
    }),
  );
});

async function rpc(method: string, params: any = {}, id: number | string = 1) {
  return engine.handleRpcRequest({ jsonrpc: '2.0', id, method, params });
}

describe('MCP engine 2025-11-25', () => {
  it('negotiates the protocol version', async () => {
    const response = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(response.result.protocolVersion).toBe('2025-11-25');
    expect(response.result.capabilities.tools.listChanged).toBe(true);
    expect(response.result.serverInfo.name).toBe('skills-webmcp');
    expect(response.result.instructions).toContain('SKILL.md');
  });

  it('falls back to the latest version for an unknown version', async () => {
    const response = await rpc('initialize', { protocolVersion: '1999-01-01' });
    expect(response.result.protocolVersion).toBe('2025-11-25');
  });

  it('returns an empty result for ping and null for notifications', async () => {
    expect((await rpc('ping')).result).toEqual({});
    expect(await engine.handleRpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  });

  it('lists tool definitions with MCP 2025-11-25 fields', async () => {
    const response = await rpc('tools/list');
    expect(response.result.tools).toHaveLength(3);
    const search = response.result.tools.find((tool: any) => tool.name === 'search_agent_skills');
    expect(search.title).toBe('Search agent skills');
    expect(search.inputSchema.type).toBe('object');
    expect(search.outputSchema.type).toBe('object');
    expect(search.annotations.readOnlyHint).toBe(true);
    expect(response.result.tools.some((tool: any) => tool.name === 'get_skill_manual')).toBe(true);
  });

  it('calls a tool with structured content and text back-compat', async () => {
    const response = await rpc('tools/call', {
      name: 'search_agent_skills',
      arguments: { query: 'docker', limit: 2 },
    });
    expect(response.result.isError).toBe(false);
    expect(Array.isArray(response.result.content)).toBe(true);
    expect(response.result.content[0].type).toBe('text');
    expect(response.result.structuredContent.count).toBeGreaterThan(0);
    expect(response.result.structuredContent.skills[0].id).toBe('skill-test-docker');
  });

  it('returns a JSON-RPC error for an unknown tool', async () => {
    const response = await rpc('tools/call', { name: 'does_not_exist', arguments: {} });
    expect(response.error.code).toBe(-32602);
  });

  it('returns isError for a tool-level failure', async () => {
    const response = await rpc('tools/call', {
      name: 'get_skill_manual',
      arguments: { skillIdOrName: 'definitely-not-a-real-skill' },
    });
    expect(response.result.isError).toBe(true);
  });

  it('lists resources with pagination and templates', async () => {
    const list = await rpc('resources/list');
    expect(Array.isArray(list.result.resources)).toBe(true);
    const resource = list.result.resources.find((item: any) => item.uri.includes('skill-test-docker'));
    expect(resource.mimeType).toBe('text/markdown');

    const templates = await rpc('resources/templates/list');
    expect(templates.result.resourceTemplates[0].uriTemplate).toBe('skill://{repoId}/{skillId}');
  });

  it('reads a resource by URI', async () => {
    const response = await rpc('resources/read', { uri: 'skill://test-repo/skill-test-docker' });
    expect(response.result.contents[0].text).toContain('# Docker Deploy');
    expect(response.result.contents[0].mimeType).toBe('text/markdown');
  });

  it('rejects an unknown resource with -32002', async () => {
    const response = await rpc('resources/read', { uri: 'skill://test-repo/missing' });
    expect(response.error.code).toBe(-32002);
  });

  it('serves prompts and completions', async () => {
    const list = await rpc('prompts/list');
    expect(list.result.prompts[0].name).toBe('orchestrate_agent_skill');
    const prompt = await rpc('prompts/get', {
      name: 'orchestrate_agent_skill',
      arguments: { taskDescription: 'audit my repo' },
    });
    expect(prompt.result.messages[0].content.text).toContain('audit my repo');
    const completion = await rpc('completion/complete', {
      ref: { type: 'ref/prompt', name: 'orchestrate_agent_skill' },
      argument: { name: 'category', value: 'dev' },
    });
    expect(completion.result.completion.values).toContain('DevOps & Cloud');
  });

  it('validates logging levels', async () => {
    expect((await rpc('logging/setLevel', { level: 'info' })).result).toEqual({});
    const bad = await rpc('logging/setLevel', { level: 'chatty' });
    expect(bad.error.code).toBe(-32602);
  });

  it('returns method-not-found for unknown methods', async () => {
    const response = await rpc('does/not/exist');
    expect(response.error.code).toBe(-32601);
  });
});
