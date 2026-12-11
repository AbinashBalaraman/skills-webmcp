// Human-style black-box audit of every SkillsWebMCP surface.
// No SDK: pure HTTP, so it can be run against any deployment with:
//   APP_URL=https://... node raw-check.mjs
const BASE = (process.env.APP_URL || 'http://127.0.0.1:3105').replace(/\/$/, '');
const PROTOCOL = '2025-11-25';
let pass = 0;
const failures = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    pass += 1;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures.push({ name, error: error?.message || String(error) });
    console.log(`FAIL  ${name} — ${error?.message || error}`);
  }
}

async function req(path, opts = {}) {
  const response = await fetch(`${BASE}${path}`, opts);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body, text };
}

const jsonHeaders = (extra = {}) => ({ 'Content-Type': 'application/json', Accept: 'application/json', ...extra });

async function mcp(body, { session, accept = 'application/json', version = PROTOCOL, origin } = {}) {
  const headers = jsonHeaders({ Accept: accept });
  if (session) headers['Mcp-Session-Id'] = session;
  if (version) headers['MCP-Protocol-Version'] = version;
  if (origin) headers.Origin = origin;
  return req('/api/mcp', { method: 'POST', headers, body: JSON.stringify(body) });
}

async function initSession() {
  const response = await mcp({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'raw-human-check', version: '1.0.0' },
    },
  });
  return {
    response,
    session: response.headers.get('mcp-session-id'),
    version: response.headers.get('mcp-protocol-version'),
  };
}

