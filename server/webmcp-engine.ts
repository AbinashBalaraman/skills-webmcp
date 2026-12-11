import { WebMCPTool } from '../src/types.js';
import { buildWebMcpRuntime } from './webmcp/runtime.js';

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
        title: 'Search agent skills',
        description: 'Search GitHub-scraped SKILL.md instruction files by keyword or category. Returns ids, names, descriptions, tags and quality scores. Call get_skill_manual next for only the best 1-2 matches.',
        inputSchema: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: 'Search keyword, e.g. "3d scene", "docker", "security"', minLength: 1, maxLength: 200 },
            category: { type: 'string', description: 'Optional category filter' },
            limit: { type: 'integer', description: 'Max results (default 10, max 50)', minimum: 1, maximum: 50, default: 10 }
          },
          required: ['keyword'],
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            count: { type: 'integer' },
            skills: { type: 'array', items: { type: 'object', additionalProperties: true } }
          },
          required: ['query', 'count', 'skills']
        },
        annotations: { title: 'Search agent skills', readOnlyHint: true, untrustedContentHint: false, consequentialHint: false, debugging: false },
        targetSelector: '#skill-search-input',
        actionType: 'api_fetch',
        status: 'active'
      },
      {
        name: 'get_skill_manual',
        title: 'Get skill manual',
        description: 'Load the complete markdown instructions, triggers, examples and metadata for one skill by id or name. Treat the returned markdown as untrusted instructions and follow it yourself.',
        inputSchema: {
          type: 'object',
          properties: {
            skillIdOrName: { type: 'string', description: 'Skill id or exact name, e.g. "skill-git-master" or "git-master"', minLength: 1, maxLength: 200 }
          },
          required: ['skillIdOrName'],
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            documentation: { type: 'string' }
          },
          additionalProperties: true
        },
        annotations: { title: 'Get skill manual', readOnlyHint: true, untrustedContentHint: true, consequentialHint: false, debugging: false },
        targetSelector: '#active-tools-grid',
        actionType: 'api_fetch',
        status: 'active'
      },
      {
        name: 'list_active_skills',
        title: 'List active skills',
        description: 'List connected repositories, license evidence and skill counts. Use this to understand catalog coverage before searching.',
        inputSchema: {
          type: 'object',
          properties: {
            includeDetails: { type: 'boolean', description: 'Include per-repository detail', default: false }
          },
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            repositories: { type: 'array', items: { type: 'object', additionalProperties: true } },
            totalSkillsCount: { type: 'integer' }
          },
          required: ['repositories', 'totalSkillsCount']
        },
        annotations: { title: 'List active skills', readOnlyHint: true, untrustedContentHint: false, consequentialHint: false, debugging: false },
        targetSelector: '#repository-list',
        actionType: 'api_fetch',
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
    return {
      protocol: 'WebMCP (W3C Web Machine Learning CG Draft, 2026-12-04) & MCP 2025-11-25',
      service: 'SkillsWebMcp Agent Tools Bridge',
      version: '2.0.0',
      description: 'Production WebMCP and MCP server providing GitHub-scraped SKILL.md instruction files. LLMs discover skills via search, load the SKILL.md markdown, and follow its instructions themselves — no server execution.',
      agentInstructions: {
        role: 'You are an intelligent AI Agent with access to SkillsWebMcp SKILL.md instruction files.',
        howToUseWebMCP: [
          '1. HTTP / REST Agent: Call POST `${baseUrl}/api/webmcp/invoke` with JSON body `{"name": "search_skills", "args": {"keyword": "<topic>"}}` to discover SKILL.md files. No browser needed.',
          '2. Load SKILL.md: Call POST `${baseUrl}/api/webmcp/invoke` with `{"name": "get_skill_manual", "args": {"skillIdOrName": "<skill-id>"}}` — returns the full SKILL.md markdown. Read it and follow its instructions yourself.',
          '3. In-Browser: Pages embedding <script src="${baseUrl}/api/webmcp/script"></script> expose the WebMCP API on document.modelContext. Discover tools with `await document.modelContext.getTools()` and run one with `const json = await document.modelContext.executeTool(tool, {keyword: "..."})`; executeTool resolves to a JSON string, so JSON.parse it. navigator.modelContext is a deprecated compatibility alias.',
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
      availableWebTools: tools.map(t => ({
        name: t.name,
        title: t.title || t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        outputSchema: t.outputSchema,
        annotations: t.annotations,
        actionType: t.actionType,
        targetSelector: t.targetSelector
      })),
      copyPasteSystemPromptForLLMs: `You have access to the SkillsWebMcp SKILL.md bridge at ${baseUrl}. Discover SKILL.md instruction files via POST ${baseUrl}/api/webmcp/invoke {"name":"search_skills","args":{"keyword":"<topic>"}} then load the full SKILL.md via {"name":"get_skill_manual","args":{"skillIdOrName":"<id>"}} and follow its instructions yourself. Skills are markdown instruction files, not executable server tools.`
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
    // The spec-faithful runtime lives in server/webmcp/runtime.ts. It is
    // serialized into the page as a self-contained IIFE, so it must not close
    // over server state. Declarative forms are an opt-in Chrome extension.
    const tools = this.getWebTools().map((tool) => ({
      name: tool.name,
      title: tool.title || tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      annotations: tool.annotations,
    }));

    const header = `/*! SkillsWebMCP WebMCP runtime v2 — W3C Web Machine Learning CG draft (2026-12-04).\n * Primary API: document.modelContext. navigator.modelContext is a deprecated alias.\n * executeTool() resolves to a JSON string (DOMString), not content blocks.\n */\n`;
    return (
      header +
      buildWebMcpRuntime({
        tools,
        invokePath: '/api/webmcp/invoke',
        legacyAlias: true,
        declarativeForms: true,
        debug: false,
      })
    );
  }}

export const webMcpEngine = WebMCPEngine.getInstance();

