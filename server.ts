import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { skillsRegistry } from './server/skills-registry.js';
import { mcpServerEngine } from './server/mcp-server.js';
import { BackgroundSyncEngine } from './server/background-sync-engine.js';
import { webMcpEngine } from './server/webmcp-engine.js';

dotenv.config();

// Initialize background sync engine — startup sync populates GitHub-scraped SKILL.md (no synthetic catalog)
const syncEngine = BackgroundSyncEngine.getInstance(skillsRegistry);
// If a fresh disk cache was loaded, skip the cold-start scrape; otherwise fire-and-forget initial scrape.
// 24h interval handles subsequent syncs.
if (syncEngine.hasFreshCache()) {
  console.log('[startup-sync] fresh disk cache loaded — skipping cold-start scrape');
  // Pre-warm search indexes so the first query is fast (Task 6: performance)
  skillsRegistry.warmUp();
} else {
  syncEngine.runFullAuditAndSync().then(r => {
    console.log(`[startup-sync] scraped ${r.auditedCount} SKILL.md files from ${r.licensedOkCount} repos (${r.reposUpdated} updated)`);
    // Pre-warm search indexes after scrape completes
    skillsRegistry.warmUp();
  }).catch(e => console.warn('[startup-sync] failed:', e?.message));
}