async function streamFirstChunk(path, headers, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}${path}`, { headers, signal: controller.signal });
    const reader = response.body.getReader();
    const { value } = await reader.read();
    return {
      status: response.status,
      headers: response.headers,
      text: new TextDecoder().decode(value || new Uint8Array()),
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

console.log(`\n== SkillsWebMCP human black-box audit ==\nTarget: ${BASE}\n`);

await check('GET /api/health', async () => {
  const { status, body } = await req('/api/health');
  assert(status === 200, `HTTP ${status}`);
  assert(body.service === 'skills-webmcp' && body.version === '2.0.0', JSON.stringify(body));
  return `${body.service} v${body.version}`;
});

let skillCount = 0;
await check('GET /api/ready (catalog loaded)', async () => {
  const { status, body } = await req('/api/ready');
  assert(status === 200, `HTTP ${status}`);
  skillCount = body.counts.skills;
  assert(skillCount > 1000, `only ${skillCount} skills`);
  return `${skillCount} skills / ${body.counts.repositories} repos / ${body.quarantined ?? body.counts.quarantined ?? 0} quarantined`;
});

await check('GET /api/catalog/stats', async () => {
  const { body } = await req('/api/catalog/stats');
  assert(body.totalSkills === skillCount, 'stats disagree with ready');
  assert(Object.keys(body.byCategory).length === 19, 'wrong category count');
  return `${Object.keys(body.byCategory).length} categories, avg quality ${body.averageQuality}`;
});

await check('GET /api/version + /openapi.json', async () => {
  const version = await req('/api/version');
  assert(version.body.version === '2.0.0', 'version mismatch');
  const openapi = await req('/openapi.json');
  assert(openapi.body.openapi === '3.1.0', 'OpenAPI version mismatch');
  return `v${version.body.version}, OpenAPI ${openapi.body.openapi}`;
});

await check('GET /llms.txt + /robots.txt', async () => {
  const llms = await req('/llms.txt');
  assert(llms.status === 200 && llms.text.includes('/api/webmcp/invoke'), 'llms.txt content');
  const robots = await req('/robots.txt');
  assert(robots.text.includes('User-agent'), 'robots.txt content');
  return `${llms.text.length} chars llms.txt`;
});

await check('security headers', async () => {
  const { headers } = await req('/api/health');
  assert(headers.get('x-content-type-options') === 'nosniff', 'nosniff missing');
  assert(headers.get('permissions-policy')?.includes('tools=(self)'), 'tools policy missing');
  assert(headers.get('x-request-id'), 'request id missing');
  return 'nosniff + tools policy + request-id';
});

await check('CORS on public read API', async () => {
  const { headers } = await req('/api/health', { headers: { Origin: 'https://example.com' } });
  assert(headers.get('access-control-allow-origin') === '*', 'wildcard CORS missing');
  return 'ACAO *';
});

await check('GET /api/config has no secrets', async () => {
  const { body } = await req('/api/config');
  const text = JSON.stringify(body);
  assert(!text.includes('ADMIN_TOKEN'), 'admin token leaked');
  assert(body.adminTokenConfigured === false, 'unexpected admin token state');
  return 'admin/github token redacted';
});

// ---------------------------------------------------------------------------
// MCP handshake + protocol
// ---------------------------------------------------------------------------
const { response: init, session, version } = await initSession();

await check('MCP initialize returns 2025-11-25 + session', async () => {
  assert(init.status === 200, `HTTP ${init.status}`);
  assert(session, 'missing Mcp-Session-Id');
  assert(version === PROTOCOL, `header ${version}`);
  assert(init.body.result.protocolVersion === PROTOCOL, 'body protocol mismatch');
  return `session ${session.slice(0, 8)}…`;
});

await check('MCP notifications/initialized -> 202 empty', async () => {
  const response = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, { session });
  assert(response.status === 202, `HTTP ${response.status}`);
  assert(response.text === '', `body ${response.text.slice(0, 40)}`);
  return '202, empty body';
});

await check('MCP ping', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 2, method: 'ping' }, { session });
  assert(response.status === 200 && response.body.result, 'ping failed');
  return '{}';
});

await check('MCP tools/list shape', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { session });
  const tools = response.body.result.tools;
  assert(tools.length === 3, `${tools.length} tools`);
  const search = tools.find((tool) => tool.name === 'search_agent_skills');
  assert(search.title && search.inputSchema.type === 'object', 'tool schema incomplete');
  assert(search.outputSchema?.type === 'object', 'outputSchema missing');
  assert(search.annotations?.readOnlyHint === true, 'annotations missing');
  return tools.map((tool) => tool.name).join(', ');
});

await check('MCP tools/call search', async () => {
  const response = await mcp(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'search_agent_skills', arguments: { query: 'docker', limit: 3 } },
    },
    { session },
  );
  assert(response.body.result.isError === false, 'isError');
  assert(response.body.result.structuredContent.count > 0, 'no results');
  assert(response.body.result.content[0].type === 'text', 'missing text block');
  return `${response.body.result.structuredContent.count} results`;
});

await check('MCP tools/call get_skill_manual', async () => {
  const search = await mcp(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'search_agent_skills', arguments: { query: 'security', limit: 1 } },
    },
    { session },
  );
  const id = search.body.result.structuredContent.skills[0].id;
  const response = await mcp(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'get_skill_manual', arguments: { skillIdOrName: id } },
    },
    { session },
  );
  assert(response.body.result.isError === false, 'isError');
  assert(response.body.result.structuredContent.documentation.length > 100, 'short manual');
  return `${id}: ${response.body.result.structuredContent.documentation.length} chars`;
});

await check('MCP tools/call list_active_skills', async () => {
  const response = await mcp(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'list_active_skills', arguments: { includeDetails: true } },
    },
    { session },
  );
  const data = response.body.result.structuredContent;
  assert(Array.isArray(data.repositories) && data.totalSkills > 0, 'bad shape');
  return `${data.totalSkills} skills / ${data.repositories.length} repos`;
});

await check('MCP unknown tool -> -32602', async () => {
  const response = await mcp(
    { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'nope', arguments: {} } },
    { session },
  );
  assert(response.status === 200, `HTTP ${response.status}`);
  assert(response.body.error.code === -32602, `code ${response.body.error?.code}`);
  return `code ${response.body.error.code}`;
});

await check('MCP missing session -> 400', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 9, method: 'tools/list' });
  assert(response.status === 400, `HTTP ${response.status}`);
  return `HTTP 400, code ${response.body.error?.code}`;
});

await check('MCP unknown session -> 404', async () => {
  const response = await mcp(
    { jsonrpc: '2.0', id: 10, method: 'tools/list' },
    { session: '00000000-0000-4000-8000-000000000000' },
  );
  assert(response.status === 404, `HTTP ${response.status}`);
  return 'HTTP 404';
});

await check('MCP hostile Origin -> 403', async () => {
  const response = await mcp(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'initialize',
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'x', version: '1' } },
    },
    { origin: 'https://evil.example' },
  );
  assert(response.status === 403, `HTTP ${response.status}`);
  return 'HTTP 403';
});

await check('MCP unsupported protocol header -> 400', async () => {
  const response = await mcp(
    { jsonrpc: '2.0', id: 12, method: 'ping' },
    { session, version: '1999-01-01' },
  );
  assert(response.status === 400, `HTTP ${response.status}`);
  return 'HTTP 400';
});

await check('MCP batch -> 400', async () => {
  const response = await mcp(
    [{ jsonrpc: '2.0', id: 13, method: 'ping' }],
    { session },
  );
  assert(response.status === 400, `HTTP ${response.status}`);
  assert(response.body.error.code === -32600, `code ${response.body.error?.code}`);
  return 'HTTP 400, -32600';
});

await check('MCP invalid JSON -> 400 -32700', async () => {
  const response = await req('/api/mcp', {
    method: 'POST',
    headers: jsonHeaders(),
    body: '{bad json',
  });
  assert(response.status === 400, `HTTP ${response.status}`);
  assert(response.body.error.code === -32700, `code ${response.body.error?.code}`);
  return `HTTP 400, ${response.body.error.code}`;
});

await check('MCP unknown method -> -32601', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 14, method: 'does/not/exist' }, { session });
  assert(response.body.error.code === -32601, `code ${response.body.error?.code}`);
  return `code ${response.body.error.code}`;
});

await check('MCP POST with Accept: text/event-stream', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 15, method: 'ping' }, { session, accept: 'text/event-stream' });
  assert(response.status === 200, `HTTP ${response.status}`);
  assert(response.headers.get('content-type')?.includes('text/event-stream'), 'not SSE');
  assert(response.text.includes('event: message'), 'missing event framing');
  assert(response.text.includes('"result"'), 'missing result');
  return `SSE ${response.text.split('\n')[0]}`;
});

await check('MCP GET discovery JSON', async () => {
  const { status, body } = await req('/api/mcp');
  assert(status === 200 && body.protocolVersion === PROTOCOL, 'discovery failed');
  return body.transports.streamableHttp;
});

await check('MCP GET SSE stream opens', async () => {
  const chunk = await streamFirstChunk('/api/mcp', {
    Accept: 'text/event-stream',
    'Mcp-Session-Id': session,
    'MCP-Protocol-Version': PROTOCOL,
  });
  assert(chunk.status === 200, `HTTP ${chunk.status}`);
  assert(chunk.text.includes(': connected'), `chunk: ${JSON.stringify(chunk.text.slice(0, 40))}`);
  return 'SSE connected';
});

await check('MCP DELETE session', async () => {
  const second = await initSession();
  const response = await req('/api/mcp', {
    method: 'DELETE',
    headers: { 'Mcp-Session-Id': second.session, 'MCP-Protocol-Version': PROTOCOL },
  });
  assert(response.status === 200, `HTTP ${response.status}`);
  const reuse = await mcp({ jsonrpc: '2.0', id: 16, method: 'ping' }, { session: second.session });
  assert(reuse.status === 404, `reuse HTTP ${reuse.status}`);
  return '200 then 404';
});

await check('legacy /api/mcp/sse endpoint event', async () => {
  const chunk = await streamFirstChunk('/api/mcp/sse', { Accept: 'text/event-stream' });
  assert(chunk.status === 200, `HTTP ${chunk.status}`);
  assert(chunk.text.includes('event: endpoint'), `chunk: ${JSON.stringify(chunk.text.slice(0, 60))}`);
  return 'endpoint event';
});

// ---------------------------------------------------------------------------
// Resources, prompts, completion, logging
// ---------------------------------------------------------------------------
await check('resources/list + pagination', async () => {
  const first = await mcp({ jsonrpc: '2.0', id: 20, method: 'resources/list' }, { session });
  const page = first.body.result;
  assert(page.resources.length === 100, `${page.resources.length} resources`);
  assert(page.nextCursor, 'missing nextCursor');
  const second = await mcp(
    { jsonrpc: '2.0', id: 21, method: 'resources/list', params: { cursor: page.nextCursor } },
    { session },
  );
  assert(second.body.result.resources[0].uri !== page.resources[0].uri, 'pages overlap');
  assert(second.body.result.resources[0].mimeType === 'text/markdown', 'mime mismatch');
  return `100 + ${second.body.result.resources.length} resources`;
});

await check('resources/templates/list', async () => {
  const response = await mcp({ jsonrpc: '2.0', id: 22, method: 'resources/templates/list' }, { session });
  const template = response.body.result.resourceTemplates[0];
  assert(template.uriTemplate === 'skill://{repoId}/{skillId}', 'template mismatch');
  return template.uriTemplate;
});

await check('resources/read real skill', async () => {
  const list = await mcp({ jsonrpc: '2.0', id: 23, method: 'resources/list' }, { session });
  const uri = list.body.result.resources[0].uri;
  const response = await mcp({ jsonrpc: '2.0', id: 24, method: 'resources/read', params: { uri } }, { session });
  const content = response.body.result.contents[0];
  assert(content.text.length > 500, `short body ${content.text.length}`);
  assert(!/No SKILL\.md found/.test(content.text), 'fallback leaked into resources');
  return `${uri}: ${content.text.length} chars`;
});

await check('resources/read missing -> -32002', async () => {
  const response = await mcp(
    { jsonrpc: '2.0', id: 25, method: 'resources/read', params: { uri: 'skill://none/none' } },
    { session },
  );
  assert(response.body.error.code === -32002, `code ${response.body.error?.code}`);
  return `code ${response.body.error.code}`;
});

await check('prompts/list + prompts/get', async () => {
  const list = await mcp({ jsonrpc: '2.0', id: 26, method: 'prompts/list' }, { session });
  assert(list.body.result.prompts[0].name === 'orchestrate_agent_skill', 'prompt missing');
  const get = await mcp(
    {
      jsonrpc: '2.0',
      id: 27,
      method: 'prompts/get',
      params: {
        name: 'orchestrate_agent_skill',
        arguments: { taskDescription: 'harden a Docker deployment' },
      },
    },
    { session },
  );
  const text = get.body.result.messages[0].content.text;
  assert(text.includes('harden a Docker deployment'), 'task missing');
  return `${text.length} chars`;
});

await check('completion/complete applies to categories', async () => {
  const response = await mcp(
    {
      jsonrpc: '2.0',
      id: 28,
      method: 'completion/complete',
      params: { ref: { type: 'ref/prompt', name: 'orchestrate_agent_skill' }, argument: { name: 'category', value: 'sec' } },
    },
    { session },
  );
  const values = response.body.result.completion.values;
  assert(values.includes('Security'), `values: ${values.join(', ')}`);
  return values.join(', ');
});

await check('logging/setLevel valid + invalid', async () => {
  const good = await mcp({ jsonrpc: '2.0', id: 29, method: 'logging/setLevel', params: { level: 'info' } }, { session });
  assert(good.body.result, 'valid level rejected');
  const bad = await mcp({ jsonrpc: '2.0', id: 30, method: 'logging/setLevel', params: { level: 'chatty' } }, { session });
  assert(bad.body.error.code === -32602, `bad level code ${bad.body.error?.code}`);
  return 'info ok, chatty -32602';
});

// ---------------------------------------------------------------------------
// WebMCP
// ---------------------------------------------------------------------------
await check('WebMCP intro + tools', async () => {
  const intro = await req('/api/webmcp/intro');
  assert(intro.body.protocol.includes('WebMCP'), 'protocol missing');
  const tools = await req('/api/webmcp/tools');
  assert(tools.body.tools.length === 3, `${tools.body.tools.length} tools`);
  const names = tools.body.tools.map((tool) => tool.name);
  assert(names.join(',') === 'search_skills,get_skill_manual,list_active_skills', names.join(','));
  return names.join(', ');
});

await check('WebMCP runtime script evaluates', async () => {
  const script = await req('/api/webmcp/script');
  assert(script.status === 200 && script.text.length > 10000, `script ${script.text.length} bytes`);
  const document = {
    readyState: 'complete',
    documentElement: {},
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const window = {
    document,
    navigator: {},
    location: { origin: BASE, protocol: 'http:', hostname: '127.0.0.1' },
    fetch: async () => ({ ok: true, text: async () => '{"ok":true}' }),
    Event,
    EventTarget,
    AbortController,
    DOMException,
    MutationObserver: undefined,
    console,
  };
  document.defaultView = window;
  new Function('window', script.text)(window);
  const tools = await document.modelContext.getTools();
  assert(tools.length === 3, `${tools.length} tools`);
  assert(tools.map((tool) => tool.name).join(',') === 'get_skill_manual,list_active_skills,search_skills', 'not sorted');
  const search = tools.find((tool) => tool.name === 'search_skills');
  const result = await document.modelContext.executeTool(search, { keyword: 'docker' });
  assert(typeof result === 'string' && JSON.parse(result).ok === true, 'executeTool not DOMString');
  return `${script.text.length} bytes, 3 tools, DOMString result`;
});

await check('WebMCP HTTP invoke: search', async () => {
  const { status, body } = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ name: 'search_skills', args: { keyword: 'kubernetes', limit: 2 } }),
  });
  assert(status === 200 && body.success === true, `HTTP ${status}`);
  assert(body.skills.length === 2, `${body.skills.length} results`);
  return `${body.count} hits`;
});

await check('WebMCP HTTP invoke: manual + list', async () => {
  const search = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ name: 'search_skills', args: { keyword: 'docker', limit: 1 } }),
  });
  const id = search.body.skills[0].id;
  const manual = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ name: 'get_skill_manual', args: { skillIdOrName: id } }),
  });
  assert(manual.status === 200, 'manual failed');
  assert(JSON.stringify(manual.body).length > 500, 'manual too short');
  const list = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ name: 'list_active_skills', args: {} }),
  });
  assert(list.body.result.repositories.length === 22, 'repo list failed');
  return 'manual + 22 repos';
});

await check('WebMCP HTTP error handling', async () => {
  const missing = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ args: {} }),
  });
  assert(missing.status === 400, `missing name HTTP ${missing.status}`);
  const unknown = await req('/api/webmcp/invoke', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ name: 'no_such_tool', args: {} }),
  });
  assert(unknown.status === 404, `unknown tool HTTP ${unknown.status}`);
  return '400 / 404';
});

// ---------------------------------------------------------------------------
// Catalog + admin
// ---------------------------------------------------------------------------
let demoSkillId = null;
await check('GET /api/skills search + clamping', async () => {
  const search = await req('/api/skills?search=docker&limit=3');
  assert(search.body.skills.length === 3, 'limit ignored');
  demoSkillId = search.body.skills[0].id;
  const clamp = await req('/api/skills?page=-5&limit=-2');
  assert(clamp.body.page === 1 && clamp.body.limit === 1, 'clamp failed');
  return `${search.body.total} docker matches, clamp ok`;
});

await check('GET /api/skills/categories + repositories', async () => {
  const categories = await req('/api/skills/categories');
  assert(categories.body.length === 19, `${categories.body.length} categories`);
  const repos = await req('/api/skills/repositories');
  assert(repos.body.repositories.length === 22, `${repos.body.repositories.length} repos`);
  const eligible = repos.body.repositories.filter((repo) => repo.isEligibleOpenSource).length;
  return `${categories.body.length} categories, ${repos.body.repositories.length} repos (${eligible} eligible)`;
});

await check('GET /api/skills/:id + raw ETag 304', async () => {
  const one = await req(`/api/skills/${encodeURIComponent(demoSkillId)}`);
  assert(one.status === 200 && one.body.id === demoSkillId, 'skill lookup failed');
  const raw = await req(`/api/skills/${encodeURIComponent(demoSkillId)}/raw`);
  const etag = raw.headers.get('etag');
  assert(raw.status === 200 && etag, 'raw failed');
  const cached = await req(`/api/skills/${encodeURIComponent(demoSkillId)}/raw`, {
    headers: { 'If-None-Match': etag },
  });
  assert(cached.status === 304, `ETag HTTP ${cached.status}`);
  return `${raw.text.length} bytes, ETag 304`;
});

await check('GET /api/skills/debug-search + /api/mcp/configs', async () => {
  const debug = await req('/api/skills/debug-search?q=docker');
  assert(debug.body.top.length > 0, 'no debug scores');
  const configs = await req('/api/mcp/configs');
  assert(configs.body.claudeDesktopConfig.mcpServers['skills-webmcp'].url.includes('/api/mcp'), 'config mismatch');
  return `${debug.body.top.length} scored, client configs ok`;
});

await check('GET /api/mcp/tools + logs', async () => {
  const tools = await req('/api/mcp/tools');
  assert(tools.body.tools.length === 3, 'tool list mismatch');
  const logs = await req('/api/mcp/logs');
  assert(Array.isArray(logs.body.logs), 'logs missing');
  assert(!JSON.stringify(logs.body).includes('super-secret'), 'secret leaked');
  return `${logs.body.logs.length} log entries, redacted`;
});

await check('GET /api/sync-engine/status', async () => {
  const { body } = await req('/api/sync-engine/status');
  assert(body.totalSkillsAudited === skillCount, 'sync count mismatch');
  return `${body.totalSkillsAudited} audited`;
});

await check('admin writes locked in production without token', async () => {
  const { status, body } = await req('/api/skills/toggle-pin', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify({ skillId: demoSkillId, pinned: true }),
  });
  assert(status === 403, `HTTP ${status}`);
  assert(body.error === 'admin_api_locked', body.error);
  return '403 admin_api_locked';
});

await check('unknown API route returns JSON 404', async () => {
  const { status, body, headers } = await req('/api/no-such-route');
  assert(status === 404, `HTTP ${status}`);
  assert(headers.get('content-type')?.includes('application/json'), 'not JSON');
  assert(body.error === 'not_found', body.error);
  return 'JSON 404';
});

console.log(`\n== ${pass}/${pass + failures.length} checks passed ==`);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) console.log(`  - ${failure.name}: ${failure.error}`);
}
process.exit(failures.length ? 1 : 0);
