import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { skillsRegistry, SkillsRegistry } from './skills-registry.js';
import { mcpServerEngine, MCPServerEngine } from './mcp-server.js';
import { webMcpEngine, WebMCPEngine } from './webmcp-engine.js';
import { McpSessionStore } from './mcp/session-store.js';
import { createMcpRouter } from './mcp/streamable-http.js';
import { loadConfig, describeConfig, type LoadedConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import {
  apiErrorHandler,
  apiNotFound,
  cors,
  isLoopback,
  rateLimit,
  requestId,
  requireAdmin,
  securityHeaders,
} from './http/middleware.js';

export interface SyncStatusProvider {
  getStatus(): any;
}

export interface AppDeps {
  config: LoadedConfig;
  registry: SkillsRegistry;
  mcp: MCPServerEngine;
  webmcp: WebMCPEngine;
  logger: Logger;
  syncEngine?: SyncStatusProvider;
}

export interface CreateAppOptions extends Partial<AppDeps> {
  /** Enable the Vite dev/static frontend. Tests pass false. */
  withFrontend?: boolean;
}

const VERSION = '2.0.0';

function baseUrl(req: Request, config: LoadedConfig): string {
  if (config.appUrl) return config.appUrl.replace(/\/$/, '');
  const host = req.get('host') || `localhost:${config.port}`;
  return `${req.protocol || 'http'}://${host}`;
}

function wantsEventStream(req: Request): boolean {
  return (req.header('accept') || '').includes('text/event-stream');
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

/** Redact potentially sensitive arguments before they land in the in-memory log. */
function redactForLog(value: any, depth = 0): any {
  if (depth > 5 || value == null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactForLog(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, child] of Object.entries(value)) {
      if (/token|secret|password|authorization|api[-_]?key|cookie/i.test(key)) {
        out[key] = '[redacted]';
      } else if (typeof child === 'string' && child.length > 2000) {
        out[key] = `${child.slice(0, 2000)}… [${child.length - 2000} chars]`;
      } else {
        out[key] = redactForLog(child, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export async function createApp(options: CreateAppOptions = {}): Promise<Express> {
  const config = options.config || loadConfig();
  const registry = options.registry || skillsRegistry;
  const mcp = options.mcp || mcpServerEngine;
  const webmcp = options.webmcp || webMcpEngine;
  const logger = options.logger || createLogger(config.logLevel, { service: 'skills-webmcp' });
  const syncEngine = options.syncEngine;
  const withFrontend = options.withFrontend ?? config.enableVite;

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(requestId);
  app.use(securityHeaders);
  app.use(cors(config));
  app.use(rateLimit(config));
  app.use(express.json({ limit: config.maxBodyBytes, type: ['application/json', 'application/*+json'] }));
  app.use(
    express.text({
      type: ['text/*', 'application/json-rpc', 'application/x-ndjson'],
      limit: config.maxBodyBytes,
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: config.maxBodyBytes }));

  // Resilient JSON body recovery for LLM/CLI double-escaping. API responses must
  // stay JSON; MCP responses must stay JSON-RPC shaped.
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (!(err instanceof SyntaxError) || !('body' in err)) return next(err);
    const rawText = (err as any).body;
    if (typeof rawText === 'string') {
      const repairs: Array<(input: string) => any> = [
        (input) => {
          let candidate: any = input.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
          if (typeof candidate === 'string' && candidate.startsWith('"') && candidate.endsWith('"')) {
            try {
              candidate = JSON.parse(candidate);
            } catch {}
          }
          return typeof candidate === 'string' ? JSON.parse(candidate) : candidate;
        },
        (input) => JSON.parse(input.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')),
        (input) =>
          JSON.parse(
            input.replace(/\\"/g, '"').replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":'),
          ),
      ];
      for (const repair of repairs) {
        try {
          req.body = repair(rawText);
          return next();
        } catch {}
      }
    }

    const isMcp = req.path === '/api/mcp' || req.path === '/api/mcp/stream';
    if (isMcp) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: request body is not valid JSON.' },
      });
    }
    return res.status(400).json({
      success: false,
      error: 'Invalid JSON payload received.',
      tip: 'Send Content-Type: application/json with a valid JSON body.',
      rawReceived: rawText.slice(0, 400),
    });
  });

  const requireAdminAuth = requireAdmin(config, logger);

  // ---------------------------------------------------------------------------
  // Health, readiness, version
  // ---------------------------------------------------------------------------
  app.get(['/api/health', '/health'], (_req, res) => {
    res.json({
      status: 'ok',
      service: 'skills-webmcp',
      version: VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get(['/api/ready', '/ready'], (_req, res) => {
    const skills = registry.getSkills();
    const allSkills = registry.getAllSkills ? registry.getAllSkills() : skills;
    const repositories = registry.getRepositories();
    const ready = skills.length > 0;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'catalog_empty',
      counts: {
        skills: skills.length,
        repositories: repositories.length,
        quarantined: allSkills.filter((skill) => skill.quarantined).length,
      },
      mcpMode: mcp.getMode(),
      mcpSessions: mcpSessions.size(),
      sync: syncEngine ? syncEngine.getStatus() : null,
    });
  });

  app.get('/api/version', (_req, res) => {
    res.json({
      name: 'skills-webmcp',
      version: VERSION,
      node: process.version,
      gitSha: process.env.GIT_SHA || null,
      builtAt: process.env.BUILD_TIME || null,
    });
  });

  app.get('/api/config', (_req, res) => {
    res.json(describeConfig(config));
  });

  // ---------------------------------------------------------------------------
  // MCP discovery (JSON) — Streamable HTTP clients use Accept: text/event-stream
  // and are handled by the dedicated router mounted below.
  // ---------------------------------------------------------------------------
  const mcpDiscovery = (req: Request, res: Response, next: NextFunction) => {
    // Streamable HTTP clients open GET with Accept: text/event-stream; let the
    // transport router handle that. Everything else gets the JSON discovery doc.
    if (wantsEventStream(req)) return next();
    const url = baseUrl(req, config);
    const stats = registry.getStats ? registry.getStats() : null;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      protocolVersion: '2025-11-25',
      serverInfo: {
        name: 'skills-webmcp',
        title: 'Skills WebMCP Bridge',
        version: VERSION,
        description:
          'MCP and WebMCP bridge exposing GitHub-scraped SKILL.md instruction files. Skills are markdown; the server never executes them.',
      },
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true, subscribe: false },
        prompts: { listChanged: true },
        logging: {},
      },
      transports: {
        streamableHttp: `${url}/api/mcp`,
        legacySse: `${url}/api/mcp/sse`,
      },
      stats: stats || {
        totalSkills: registry.getSkills().length,
        connectedRepositories: registry.getRepositories().length,
      },
      documentation: `${url}/llms.txt`,
      quickExamples: {
        initialize:
          'curl -X POST /api/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d \'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}\'',
        listTools:
          'curl -X POST /api/mcp -H "Content-Type: application/json" -H "Mcp-Session-Id: <id>" -d \'{"jsonrpc":"2.0","id":2,"method":"tools/list"}\'',
      },
    });
  };

  app.get(['/api/mcp', '/api/mcp/info', '/.well-known/mcp.json'], mcpDiscovery);

  // MCP Streamable HTTP (2025-11-25): POST requests, SSE GET streams, DELETE sessions.
  const mcpSessions = new McpSessionStore({ ttlMs: 30 * 60_000 });
  app.use(
    '/api/mcp',
    createMcpRouter({
      engine: mcp,
      sessions: mcpSessions,
      allowedOrigins: config.mcpAllowedOrigins,
      maxBodyBytes: config.maxBodyBytes,
      path: '/',
    }),
  );

  // ---------------------------------------------------------------------------
  // Legacy HTTP+SSE transport (kept for older clients; deprecated by MCP)
  // ---------------------------------------------------------------------------
  app.get('/api/mcp/sse', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const sendEvent = (event: string, data: any) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    sendEvent('endpoint', { url: `${baseUrl(req, config)}/api/mcp` });

    const keepAlive = setInterval(() => sendEvent('ping', { timestamp: Date.now() }), 25_000);
    req.on('close', () => clearInterval(keepAlive));
  });

  app.get('/api/mcp/stream', (req, res) => {
    if (wantsEventStream(req)) {
      res.redirect(307, '/api/mcp/sse');
      return;
    }
    res.status(405).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Use POST /api/mcp for JSON-RPC requests.' },
    });
  });

  // ---------------------------------------------------------------------------
  // MCP JSON-RPC (legacy single-shot POST; Streamable HTTP router upgrades this)
  // ---------------------------------------------------------------------------
  app.post('/api/mcp', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
    let payload = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {}
    }
    if (!payload || typeof payload !== 'object' || !payload.method) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message:
            'Invalid JSON-RPC request. Expected {"jsonrpc":"2.0","id":N,"method":"...","params":{}}',
        },
      });
      return;
    }
    const result = await mcp.handleRpcRequest(payload, clientIp);
    if (result === null) {
      res.status(202).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  app.post('/api/mcp/stream', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
    let payload = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {}
    }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const result = await mcp.handleRpcRequest(payload, clientIp);
    if (result !== null) res.write(`${JSON.stringify(result)}\n`);
    res.end();
  });

  // Logs and mode: observability is public metadata; payloads are admin-only.
  app.get('/api/mcp/logs', (req, res) => {
    const full = req.query.full === '1';
    if (full && config.adminToken) {
      // Full payloads require the admin token even on GET.
      const header = req.header('authorization') || '';
      const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
      const supplied = bearer || req.header('x-admin-token') || '';
      if (supplied !== config.adminToken) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
    }
    const logs = mcp.getLogs().map((entry: any) => ({
      ...entry,
      payload: full ? entry.payload : redactForLog(entry.payload),
    }));
    res.json({ logs, redacted: !full });
  });

  app.post('/api/mcp/clear-logs', requireAdminAuth, (_req, res) => {
    mcp.clearLogs();
    res.json({ success: true });
  });

  app.get('/api/mcp/mode', (_req, res) => res.json({ mode: mcp.getMode() }));

  app.post('/api/mcp/mode', requireAdminAuth, (req, res) => {
    const { mode } = req.body || {};
    if (mode === 'progressive' || mode === 'direct') {
      mcp.setMode(mode);
      res.json({ success: true, mode });
      return;
    }
    res.status(400).json({ error: 'Invalid mode. Use "progressive" or "direct".' });
  });

  app.get('/api/mcp/tools', (_req, res) => {
    res.json({ mode: mcp.getMode(), tools: mcp.getTools() });
  });

  app.get('/api/mcp/sdk', (req, res) => {
    const url = baseUrl(req, config);
    res.json({
      typescript: `import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(new URL("${url}/api/mcp"));
const client = new Client({ name: "my-agent", version: "1.0.0" }, { capabilities: {} });
await client.connect(transport);
const tools = await client.listTools();
const result = await client.callTool({ name: "search_agent_skills", arguments: { query: "docker" } });`,
      curl: `curl -X POST ${url}/api/mcp \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'`,
    });
  });

  // ---------------------------------------------------------------------------
  // Catalog APIs
  // ---------------------------------------------------------------------------
  app.get('/api/skills/repositories', (_req, res) => {
    res.json({ repositories: registry.getRepositories() });
  });

  app.get('/api/skills/categories', (_req, res) => {
    const counts = new Map<string, number>();
    for (const skill of registry.getSkills()) {
      counts.set(skill.category, (counts.get(skill.category) || 0) + 1);
    }
    res.json(
      Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
    );
  });

  app.get('/api/catalog/stats', (_req, res) => {
    const stats = registry.getStats ? registry.getStats() : null;
    if (stats) {
      res.json(stats);
      return;
    }
    res.json({
      totalSkills: registry.getSkills().length,
      repositories: registry.getRepositories().length,
    });
  });

  app.get('/api/skills', (req, res) => {
    const category = req.query.category as string | undefined;
    const search = req.query.search as string | undefined;
    const repoId = req.query.repoId as string | undefined;
    const parsedPage = Number.parseInt((req.query.page as string) || '1', 10);
    const parsedLimit = Number.parseInt((req.query.limit as string) || '24', 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 24;

    let matched = search ? registry.searchSkills(search, category, 1000) : registry.getSkills();
    if (!search && category && category !== 'all') {
      matched = matched.filter((skill) => skill.category.toLowerCase() === category.toLowerCase());
    }
    if (repoId && repoId !== 'all') {
      matched = matched.filter((skill) => skill.repoId === repoId);
    }

    const total = matched.length;
    const start = (page - 1) * limit;
    const skills = matched.slice(start, start + limit);
    res.json({
      skills,
      page,
      limit,
      total,
      hasMore: start + limit < total,
      totalPages: Math.ceil(total / limit),
    });
  });

  app.get('/api/skills/debug-search', (req, res) => {
    const query = (req.query.q as string) || '';
    const category = req.query.category as string | undefined;
    const limit = Number.parseInt((req.query.limit as string) || '15', 10);
    res.json(registry.debugSearch(query, category, limit));
  });

  app.get('/api/skills/:id', (req, res) => {
    const skill = registry.getSkillById(req.params.id);
    if (!skill) {
      res.status(404).json({ error: 'skill_not_found', id: req.params.id });
      return;
    }
    res.json(skill);
  });

  app.get('/api/skills/:id/raw', (req, res) => {
    const skill = registry.getSkillById(req.params.id);
    if (!skill) {
      res.status(404).json({ error: 'skill_not_found', id: req.params.id });
      return;
    }
    const etag = `"${createHash('sha256').update(skill.readmeContent).digest('hex').slice(0, 32)}"`;
    if (req.header('if-none-match') === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(skill.readmeContent);
  });

  // ---------------------------------------------------------------------------
  // Sync engine status
  // ---------------------------------------------------------------------------
  app.get('/api/sync-engine/status', (_req, res) => {
    res.json(syncEngine ? syncEngine.getStatus() : { status: 'not_started' });
  });

  app.post('/api/sync-engine/run-now', requireAdminAuth, (_req, res) => {
    res.json({
      success: true,
      message: 'Sync runs on the configured background schedule. Use the CLI for a forced sync.',
    });
  });

  // ---------------------------------------------------------------------------
  // WebMCP APIs
  // ---------------------------------------------------------------------------
  const introPaths = [
    '/api/webmcp/intro',
    '/api/webmcp/spec',
    '/webmcp.json',
    '/.well-known/webmcp',
    '/.well-known/mcp',
  ];
  app.get(introPaths, (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(webmcp.getIntroSpec(baseUrl(req, config)));
  });

  app.get('/api/webmcp/agent-prompt', (req, res) => {
    const spec = webmcp.getIntroSpec(baseUrl(req, config));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(spec.copyPasteSystemPromptForLLMs);
  });

  app.get('/api/webmcp/tools', (_req, res) => {
    res.json({
      standard: 'WebMCP (W3C Web Machine Learning CG Draft, 2026)',
      tools: webmcp.getWebTools(),
    });
  });

  app.get('/api/webmcp/script', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(webmcp.generateClientInjectionScript());
  });

  app.post('/api/webmcp/invoke', asyncHandler(async (req, res) => {
    let payload = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {}
    }
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({
        success: false,
        error: 'Invalid JSON payload. Send {"name":"<tool_name>","args":{...}}',
      });
      return;
    }

    const toolName =
      payload.name || payload.toolName || payload.tool || payload.method || payload.action;
    if (!toolName) {
      res.status(400).json({
        success: false,
        error: 'Missing tool name. Send {"name":"<tool_name>","args":{...}}',
        availableTools: webmcp.getWebTools().map((tool) => tool.name),
      });
      return;
    }

    const toolArgs =
      payload.args && typeof payload.args === 'object'
        ? payload.args
        : payload.arguments && typeof payload.arguments === 'object'
          ? payload.arguments
          : payload.params && typeof payload.params === 'object'
            ? payload.params
            : {};
    const started = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    const logInvocation = (entry: any) =>
      mcp.addLogEntry({
        type: entry.success === false ? 'error' : 'response',
        method: `WebMCP:${toolName}`,
        clientIp,
        durationMs: Date.now() - started,
        payload: redactForLog(entry),
      });

    try {
      if (['search_skills', 'webmcp_search_skills_dom', 'search_agent_skills', 'search'].includes(toolName)) {
        const keyword = toolArgs.keyword || toolArgs.query || toolArgs.search || toolArgs.q || '';
        const limit = Math.min(Math.max(Number(toolArgs.limit) || 12, 1), 50);
        const results = registry.searchSkills(keyword, toolArgs.category, limit);
        const body = {
          success: true,
          tool: toolName,
          query: keyword,
          count: results.length,
          skills: results.map((skill) => ({
            id: skill.id,
            name: skill.name,
            repo: skill.repoName,
            category: skill.category,
            description: skill.description,
            tags: skill.tags,
            preview: skill.frontmatter?.preview || skill.description.substring(0, 200),
            pathInRepo: skill.pathInRepo,
            qualityScore: skill.qualityScore ?? null,
            tools: skill.tools.map((tool) => ({ name: tool.name, description: tool.description })),
          })),
          nextStep:
            results.length > 0
              ? 'Pick 1-2 best matches, then call get_skill_manual with skillIdOrName to load the SKILL.md.'
              : `No match for "${keyword}". Try broader terms.`,
        };
        logInvocation(body);
        res.json(body);
        return;
      }

      if (['get_skill_manual', 'get_skill', 'webmcp_get_skill_manual', 'webmcp_get_skill'].includes(toolName)) {
        const target =
          toolArgs.skillIdOrName || toolArgs.skillName || toolArgs.id || toolArgs.name || '';
        const result = await registry.executeTool('get_skill_manual', { skillIdOrName: target });
        logInvocation(result);
        res.json(result);
        return;
      }

      if (toolName === 'webmcp_extract_active_mcp_declarations') {
        const body = { success: true, toolDeclarationsCount: mcp.getTools().length, tools: mcp.getTools() };
        logInvocation(body);
        res.json(body);
        return;
      }

      let execution;
      if (['execute_skill_action', 'webmcp_execute_skill_tool', 'execute_skill'].includes(toolName)) {
        const subTool = toolArgs.toolName || toolArgs.tool || toolArgs.name;
        const subArgs = toolArgs.arguments || toolArgs.args || toolArgs;
        if (!subTool) {
          res.status(400).json({
            success: false,
            error: 'Missing "toolName" for execute_skill_action.',
          });
          return;
        }
        execution = await registry.executeTool(subTool, subArgs);
      } else {
        execution = await registry.executeTool(toolName, toolArgs);
      }

      logInvocation(execution);
      if (!execution || execution.success === false) {
        res.status(404).json({
          success: false,
          error: execution?.result?.error || `Tool '${toolName}' not found or failed.`,
          tool: toolName,
        });
        return;
      }
      res.json(execution);
    } catch (error: any) {
      res.status(500).json({ success: false, error: error?.message || 'Tool invocation failed.' });
    }
  }));

  // ---------------------------------------------------------------------------
  // LLM discovery
  // ---------------------------------------------------------------------------
  app.get(['/llms.txt', '/llms-full.txt'], (req, res) => {
    const url = baseUrl(req, config);
    const totalSkills = registry.getSkills().length;
    const totalRepos = registry.getRepositories().length;
    const isFull = req.path.includes('full');
    const text = `# SkillsWebMcp — WebMCP & MCP Bridge for Developer Skills

> ${totalSkills} SKILL.md instruction files from ${totalRepos} license-audited repositories, exposed through MCP (JSON-RPC 2.0) and WebMCP (document.modelContext). Skills are markdown: you load them and follow their instructions yourself. The server never executes skill code.

## For LLMs: how to use this site (no browser needed)

You do NOT need a browser or DOM scraping. Use plain HTTP.

### Option A — WebMCP HTTP (simplest)

- Discovery: GET \`${url}/api/webmcp/intro\`
- Tools: GET \`${url}/api/webmcp/tools\`
- Search: POST \`${url}/api/webmcp/invoke\` \`{"name":"search_skills","args":{"keyword":"<topic>"}}\`
- Load SKILL.md: POST \`${url}/api/webmcp/invoke\` \`{"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}}\`

### Option B — MCP Streamable HTTP

- Endpoint: POST \`${url}/api/mcp\`
- Headers: \`Content-Type: application/json\`, \`Accept: application/json, text/event-stream\`
- Handshake: \`initialize\` with \`protocolVersion:"2025-11-25"\`; keep the \`Mcp-Session-Id\` response header and send it on every later request.
- Tools: \`search_agent_skills\`, \`get_skill_manual\`, \`list_active_skills\`.
- Resources: \`resources/list\` and \`resources/read\` with \`skill://<repoId>/<skillId>\`.

### Option C — in-browser WebMCP

\`<script src="${url}/api/webmcp/script"></script>\` exposes \`document.modelContext\`. Discover with \`await document.modelContext.getTools()\` and call \`await document.modelContext.executeTool(tool, args)\`. \`navigator.modelContext\` is a deprecated alias.

## Endpoints

- Health: \`${url}/api/health\` · Readiness: \`${url}/api/ready\` · Stats: \`${url}/api/catalog/stats\`
- Skills: \`${url}/api/skills?search=<q>&page=1&limit=24\`
- Repositories: \`${url}/api/skills/repositories\`
- MCP configs: \`${url}/api/mcp/configs\`
- OpenAPI: \`${url}/openapi.json\`

## Notes

- All POST endpoints return JSON (never HTML). MCP errors are JSON-RPC 2.0 shaped.
- Skills are markdown instructions, not executable server tools.
- If a tool is unknown you get a JSON error; search again with \`search_skills\`.
${isFull ? `\n## Catalog snapshot\n\n- Skills: ${totalSkills}\n- Repositories: ${totalRepos}\n` : ''}`;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(text);
  });

  app.get('/robots.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(
      `User-agent: *\nAllow: /\n\n# LLM-friendly discovery\n# See ${baseUrl(req, config)}/llms.txt\n`,
    );
  });

  // ---------------------------------------------------------------------------
  // Admin / ingestion
  // ---------------------------------------------------------------------------
  app.post('/api/skills/fetch-repo', requireAdminAuth, asyncHandler(async (req, res) => {
    if (!config.enableGithubIngest) {
      res.status(403).json({ error: 'ingestion_disabled', message: 'GitHub ingestion is disabled.' });
      return;
    }
    const owner = String(req.body?.owner || '').trim();
    const repo = String(req.body?.repo || '').trim();
    const branch = String(req.body?.branch || 'main').trim();
    const namePattern = /^[A-Za-z0-9_.-]{1,100}$/;
    if (!namePattern.test(owner) || !namePattern.test(repo) || !namePattern.test(branch)) {
      res.status(400).json({
        error: 'invalid_repository',
        message: 'owner, repo and branch must be simple GitHub identifiers.',
      });
      return;
    }
    const result = await registry.fetchAndParseGitHubRepo(owner, repo, branch, config.githubToken);
    res.json(result);
  }));

  app.post('/api/skills/toggle-pin', requireAdminAuth, (req, res) => {
    const { skillId, pinned } = req.body || {};
    if (!skillId) {
      res.status(400).json({ error: 'Missing skillId' });
      return;
    }
    const isPinned = registry.toggleSkillPin(skillId, pinned);
    if (isPinned === null) {
      res.status(404).json({ success: false, error: `Skill '${skillId}' not found.` });
      return;
    }
    res.json({ success: true, skillId, isPinned });
  });

  app.post('/api/skills/execute', asyncHandler(async (req, res) => {
    const { toolName, arguments: mcpArgs, args } = req.body || {};
    if (!toolName) {
      res.status(400).json({ error: 'Missing toolName' });
      return;
    }
    const toolArgs = mcpArgs && typeof mcpArgs === 'object' ? mcpArgs : args && typeof args === 'object' ? args : {};
    const result = await registry.executeTool(toolName, toolArgs);
    res.json(result);
  }));

  app.get('/api/mcp/configs', (req, res) => {
    const url = baseUrl(req, config);
    res.json({
      serverUrl: `${url}/api/mcp`,
      legacySseUrl: `${url}/api/mcp/sse`,
      claudeDesktopConfig: {
        mcpServers: { 'skills-webmcp': { url: `${url}/api/mcp`, transport: 'http' } },
      },
      cursorConfig: {
        mcpServers: { 'skills-webmcp': { url: `${url}/api/mcp`, type: 'http' } },
      },
      vscodeConfig: {
        servers: { 'skills-webmcp': { type: 'http', url: `${url}/api/mcp` } },
      },
      continueConfig: {
        models: [],
        mcpServers: [{ name: 'skills-webmcp', url: `${url}/api/mcp` }],
      },
    });
  });

  // ---------------------------------------------------------------------------
  // OpenAPI 3.1 (compact, hand-maintained)
  // ---------------------------------------------------------------------------
  app.get('/openapi.json', (req, res) => {
    const url = baseUrl(req, config);
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'Skills WebMCP Bridge',
        version: VERSION,
        description: 'Search and load SKILL.md instruction files over MCP or HTTP.',
      },
      servers: [{ url }],
      paths: {
        '/api/health': { get: { summary: 'Liveness', responses: { '200': { description: 'OK' } } } },
        '/api/ready': { get: { summary: 'Readiness', responses: { '200': { description: 'Ready' } } } },
        '/api/skills': {
          get: {
            summary: 'Search or list skills',
            parameters: [
              { name: 'search', in: 'query', schema: { type: 'string' } },
              { name: 'category', in: 'query', schema: { type: 'string' } },
              { name: 'repoId', in: 'query', schema: { type: 'string' } },
              { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
              { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
            ],
            responses: { '200': { description: 'Paginated skills' } },
          },
        },
        '/api/webmcp/invoke': {
          post: {
            summary: 'Invoke a WebMCP tool',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['name'],
                    properties: {
                      name: { type: 'string' },
                      args: { type: 'object', additionalProperties: true },
                    },
                  },
                },
              },
            },
            responses: { '200': { description: 'Tool result' } },
          },
        },
        '/api/mcp': {
          post: {
            summary: 'MCP Streamable HTTP endpoint',
            responses: {
              '200': { description: 'JSON-RPC response' },
              '202': { description: 'Notification accepted' },
            },
          },
        },
      },
    });
  });

  // Unknown API routes must return JSON even when the SPA fallback is enabled.
  app.use('/api', apiNotFound);

  // ---------------------------------------------------------------------------
  // Frontend (Vite dev middleware or prebuilt dist)
  // ---------------------------------------------------------------------------
  if (withFrontend && config.env !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (withFrontend) {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, { maxAge: '1h', index: 'index.html' }));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  app.use(apiErrorHandler(logger));

  return app;
}