async function createApp() {
  const app = express();

  // Enable CORS first so ALL responses (including JSON parse errors) have CORS headers
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    // Expose Link header for LLM discovery
    res.header('Link', '</api/webmcp/intro>; rel="webmcp"; type="application/json", </llms.txt>; rel="llms-txt"; type="text/markdown"');
    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ type: ['text/*', 'application/json-rpc', 'application/octet-stream'], limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Resilient JSON body recovery & error-handling middleware (must be immediately after body parsers)
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      const rawText = (err as any).body;
      if (typeof rawText === 'string') {
        // Try multiple repair strategies for LLM/CLI double-escaping
        const repairAttempts: string[] = [];
        // 1) Unescape \" -> " (common when LLM double-escapes JSON in curl -d)
        try {
          const unescaped = rawText.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
          // If the result is a JSON string wrapping JSON, unwrap it
          let candidate = unescaped;
          if (candidate.startsWith('"') && candidate.endsWith('"')) {
            try { candidate = JSON.parse(candidate); } catch {}
          }
          if (typeof candidate === 'string') {
            const parsed = JSON.parse(candidate);
            req.body = parsed;
            return next();
          } else if (typeof candidate === 'object') {
            req.body = candidate;
            return next();
          }
        } catch {}
        // 2) Repair unquoted keys (PowerShell stripped quotes)
        try {
          const repaired = rawText.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
          req.body = JSON.parse(repaired);
          return next();
        } catch {}
        // 3) Try unescaped + unquoted keys
        try {
          const unescaped = rawText.replace(/\\"/g, '"');
          const repaired = unescaped.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');
          req.body = JSON.parse(repaired);
          return next();
        } catch {}
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        // MCP JSON-RPC endpoints must return a spec-compliant -32700 Parse error, not the
        // WebMCP-style envelope (previously malformed JSON to /api/mcp broke JSON-RPC clients).
        const isMcpRpc = req.path === '/api/mcp' || req.path === '/api/mcp/stream';
        if (isMcpRpc) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error: request body is not valid JSON.' }
          });
        }
        return res.status(400).json({
          success: false,
          error: 'Invalid JSON payload received.',
          tip: 'Use: curl.exe -X POST <url> -H "Content-Type: application/json" -d \'{"name":"search_skills","args":{"keyword":"3D"}}\' (single quotes around JSON, double quotes inside)',
          rawReceived: rawText.slice(0, 400)
        });
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const isMcpRpc2 = req.path === '/api/mcp' || req.path === '/api/mcp/stream';
      if (isMcpRpc2) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: request body is not valid JSON.' }
        });
      }
      return res.status(400).json({
        success: false,
        error: 'Malformed JSON payload in request body.',
        tip: 'Ensure Content-Type is application/json and body is valid JSON'
      });
    }
    next(err);
  });

  // 1. Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'Agent Skills MCP Bridge',
      version: '1.0.0',
      connectedRepos: skillsRegistry.getRepositories().length,
      availableSkills: skillsRegistry.getSkills().length,
      mcpMode: mcpServerEngine.getMode()
    });
  });

  // 2. Model Context Protocol Standard JSON-RPC 2.0 & Discovery Endpoint
  // NOTE: The `app.get('/api/mcp', ...)` discovery route must ALWAYS return JSON,
  // never the SPA HTML fallback, so MCP clients that probe with GET get a parseable doc.
  app.get(['/api/mcp', '/api/mcp/info', '/.well-known/mcp.json'], (req, res) => {
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol || 'http';
    const serverUrl = `${protocol}://${host}/api/mcp`;
    const streamUrl = `${protocol}://${host}/api/mcp/stream`;
    const sseUrl = `${protocol}://${host}/api/mcp/sse`;

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({
      protocolVersion: '2024-11-05',
      serverInfo: {
        name: 'skills-webmcp',
        version: '1.0.0',
        description: 'Production Model Context Protocol & WebMCP server bridging 4,900+ developer agent skills.'
      },
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true },
        prompts: { listChanged: true }
      },
      transports: {
        jsonRpcPost: serverUrl,
        streamableHttp: streamUrl,
        serverSentEvents: sseUrl
      },
      stats: {
        totalSkills: skillsRegistry.getSkills().length,
        connectedRepositories: skillsRegistry.getRepositories().length,
        activeMode: mcpServerEngine.getMode()
      },
      quickExamples: {
        discover: `curl -X POST ${serverUrl} -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}'`,
        listTools: `curl -X POST ${serverUrl} -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"limit":10}}'`,
        callTool: `curl -X POST ${serverUrl} -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_agent_skills","arguments":{"query":"docker","limit":3}}}'`
      }
    });
  });

  app.post('/api/mcp', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
    let payload = req.body;

    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        // use as-is
      }
    }

    // MCP POST must always return JSON-RPC (even on malformed input), never HTML.
    if (!payload || typeof payload !== 'object' || !payload.method) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request. Expected {"jsonrpc":"2.0","id":N,"method":"...","params":{}}' }
      });
      return;
    }

    try {
      const result = await mcpServerEngine.handleRpcRequest(payload, clientIp);
      if (result === null) {
        res.status(204).end();
      } else {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.json(result);
      }
    } catch (err: any) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(500).json({
        jsonrpc: '2.0',
        id: payload.id ?? null,
        error: { code: -32603, message: err?.message || 'Internal MCP error' }
      });
    }
  });

  // 3. MCP Streamable HTTP & SSE Transport (MCP 2024-11-05 & Streamable HTTP)
  app.post('/api/mcp/stream', async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';
    let payload = req.body;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch {}
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');

    const result = await mcpServerEngine.handleRpcRequest(payload, clientIp);
    if (result !== null) {
      res.write(JSON.stringify(result) + '\n');
    }
    res.end();
  });

  app.get('/api/mcp/stream', (req, res) => {
    res.redirect('/api/mcp/sse');
  });

  app.get('/api/mcp/sse', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event: string, data: any) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('endpoint', { url: `${req.protocol}://${req.get('host')}/api/mcp` });

    const keepAliveInterval = setInterval(() => {
      sendEvent('ping', { timestamp: Date.now() });
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAliveInterval);
    });
  });

  // Client SDK code helper for agent integrations
  app.get('/api/mcp/sdk', (req, res) => {
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol || 'http';
    const baseUrl = `${protocol}://${host}`;

    res.json({
      typescript: `// TypeScript / Node.js MCP Client Integration (3 lines)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

const transport = new SSEClientTransport(new URL("${baseUrl}/api/mcp/sse"));
const client = new Client({ name: "my-agent", version: "1.0.0" }, { capabilities: {} });
await client.connect(transport);

const tools = await client.listTools();
const result = await client.callTool({ name: "search_agent_skills", arguments: { query: "docker" } });`,
      curl: `# Standard JSON-RPC Call over HTTP
curl -X POST ${baseUrl}/api/mcp \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_agent_skills","arguments":{"query":"3d bee"}}}'`
    });
  });

  // 4. MCP Engine Logs & Mode Management
  app.get('/api/mcp/logs', (req, res) => {
    res.json({ logs: mcpServerEngine.getLogs() });
  });

  app.post('/api/mcp/clear-logs', (req, res) => {
    mcpServerEngine.clearLogs();
    res.json({ success: true });
  });

  app.get('/api/mcp/mode', (req, res) => {
    res.json({ mode: mcpServerEngine.getMode() });
  });

  app.get('/api/mcp/tools', (req, res) => {
    res.json({
      mode: mcpServerEngine.getMode(),
      tools: mcpServerEngine.getTools()
    });
  });

  app.post('/api/mcp/mode', (req, res) => {
    const { mode } = req.body;
    if (mode === 'progressive' || mode === 'direct') {
      mcpServerEngine.setMode(mode);
      res.json({ success: true, mode });
    } else {
      res.status(400).json({ error: 'Invalid mode. Use "progressive" or "direct".' });
    }
  });

  // 5. Skills Repositories and Registry APIs with Paginated Infinite Scroll
  app.get('/api/skills/repositories', (req, res) => {
    res.json({ repositories: skillsRegistry.getRepositories() });
  });

  app.get('/api/skills/categories', (req, res) => {
    const skills = skillsRegistry.getSkills();
    const categoriesMap = new Map<string, number>();
    skills.forEach(s => {
      categoriesMap.set(s.category, (categoriesMap.get(s.category) || 0) + 1);
    });
    const categories = Array.from(categoriesMap.entries()).map(([name, count]) => ({
      name,
      count
    }));
    res.json(categories);
  });

  app.get('/api/skills', (req, res) => {
    const category = req.query.category as string | undefined;
    const search = req.query.search as string | undefined;
    const repoId = req.query.repoId as string | undefined;
    // Clamp pagination inputs: page >= 1, limit in [1, 100]. Rejects NaN/negative/huge values
    // that previously caused negative slice() bugs (limit=-5 returned 2845 skills, totalPages=-570).
    const parsedPage = parseInt(req.query.page as string || '1', 10);
    const parsedLimit = parseInt(req.query.limit as string || '24', 10);
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 24;
    let allMatchedSkills: any[];

    if (search) {
      allMatchedSkills = skillsRegistry.searchSkills(search, category, 1000);
    } else {
      allMatchedSkills = skillsRegistry.getSkills();
      if (category && category !== 'all') {
        allMatchedSkills = allMatchedSkills.filter(s => s.category.toLowerCase() === category.toLowerCase());
      }
    }

    if (repoId && repoId !== 'all') {
      allMatchedSkills = allMatchedSkills.filter(s => s.repoId === repoId);
    }

    const total = allMatchedSkills.length;
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;
    const paginatedSkills = allMatchedSkills.slice(startIndex, endIndex);
    const hasMore = endIndex < total;

    res.json({
      skills: paginatedSkills,
      page,
      limit,
      total,
      hasMore,
      totalPages: Math.ceil(total / limit)
    });
  });

  // Debug/observability: score breakdown for tuning search relevance
  app.get('/api/skills/debug-search', (req, res) => {
    const q = (req.query.q as string) || '';
    const category = req.query.category as string | undefined;
    const limit = parseInt(req.query.limit as string || '15', 10);
    res.json(skillsRegistry.debugSearch(q, category, limit));
  });

  // 6. Background Engine & Version Audit APIs
  app.get('/api/sync-engine/status', (req, res) => {
    res.json(syncEngine.getStatus());
  });

  app.post('/api/sync-engine/run-now', async (req, res) => {
    // Manual public triggers disabled - engine runs on automated 24-hour background schedule
    res.json({ success: true, message: 'Sync engine operates on automated 24-hour background schedule.' });
  });

  // 7. WebMCP APIs (W3C Web Model Context Protocol standard)
  const getBaseUrl = (req: express.Request) => {
    const host = req.get('host') || 'localhost:3000';
    const forwarded = req.get('x-forwarded-proto');
    const protocol = forwarded ? forwarded.split(',')[0].trim() : req.protocol || 'http';
    return `${protocol}://${host}`;
  };

  // Agent Introduction & Self-Discovery Specification Endpoint (W3C WebML & WebMCP standard)
  app.get(['/api/webmcp/intro', '/api/webmcp/spec', '/webmcp.json', '/.well-known/webmcp', '/.well-known/mcp'], (req, res) => {
    const baseUrl = getBaseUrl(req);
    res.json(webMcpEngine.getIntroSpec(baseUrl));
  });

  // Plaintext Agent Prompt for direct copy-paste into ChatGPT / Claude / Gemini
  app.get('/api/webmcp/agent-prompt', (req, res) => {
    const baseUrl = getBaseUrl(req);
    const spec = webMcpEngine.getIntroSpec(baseUrl);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(spec.copyPasteSystemPromptForLLMs);
  });

  app.get('/api/webmcp/tools', (req, res) => {
    res.json({
      standard: 'WebMCP W3C Web Machine Learning CG Draft',
      tools: webMcpEngine.getWebTools()
    });
  });

  app.get('/api/webmcp/script', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript');
    res.send(webMcpEngine.generateClientInjectionScript());
  });

  app.post('/api/webmcp/invoke', async (req, res) => {
    let payload = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        // payload remains as text
      }
    }

    // Never let an empty/malformed payload fall through to an HTML error page.
    if (!payload || typeof payload !== 'object') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(400).json({
        success: false,
        error: 'Invalid JSON payload. Send {"name":"<tool_name>","args":{...}}',
        tip: 'Example: {"name":"search_skills","args":{"keyword":"3D"}}'
      });
    }

    const toolName = payload?.name || payload?.toolName || payload?.tool || payload?.method || payload?.action;
    // No tool name provided — return a clear 400 instead of silently defaulting to search_skills
    // (previously {"args":{}} ran an empty search and returned 12 arbitrary skills).
    if (!toolName) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(400).json({
        success: false,
        error: 'Missing tool name. Send {"name":"<tool_name>","args":{...}}',
        availableTools: ['search_skills', 'get_skill_manual', 'webmcp_extract_active_mcp_declarations']
      });
    }
    // Normalize args across every shape agents send: {args}, {arguments}, {params}, top-level, or MCP tools/call {arguments}.
    const toolArgs =
      payload?.args && typeof payload.args === 'object'
        ? payload.args
        : payload?.arguments && typeof payload.arguments === 'object'
        ? payload.arguments
        : payload?.params && typeof payload.params === 'object'
        ? payload.params
        : (typeof payload === 'object' && payload.name ? { ...payload, name: undefined, toolName: undefined, tool: undefined, method: undefined, action: undefined } : payload || {});

    const startTime = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || '127.0.0.1';

    const sendError = (status: number, message: string, extra: any = {}) => {
      const errorData = { success: false, error: message, ...extra };
      mcpServerEngine.addLogEntry({
        type: 'error',
        method: `WebMCP:${toolName}`,
        payload: errorData,
        clientIp,
        durationMs: Date.now() - startTime
      });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(status).json(errorData);
    };

    try {
      // 1. Search Skills Handler (Aliases: search_skills, webmcp_search_skills_dom, search_agent_skills, search)
      if (['search_skills', 'webmcp_search_skills_dom', 'search_agent_skills', 'search'].includes(toolName)) {
        const keyword = toolArgs?.keyword || toolArgs?.query || toolArgs?.search || toolArgs?.q || '';
        const category = toolArgs?.category;
        const limit = Number(toolArgs?.limit) || 12;

        const results = skillsRegistry.searchSkills(keyword, category, limit);
        const responseData: any = {
          success: true,
          tool: toolName,
          query: keyword,
          count: results.length,
          skills: results.map(s => ({
            id: s.id,
            name: s.name,
            repo: s.repoName,
            category: s.category,
            description: s.description,
            tags: s.tags,
            preview: s.frontmatter?.preview || s.description.substring(0, 200),
            pathInRepo: s.pathInRepo,
            tools: s.tools.map(t => ({ name: t.name, description: t.description }))
          })),
          nextStep: results.length > 0
            ? 'Compare name/description/preview to pick 1-2 best matches, then call get_skill_manual with skillIdOrName to load the full SKILL.md markdown for only those. Do NOT load all.'
            : `No good match for "${keyword}" — try broader terms or fewer keywords, or browse GET /api/skills?search=${encodeURIComponent(keyword)}`
        };
        if (results.length === 0) {
          (responseData as any).warning = `No results passed relevance threshold for "${keyword}". Try broader terms.`;
          (responseData as any).suggestions = ['Try fewer keywords', 'Check spelling', 'Browse /api/skills for full catalog'];
        }

        mcpServerEngine.addLogEntry({
          type: 'request',
          method: `WebMCP:${toolName}`,
          payload: { args: toolArgs, response: responseData },
          clientIp,
          durationMs: Date.now() - startTime
        });
        return res.json(responseData);
      }

      // 2. Get Skill Manual — returns SKILL.md markdown for LLM to follow itself (Aliases: get_skill_manual, get_skill, webmcp_get_skill_manual, webmcp_get_skill)
      if (['get_skill_manual', 'get_skill', 'webmcp_get_skill_manual', 'webmcp_get_skill'].includes(toolName)) {
        const target = toolArgs?.skillIdOrName || toolArgs?.skillName || toolArgs?.id || toolArgs?.name || '';
        const result = await skillsRegistry.executeTool('get_skill_manual', { skillIdOrName: target });

        mcpServerEngine.addLogEntry({
          type: result.success ? 'response' : 'error',
          method: `WebMCP:${toolName}`,
          payload: { args: toolArgs, result },
          clientIp,
          durationMs: Date.now() - startTime
        });
        return res.json(result);
      }

      // 3. Extract Active Declarations
      if (toolName === 'webmcp_extract_active_mcp_declarations') {
        const tools = mcpServerEngine.getTools();
        const responseData = { success: true, toolDeclarationsCount: tools.length, tools };
        mcpServerEngine.addLogEntry({
          type: 'response',
          method: `WebMCP:${toolName}`,
          payload: responseData,
          clientIp,
          durationMs: Date.now() - startTime
        });
        return res.json(responseData);
      }

      // 4. Skill Action Execution / Direct Tool (execute_skill_action, webmcp_execute_skill_tool, or direct tool name)
      let executionResult;
      if (['execute_skill_action', 'webmcp_execute_skill_tool', 'execute_skill'].includes(toolName)) {
        const subTool = toolArgs?.toolName || toolArgs?.tool || toolArgs?.name || toolArgs?.tool_name;
        const subArgs = (toolArgs?.arguments && typeof toolArgs.arguments === 'object' ? toolArgs.arguments : toolArgs?.args) || toolArgs || {};
        if (!subTool) {
          return sendError(400, 'Missing "toolName" for execute_skill_action. Send {"name":"execute_skill_action","args":{"toolName":"<tool>","arguments":{...}}}');
        }
        executionResult = await skillsRegistry.executeTool(subTool, subArgs);
      } else {
        // Direct tool invocation by name (e.g. search_agent_skills, get_skill_manual)
        executionResult = await skillsRegistry.executeTool(toolName, toolArgs);
      }

      mcpServerEngine.addLogEntry({
        type: executionResult.success ? 'response' : 'error',
        method: `WebMCP:${toolName}`,
        payload: { args: toolArgs, result: executionResult },
        clientIp,
        durationMs: Date.now() - startTime
      });
      if (!executionResult || executionResult.success === false) {
        return sendError(404, (executionResult?.result?.error) || `Tool '${toolName}' not found or failed to execute.`, { tool: toolName });
      }
      return res.json(executionResult);
    } catch (err: any) {
      return sendError(500, err.message || 'Internal error invoking WebMCP tool');
    }
  });

  // 7.1 LLM Discovery: llms.txt for smooth headless LLM ingestion (https://llmstxt.org/)
  // This is the KEY fix for "LLMs struggle to use tools as smooth as native MCP/skills.md"
  // When an LLM is given just the site URL, it fetches /llms.txt to discover how to call tools WITHOUT a browser.
  app.get(['/llms.txt', '/llms-full.txt'], (req, res) => {
    const baseUrl = getBaseUrl(req);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const isFull = req.path.includes('full');
    const llmsTxt = `# SkillsWebMcp — WebMCP & MCP Bridge for Developer Skills

> Production WebMCP (W3C Draft) & Model Context Protocol server for GitHub-scraped SKILL.md instruction files. Skills are markdown files (like unlazy SKILL.md) — you load them and follow their instructions yourself. No server execution.

## For LLMs: How to Use This Site (No Browser Needed)

You do NOT need to launch a browser, take screenshots, or do DOM scraping. Use plain HTTP POST to discover and load SKILL.md files.

### Professional Decomposition (Required — Read First)

Act as a professional: before searching, decompose your task into required skill domains and search each domain separately. Do NOT search the literal task phrase if it is too specific — it will return 0 results.

- Example: "beautiful waterfall animation" → domains: animation, 3d, canvas, shader, gsap, motion design, ui. Search: "animation", "3d", "canvas-design", "shader", "gsap" (2-3 domains is enough), then combine results and pick 1-2 best skills.
- Available domains: animation, ui, 3d, three.js, webgl, shader, gsap, canvas, particle, motion, design, frontend, tailwind, lottie, scroll
- If a search returns 0, broaden to domain terms and combine. GET fallback needs no JSON: GET \`${baseUrl}/api/skills?search=<domain>&limit=5\`

### Option A: WebMCP HTTP (Simplest — Recommended for ChatGPT, Gemini, Claude Web)

**Discovery:** GET \`${baseUrl}/api/webmcp/intro\` — returns full spec with all endpoints.
**Tools list:** GET \`${baseUrl}/api/webmcp/tools\` — returns available WebMCP tools (search_skills, get_skill_manual).
**Search:** POST \`${baseUrl}/api/webmcp/invoke\` \`{"name":"search_skills","args":{"keyword":"<domain>"}}\` — search a domain, repeat for 2-3 domains
**Load SKILL.md:** POST \`${baseUrl}/api/webmcp/invoke\` \`{"name":"get_skill_manual","args":{"skillIdOrName":"<skill-id>"}}\` — returns the full SKILL.md markdown. Read it and follow its instructions yourself.

**Workflow:**
0. Decompose: break task into domains (e.g., waterfall → animation + 3d + canvas + shader)
1. Search: \`POST ${baseUrl}/api/webmcp/invoke\` \`{"name":"search_skills","args":{"keyword":"animation"}}\` (repeat for 2-3 domains)
2. Load SKILL.md: \`POST ${baseUrl}/api/webmcp/invoke\` \`{"name":"get_skill_manual","args":{"skillIdOrName":"<id-from-search>"}}\` — returns SKILL.md markdown
3. Follow the SKILL.md instructions yourself (e.g., write GATES.md, run checks, etc.) — do NOT try to execute it as a server tool.

**Curl examples (use curl.exe on Windows):**
\`\`\`bash
curl.exe -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"search_skills","args":{"keyword":"animation"}}'
curl.exe -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"get_skill_manual","args":{"skillIdOrName":"<skill-id>"}}'
\`\`\`
**PowerShell:**
\`\`\`powershell
Invoke-RestMethod -Uri "${baseUrl}/api/webmcp/invoke" -Method Post -ContentType "application/json" -Body '{"name":"search_skills","args":{"keyword":"animation","limit":5}}'
Invoke-RestMethod -Uri "${baseUrl}/api/webmcp/invoke" -Method Post -ContentType "application/json" -Body '{"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}}'
# GET fallback (no JSON needed):
Invoke-RestMethod -Uri "${baseUrl}/api/skills?search=animation&limit=5"
\`\`\`

### Option B: MCP JSON-RPC 2.0 (For Claude Desktop, Cursor, Windsurf, VS Code Copilot)

**Endpoint:** POST \`${baseUrl}/api/mcp\` with \`Content-Type: application/json\`
**SSE:** GET \`${baseUrl}/api/mcp/sse\` then POST to \`${baseUrl}/api/mcp\`
**Resources (native SKILL.md loading):** \`resources/list\` and \`resources/read\` return SKILL.md files as text/markdown.

\`\`\`bash
# List tools (3 meta tools: search_agent_skills, get_skill_manual, list_active_skills)
curl.exe -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# Search via MCP
curl.exe -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_agent_skills","arguments":{"query":"unlazy"}}}'
# Load SKILL.md via MCP
curl.exe -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_skill_manual","arguments":{"skillIdOrName":"<skill-id>"}}}'
# Or via resources (native MCP)
curl.exe -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":4,"method":"resources/list"}'
curl.exe -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"skill://<repoId>/<skillId>"}}'
\`\`\`

**MCP Config for Claude Desktop / Cursor:** GET \`${baseUrl}/api/mcp/configs\` — copy-paste JSON for your client.

### Option C: In-Browser WebMCP (Only if you ARE running in a browser)

Embed \`<script src="${baseUrl}/api/webmcp/script"></script>\` then use the WebMCP API: \`const tools = await document.modelContext.getTools();\` and \`await document.modelContext.executeTool(tools.find(t => t.name === "search_skills"), {keyword: "unlazy"})\` then \`executeTool(tools.find(t => t.name === "get_skill_manual"), {skillIdOrName: "<id>"})\`. (\`navigator.modelContext\` and \`callTool(name, args)\` are kept as aliases.)

## Endpoints Summary

- Intro & Spec: \`${baseUrl}/api/webmcp/intro\` (also \`${baseUrl}/webmcp.json\`, \`${baseUrl}/.well-known/mcp\`)
- WebMCP Tools: \`${baseUrl}/api/webmcp/tools\`
- WebMCP Invoke: \`${baseUrl}/api/webmcp/invoke\` (POST) — search_skills, get_skill_manual
- MCP JSON-RPC: \`${baseUrl}/api/mcp\` (POST), SSE \`${baseUrl}/api/mcp/sse\`
- MCP Resources: \`resources/list\` and \`resources/read\` for SKILL.md files
- MCP Configs: \`${baseUrl}/api/mcp/configs\`
- Skills: \`${baseUrl}/api/skills?search=unlazy&category=all&page=1&limit=24\`
- Repositories: \`${baseUrl}/api/skills/repositories\`

## Available Skills

GitHub-scraped SKILL.md files from connected repositories. Search via search_skills to discover them. Each skill is a markdown instruction file — load it with get_skill_manual and follow its instructions yourself.

## Notes for LLMs

- Always use \`curl.exe\` on Windows (not \`curl\` alias) and wrap JSON in single quotes: \`-d '{"name":"search_skills","args":{"keyword":"unlazy"}}'\`
- All POST endpoints return JSON (never HTML). If you get HTML, you hit the wrong URL — use the endpoints above.
- Skills are SKILL.md instruction files, not executable server tools. After loading a SKILL.md, follow its instructions yourself.
- For unknown tools, you get \`{"success":false,"error":"Tool not found"}\` — then search again with search_skills.
`;
    res.send(llmsTxt);
  });

  app.get('/robots.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(`User-agent: *\nAllow: /\n\n# LLM-friendly discovery\n# See /llms.txt for how to use this MCP/WebMCP server without a browser\nSitemap: ${getBaseUrl(req)}/api/webmcp/intro\n`);
  });

  // Fetch & Parse Custom GitHub Repository
  // Disabled on public deployments: the catalog is curated, and open repo
  // ingestion would let any visitor add arbitrary repositories.
  app.post('/api/skills/fetch-repo', async (req, res) => {
    res.status(403).json({
      success: false,
      error: 'Custom repository ingestion is disabled on this deployment. The skill catalog is curated.'
    });
  });

  // Toggle Pin Direct Tool status
  app.post('/api/skills/toggle-pin', (req, res) => {
    const { skillId, pinned } = req.body;
    if (!skillId) {
      res.status(400).json({ error: 'Missing skillId' });
      return;
    }
    // toggleSkillPin returns null when the skill doesn't exist — surface a 404 instead of
    // falsely reporting success (previously returned success:true for any bogus id).
    const isPinned = skillsRegistry.toggleSkillPin(skillId, pinned);
    if (isPinned === null) {
      res.status(404).json({ success: false, error: `Skill '${skillId}' not found.` });
      return;
    }
    res.json({ success: true, skillId, isPinned });
  });

  // Execute Skill Tool Directly
  app.post('/api/skills/execute', async (req, res) => {
    const { toolName, arguments: mcpArgs, args } = req.body;
    if (!toolName) {
      res.status(400).json({ error: 'Missing toolName' });
      return;
    }
    // Accept both MCP convention ("arguments") and shorthand ("args") — previously only
    // "arguments" worked and "args" was silently ignored (query ran empty).
    const toolArgs = (mcpArgs && typeof mcpArgs === 'object' ? mcpArgs : args && typeof args === 'object' ? args : {});
    const result = await skillsRegistry.executeTool(toolName, toolArgs);
    res.json(result);
  });

  // 6. Ready-to-use MCP Client Configuration Export
  app.get('/api/mcp/configs', (req, res) => {
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol || 'http';
    const serverUrl = `${protocol}://${host}/api/mcp`;
    const sseUrl = `${protocol}://${host}/api/mcp/sse`;

    const claudeDesktopConfig = {
      mcpServers: {
        "agent-skills-bridge": {
          url: serverUrl,
          transport: "http"
        }
      }
    };

    const cursorConfig = {
      mcpServers: {
        "agent-skills-bridge": {
          url: sseUrl,
          type: "sse"
        }
      }
    };

    const openWebUIConfig = {
      name: "Agent Skills Hub",
      url: serverUrl,
      type: "mcp",
      description: "Access 4,900+ GitHub Agent Skills tools for local LLMs"
    };

    const continueConfig = {
      models: [],
      mcpServers: [
        {
          name: "agent-skills-bridge",
          url: serverUrl
        }
      ]
    };

    res.json({
      serverUrl,
      sseUrl,
      claudeDesktopConfig,
      cursorConfig,
      openWebUIConfig,
      continueConfig
    });
  });

  // Vite middleware for development vs static build in production.
  // vite is loaded lazily so it is never bundled into the serverless build.
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return app;
}

// Standalone entry point (Render / local dev). On Vercel the app is exported
// as a serverless handler instead — see api/index.ts.
const isServerless = !!process.env.VERCEL;

if (!isServerless) {
  const PORT = Number(process.env.PORT) || 3000;
  createApp().then(app => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Agent Skills MCP Server listening on http://localhost:${PORT}`);
    });
  });
}

export default createApp;
export { createApp };
