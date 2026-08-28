import { WebMCPTool } from '../src/types.js';

/**
 * WebMCP Engine - implementation of the WebMCP proposal
 * (https://github.com/webmachinelearning/webmcp).
 * Exposes web app components, live pages, DOM actions, and loaded agent skills as tools
 * for AI browser agents via document.modelContext.
 *
 * Spec surface:
 * - Imperative API: document.modelContext.registerTool(tool, { signal }), getTools(), executeTool(tool, args, { signal })
 * - "toolchange" event when tools are added/removed
 * - Declarative API: <form toolname tooldescription toolautosubmit> with toolparamdescription on inputs
 * - navigator.modelContext + callTool() kept as back-compat aliases
 */
export class WebMCPEngine {
  private static instance: WebMCPEngine;
  private webTools: Map<string, WebMCPTool> = new Map();

  private constructor() {
    this.registerStandardWebTools();
  }

  public static getInstance(): WebMCPEngine {
    if (!WebMCPEngine.instance) {
      WebMCPEngine.instance = new WebMCPEngine();
    }
    return WebMCPEngine.instance;
  }

  private registerStandardWebTools() {
    const defaultWebTools: WebMCPTool[] = [
      {
        name: 'search_skills',
        description: 'Universal Search Tool: Searches 4,900+ agent skills by domain keyword. Act as a professional: decompose your task into skill domains first (e.g., "waterfall animation" -> animation, 3d, canvas, shader, gsap) and search each domain separately. Do NOT search the literal task phrase if too specific. Alias: webmcp_search_skills_dom, search_agent_skills.',
        inputSchema: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: 'Domain keyword to search (e.g., "animation", "3d", "canvas", "shader", "gsap"). Decompose your task into domains first — do not search literal phrases like "waterfall animation".' },
            category: { type: 'string', description: 'Optional category filter' },
            limit: { type: 'number', description: 'Max results to return (default 10)' }
          },
          required: ['keyword']
        },
        targetSelector: '#skill-search-input',
        actionType: 'api_fetch',
        status: 'active'
      },
      {
        name: 'webmcp_search_skills_dom',
        description: 'Alias for search_skills: Searches 4,900+ developer and 3D agent skills by keyword or category.',
        inputSchema: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: 'Search term or technology' },
            category: { type: 'string', description: 'Optional skill category filter' }
          },
          required: ['keyword']
        },
        targetSelector: '#skill-search-input',
        actionType: 'dom_query',
        status: 'active'
      },
      {
        name: 'get_skill_manual',
        description: 'Retrieves complete markdown instructions, guidelines, triggers, and runnable tool schemas for any skill by ID or keyword (e.g. "skill-css-3d-scene-mesh-synthesizer", "3d bee", "git").',
        inputSchema: {
          type: 'object',
          properties: {
            skillIdOrName: { type: 'string', description: 'The skill ID or name (e.g. "skill-css-3d-scene-mesh-synthesizer" or "3D")' }
          },
          required: ['skillIdOrName']
        },
        targetSelector: '#active-tools-grid',
        actionType: 'api_fetch',
        status: 'active'
      },
      {
        name: 'webmcp_extract_active_mcp_declarations',
        description: 'Reads and validates all active Model Context Protocol tools declared on this server.',
        inputSchema: {
          type: 'object',
          properties: {
            format: { type: 'string', enum: ['json', 'mcp-2024-11-05', 'schema'], default: 'json' }
          }
        },
        targetSelector: 'body',
        actionType: 'data_extract',
        status: 'active'
      }
    ];

    for (const tool of defaultWebTools) {
      this.webTools.set(tool.name, tool);
    }
  }

  public getWebTools(): WebMCPTool[] {
    return Array.from(this.webTools.values());
  }

  public registerWebTool(tool: WebMCPTool): void {
    this.webTools.set(tool.name, tool);
  }

  public unregisterWebTool(toolName: string): boolean {
    return this.webTools.delete(toolName);
  }

  /**
   * Generates comprehensive LLM Agent Intro & Self-Discovery Specification.
   * Enables any AI model (Gemini, Claude, GPT, browser agent) given this endpoint
   * to immediately understand how to communicate with and execute WebMCP and MCP tools.
   */
  public getIntroSpec(baseUrl: string = 'http://localhost:3000') {
    const tools = this.getWebTools();
    const primaryTools = tools.filter(t => ['search_skills', 'get_skill_manual'].includes(t.name));
    return {
      protocol: 'WebMCP (W3C Web Machine Learning CG Draft) & Model Context Protocol',
      service: 'SkillsWebMcp Agent Tools Bridge',
      version: '1.0.0',
      description: 'Production WebMCP and MCP server providing GitHub-scraped SKILL.md instruction files. LLMs discover skills via search, load the SKILL.md markdown, and follow its instructions themselves — no server execution.',
      // Professional task decomposition — critical for ALL LLMs. Direct phrases like "waterfall animation" return 0; decompose into domains first.
      professionalDecomposition: {
        instruction: 'Act as a professional: before searching, decompose your task into required skill domains and search each domain separately. Do not search the literal task phrase if it is too specific.',
        example: {
          task: 'beautiful waterfall animation',
          domains: ['animation', '3d', 'canvas', 'shader', 'gsap', 'motion design', 'ui'],
          searches: ['animation', '3d', 'canvas-design', 'shader', 'gsap'],
          note: 'Combine results from 2-3 domain searches, then pick 1-2 best skills and load their SKILL.md.'
        },
        rule: 'If a search returns 0 results, broaden to domain terms (animation, ui, 3d, three.js, webgl, shader, gsap, canvas, particle, motion) and combine.',
        availableDomains: ['animation', 'ui', '3d', 'three.js', 'webgl', 'shader', 'gsap', 'canvas', 'particle', 'motion', 'design', 'frontend', 'tailwind', 'lottie', 'scroll']
      },
      quickStart: {
        step0_decompose: 'Decompose task into domains first (e.g., waterfall -> animation + 3d + canvas + shader)',
        step1_search: `POST ${baseUrl}/api/webmcp/invoke  body {"name":"search_skills","args":{"keyword":"<domain>"}}  (repeat for 2-3 domains)`,
        step2_load: `POST ${baseUrl}/api/webmcp/invoke  body {"name":"get_skill_manual","args":{"skillIdOrName":"<id-from-step1>"}}`,
        getFallback: `GET ${baseUrl}/api/skills?search=<domain>&limit=5  (no JSON body needed)`,
        curl_search: `curl.exe -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"search_skills","args":{"keyword":"<domain>"}}'`,
        curl_load: `curl.exe -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}}'`,
        powershell_search: `Invoke-RestMethod -Uri "${baseUrl}/api/webmcp/invoke" -Method Post -ContentType "application/json" -Body '{"name":"search_skills","args":{"keyword":"<domain>","limit":5}}'`,
        powershell_load: `Invoke-RestMethod -Uri "${baseUrl}/api/webmcp/invoke" -Method Post -ContentType "application/json" -Body '{"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}}'`,
      },
      agentInstructions: {
        role: 'You are an intelligent AI Agent with access to SkillsWebMcp SKILL.md instruction files.',
        howToUseWebMCP: [
          '0. Decompose like a pro: Break your task into skill domains first (e.g., "waterfall animation" -> animation + 3d + canvas + shader + gsap). Search each domain separately — do NOT search the literal phrase if it is too specific.',
          '1. HTTP / REST Agent: Call POST `${baseUrl}/api/webmcp/invoke` with JSON body `{"name": "search_skills", "args": {"keyword": "<domain>"}}` to discover SKILL.md files. No browser needed. Repeat for 2-3 domains and combine results.',
          '2. Load SKILL.md: Call POST `${baseUrl}/api/webmcp/invoke` with `{"name": "get_skill_manual", "args": {"skillIdOrName": "<skill-id>"}}` — returns the full SKILL.md markdown. Read it and follow its instructions yourself.',
          '3. In-Browser: Pages embedding <script src="${baseUrl}/api/webmcp/script"></script> expose the WebMCP API on document.modelContext. Discover tools with `await document.modelContext.getTools()` and run one with `await document.modelContext.executeTool(tool, {keyword: "..."})` (navigator.modelContext and callTool(name, args) are kept as aliases).',
          '4. MCP JSON-RPC 2.0: Connect to POST `${baseUrl}/api/mcp` or SSE `${baseUrl}/api/mcp/sse`. Use tools search_agent_skills and get_skill_manual, or resources/list and resources/read for SKILL.md files.'
        ],
        quickWorkflow: {
          step1_search: {
            tool: 'search_skills',
            httpExample: `curl -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"search_skills","args":{"keyword":"unlazy"}}'`
          },
          step2_manual: {
            tool: 'get_skill_manual',
            httpExample: `curl -X POST ${baseUrl}/api/webmcp/invoke -H "Content-Type: application/json" -d '{"name":"get_skill_manual","args":{"skillIdOrName":"<skill-id-from-search>"}}'`,
            note: 'Returns the full SKILL.md markdown. Read it and follow its instructions — do not try to execute it as a server tool.'
          }
        }
      },
      endpoints: {
        introAndSpec: `${baseUrl}/api/webmcp/intro`,
        toolsList: `${baseUrl}/api/webmcp/tools`,
        invokeTool: `${baseUrl}/api/webmcp/invoke`,
        clientPolyfillScript: `${baseUrl}/api/webmcp/script`,
        mcpRpcEndpoint: `${baseUrl}/api/mcp`,
        mcpSseEndpoint: `${baseUrl}/api/mcp/sse`,
        repositoriesList: `${baseUrl}/api/skills/repositories`
      },
      availableWebTools: primaryTools.map(t => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        actionType: t.actionType,
        targetSelector: t.targetSelector
      })),
      copyPasteSystemPromptForLLMs: `SkillsWebMcp at ${baseUrl}: Act as a professional — decompose your task into skill domains first (e.g., "waterfall animation" -> animation + 3d + canvas + shader). Then POST ${baseUrl}/api/webmcp/invoke {"name":"search_skills","args":{"keyword":"<domain>"}} for 2-3 domains, then {"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}} and follow the SKILL.md yourself. GET fallback: ${baseUrl}/api/skills?search=<domain>`
    };
  }

  /**
   * Generates the client-side polyfill for the WebMCP API
   * (https://github.com/webmachinelearning/webmcp).
   *
   * Spec surface implemented here:
   * - document.modelContext.registerTool(tool, { signal, exposedTo }) — aborting the signal unregisters
   * - document.modelContext.getTools({ fromOrigins }) -> [{ name, description, inputSchema, origin }]
   * - document.modelContext.executeTool(tool, args, { signal })
   * - "toolchange" event on document.modelContext when tools are added/removed
   * - Declarative tools: <form toolname tooldescription toolautosubmit> with
   *   toolparamdescription on named inputs, compiled into an input schema.
   *
   * Back-compat aliases are kept: navigator.modelContext and callTool(name, args),
   * since earlier docs referenced them.
   */
  public generateClientInjectionScript(): string {
    const initialTools = this.getWebTools();
    return `
      (function() {
        if (typeof window === 'undefined') return;
        if (window.__WEBMCP_INITIALIZED__) return;

        var origin = location.origin;

        // ---- internal registry -------------------------------------------
        // name -> { name, description, inputSchema, execute, origin, declarative, el }
        var _tools = new Map();
        var _dispatcher = new EventTarget();

        function fireToolChange() {
          try { _dispatcher.dispatchEvent(new Event('toolchange')); } catch (e) {}
        }

        function addTool(tool, opts) {
          opts = opts || {};
          _tools.set(tool.name, {
            name: tool.name,
            description: tool.description || '',
            inputSchema: tool.inputSchema || { type: 'object', properties: {} },
            execute: typeof tool.execute === 'function' ? tool.execute : null,
            origin: origin,
            exposedTo: opts.exposedTo || null,
            declarative: !!tool.__declarative,
            el: tool.__el || null
          });
          fireToolChange();
        }

        function removeTool(name) {
          if (_tools.delete(name)) fireToolChange();
        }

        // ---- declarative forms -------------------------------------------
        // <form toolname="..." tooldescription="..." toolautosubmit>
        //   <input name="x" toolparamdescription="..." required>
        function synthesizeSchema(form) {
          var properties = {};
          var required = [];
          form.querySelectorAll('[name]').forEach(function(input) {
            var pname = input.getAttribute('name');
            if (!pname) return;
            var prop = { type: 'string' };
            var t = input.tagName.toLowerCase();
            if (t === 'input') {
              var itype = (input.getAttribute('type') || 'text').toLowerCase();
              if (itype === 'number' || itype === 'range') prop.type = 'number';
              else if (itype === 'checkbox') prop.type = 'boolean';
              else if (itype === 'date') prop.type = 'string';
            } else if (t === 'select') {
              var opts = [];
              input.querySelectorAll('option').forEach(function(o) { if (o.value) opts.push(o.value); });
              if (opts.length) prop.enum = opts;
            }
            var desc = input.getAttribute('toolparamdescription');
            if (desc) prop.description = desc;
            properties[pname] = prop;
            if (input.hasAttribute('required')) required.push(pname);
          });
          var schema = { type: 'object', properties: properties };
          if (required.length) schema.required = required;
          return schema;
        }

        function scanDeclarativeTools() {
          if (typeof document === 'undefined') return;
          // Drop declarative tools whose form left the DOM
          _tools.forEach(function(t, name) {
            if (t.declarative && (!t.el || !t.el.isConnected)) removeTool(name);
          });
          document.querySelectorAll('form[toolname]').forEach(function(form) {
            var name = form.getAttribute('toolname');
            if (!name) return;
            var existing = _tools.get(name);
            if (existing && existing.declarative && existing.el === form) return;
            addTool({
              name: name,
              description: form.getAttribute('tooldescription') || 'Declarative WebMCP form tool',
              inputSchema: synthesizeSchema(form),
              __declarative: true,
              __el: form,
              execute: function(args) {
                // Fill the form, then submit (auto or user-confirmed per toolautosubmit)
                Object.keys(args || {}).forEach(function(k) {
                  var el = form.querySelector('[name="' + k + '"]');
                  if (!el) return;
                  if (el.type === 'checkbox') el.checked = !!args[k];
                  else el.value = args[k];
                });
                if (form.hasAttribute('toolautosubmit')) {
                  var submitter = form.querySelector('[type="submit"]');
                  if (submitter && typeof submitter.click === 'function') submitter.click();
                  else if (typeof form.requestSubmit === 'function') form.requestSubmit();
                  else form.submit();
                  return { submitted: true, form: name };
                }
                var btn = form.querySelector('[type="submit"]');
                if (btn && typeof btn.focus === 'function') btn.focus();
                return { submitted: false, awaitingUserSubmit: true, form: name };
              }
            });
          });
        }

        // ---- the ModelContext object --------------------------------------
        var modelContext = {
          // EventTarget-ish: toolchange listeners
          addEventListener: function(type, fn) { _dispatcher.addEventListener(type, fn); },
          removeEventListener: function(type, fn) { _dispatcher.removeEventListener(type, fn); },

          // Imperative registration per spec. Abort the signal to unregister.
          registerTool: function(tool, opts) {
            opts = opts || {};
            if (!tool || !tool.name) {
              return Promise.reject(new TypeError('registerTool requires a tool with a "name".'));
            }
            addTool(tool, opts);
            if (opts.signal) {
              if (opts.signal.aborted) removeTool(tool.name);
              else opts.signal.addEventListener('abort', function() { removeTool(tool.name); }, { once: true });
            }
            return Promise.resolve();
          },

          // Discovery per spec: returns RegisteredTool dictionaries.
          getTools: function(opts) {
            scanDeclarativeTools();
            var fromOrigins = (opts && opts.fromOrigins) || null;
            var list = [];
            _tools.forEach(function(t) {
              if (fromOrigins && t.origin !== origin && fromOrigins.indexOf(t.origin) === -1) return;
              list.push({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema,
                origin: t.origin
              });
            });
            return Promise.resolve(list);
          },

          // Execution per spec: executeTool(tool, args, { signal })
          executeTool: function(tool, args, opts) {
            opts = opts || {};
            var name = typeof tool === 'string' ? tool : (tool && tool.name);
            if (!name) return Promise.reject(new TypeError('executeTool requires a tool (or tool name).'));
            scanDeclarativeTools();
            var entry = _tools.get(name);
            if (!entry) return Promise.reject(new Error('WebMCP tool "' + name + '" is not registered.'));
            if (opts.signal && opts.signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));

            var run;
            if (typeof entry.execute === 'function') {
              // Local execute callback receives (args, options-with-signal) per spec
              run = Promise.resolve().then(function() { return entry.execute(args || {}, { signal: opts.signal }); });
            } else {
              // Server-backed tool: route to the bridge endpoint
              run = fetch('/api/webmcp/invoke', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: name, args: args || {} }),
                signal: opts.signal
              }).then(function(res) {
                if (!res.ok) throw new Error('WebMCP tool invocation failed with HTTP ' + res.status);
                return res.json();
              });
            }
            return run;
          },

          // Back-compat alias (pre-spec naming kept so older docs still work)
          callTool: function(name, args) {
            return this.executeTool(name, args);
          }
        };

        // Seed server-provided bridge tools (execute is null -> routed to /api/webmcp/invoke)
        (${JSON.stringify(initialTools)}).forEach(function(t) { addTool(t); });

        // Attach per spec: document.modelContext is the primary surface.
        // navigator.modelContext kept as an alias for earlier integrations.
        try {
          if (!document.modelContext) {
            Object.defineProperty(document, 'modelContext', { value: modelContext, configurable: true, enumerable: true });
          }
          if (!navigator.modelContext) {
            Object.defineProperty(navigator, 'modelContext', { value: modelContext, configurable: true, enumerable: true });
          }
        } catch (e) {
          document.modelContext = modelContext;
          navigator.modelContext = modelContext;
        }
        window.webMCP = modelContext;
        window.__WEBMCP_INITIALIZED__ = true;

        // Initial + ongoing declarative scan
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', scanDeclarativeTools);
        } else {
          scanDeclarativeTools();
        }
        if (typeof MutationObserver !== 'undefined') {
          new MutationObserver(function() { scanDeclarativeTools(); }).observe(document.documentElement, { childList: true, subtree: true });
        }

        console.log('[WebMCP] active on document.modelContext (registerTool / getTools / executeTool, toolchange events, declarative form tools)');
      })();
    `;
  }
}

export const webMcpEngine = WebMCPEngine.getInstance();

