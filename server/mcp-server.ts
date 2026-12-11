import { skillsRegistry } from './skills-registry.js';
import { MCPLogEntry, MCPToolDefinition } from '../src/types.js';

/**
 * MCP engine implementing the JSON-RPC surface of MCP 2025-11-25.
 *
 * Transport concerns (sessions, SSE framing, Origin checks) live in
 * `server/mcp/streamable-http.ts`. This class is transport-agnostic so it can be
 * mounted over Streamable HTTP, the legacy SSE bridge, or called in tests.
 */

export const LATEST_PROTOCOL_VERSION = '2025-11-25';
export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export const SERVER_INFO = {
  name: 'skills-webmcp',
  title: 'Skills WebMCP Bridge',
  version: '2.0.0',
  description:
    'MCP and WebMCP bridge exposing GitHub-scraped SKILL.md instruction files. Skills are markdown: the caller reads and follows them; the server never executes skill code.',
};

const INSTRUCTIONS =
  'Search with search_agent_skills, then load only the 1-2 best matches with get_skill_manual. ' +
  'A SKILL.md is an instruction file: follow its steps yourself. Use resources/list + resources/read ' +
  'to read skills as resources. Prefer progressive disclosure: never load the whole catalog.';

const PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 200;

interface Paginated<T> {
  items: T[];
  nextCursor?: string;
}

function encodeCursor(offset: number): string {
  return Buffer.from(`o:${offset}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: unknown): number {
  if (cursor === undefined || cursor === null || cursor === '') return 0;
  if (typeof cursor !== 'string') {
    throw { code: -32602, message: 'Invalid cursor: expected an opaque string.' };
  }
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const match = /^o:(\d{1,9})$/.exec(decoded);
    if (!match) throw new Error('bad cursor');
    return Number(match[1]);
  } catch {
    throw { code: -32602, message: 'Invalid or expired cursor.' };
  }
}

function paginate<T>(items: T[], params: any, defaultSize = PAGE_SIZE): Paginated<T> {
  const offset = decodeCursor(params?.cursor);
  if (offset < 0 || offset > items.length) {
    throw { code: -32602, message: 'Invalid or expired cursor.' };
  }
  const requested = Number(params?.limit);
  const size = Number.isFinite(requested)
    ? Math.min(Math.max(Math.trunc(requested), 1), MAX_PAGE_SIZE)
    : defaultSize;
  const page = items.slice(offset, offset + size);
  const nextOffset = offset + size;
  return nextOffset < items.length ? { items: page, nextCursor: encodeCursor(nextOffset) } : { items: page };
}

function parseSkillUri(uri: string): { repoId?: string; skillId: string } | null {
  if (!uri.startsWith('skill://')) return null;
  const rest = uri.slice('skill://'.length);
  if (!rest) return null;
  const parts = rest.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts.length === 0) return null;
  if (parts.length === 1) return { skillId: parts[0] };
  return { repoId: parts[0], skillId: parts[parts.length - 1] };
}

function jsonRpcError(code: number, message: string, data?: unknown) {
  return { code, message, ...(data === undefined ? {} : { data }) };
}

export class MCPServerEngine {
  private logs: MCPLogEntry[] = [];
  private maxLogs = 100;
  private activeMode: 'progressive' | 'direct' = 'progressive';

  public getLogs(): MCPLogEntry[] {
    return this.logs;
  }

  public clearLogs() {
    this.logs = [];
  }

  public addLogEntry(entry: Omit<MCPLogEntry, 'id' | 'timestamp'>) {
    this.addLog(entry);
  }

  public getMode(): 'progressive' | 'direct' {
    return this.activeMode;
  }

  public getTools(mode?: 'progressive' | 'direct') {
    return skillsRegistry.getMCPToolDefinitions(mode || this.activeMode);
  }

  public setMode(mode: 'progressive' | 'direct') {
    this.activeMode = mode;
  }

  private addLog(entry: Omit<MCPLogEntry, 'id' | 'timestamp'>) {
    const log: MCPLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      ...entry,
    };
    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) this.logs = this.logs.slice(0, this.maxLogs);
  }

  // Handle incoming JSON-RPC 2.0 request. Arrays are kept for legacy callers;
  // the Streamable HTTP transport rejects batching per MCP 2025-06-18+.
  public async handleRpcRequest(reqBody: any, clientIp = '127.0.0.1'): Promise<any> {
    if (Array.isArray(reqBody)) {
      const results = await Promise.all(reqBody.map((item) => this.handleSingleRpcRequest(item, clientIp)));
      return results.filter((result) => result !== null);
    }
    return this.handleSingleRpcRequest(reqBody, clientIp);
  }

  private negotiateVersion(requested: unknown): string {
    if (typeof requested === 'string' && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
      return requested;
    }
    return LATEST_PROTOCOL_VERSION;
  }

  private async handleSingleRpcRequest(reqBody: any, clientIp = '127.0.0.1'): Promise<any> {
    const startedAt = Date.now();
    const id = reqBody?.id ?? null;
    const method = reqBody?.method;
    const params = reqBody?.params || {};
    const isNotification = reqBody?.id === undefined;

    this.addLog({ type: 'request', method: method || 'unknown', payload: reqBody, clientIp });

    const response: any = { jsonrpc: '2.0', id };

    try {
      switch (method) {
        case 'initialize': {
          const protocolVersion = this.negotiateVersion(params?.protocolVersion);
          response.result = {
            protocolVersion,
            capabilities: {
              tools: { listChanged: true },
              resources: { subscribe: false, listChanged: true },
              prompts: { listChanged: true },
              logging: {},
              completions: {},
            },
            serverInfo: SERVER_INFO,
            instructions: INSTRUCTIONS,
          };
          break;
        }

        case 'server/discover':
        case 'mcp/discover':
        case 'discover': {
          response.result = {
            resultType: 'complete',
            supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
            capabilities: {
              tools: { listChanged: true },
              resources: { listChanged: true },
              prompts: { listChanged: true },
              logging: {},
              completions: {},
            },
            serverInfo: SERVER_INFO,
            totalSkills: skillsRegistry.getSkills().length,
            activeMode: this.activeMode,
            _meta: {
              progressiveTools: 3,
              totalAvailableSkills: skillsRegistry.getSkills().length,
            },
          };
          break;
        }

        case 'notifications/initialized':
        case 'notifications/cancelled':
        case 'notifications/roots/list_changed':
          return null;

        case 'ping':
          response.result = {};
          break;

        case 'logging/setLevel': {
          const levels = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'];
          if (!levels.includes(params?.level)) {
            throw jsonRpcError(-32602, `Invalid log level: ${String(params?.level)}`);
          }
          response.result = {};
          break;
        }

        case 'tools/list': {
          const tools = skillsRegistry.getMCPToolDefinitions('progressive');
          const page = paginate(tools, params, 50);
          response.result = {
            tools: page.items,
            ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
            _meta: {
              mode: 'skill-md-loader',
              totalSkills: skillsRegistry.getSkills().length,
              hint: 'Search with search_agent_skills, then load SKILL.md via get_skill_manual or resources/read. Follow the instructions yourself.',
            },
          };
          break;
        }

        case 'tools/call': {
          const toolName = params?.name;
          const toolArgs = params?.arguments ?? params?.args ?? {};
          if (typeof toolName !== 'string' || !toolName) {
            throw jsonRpcError(-32602, 'Missing "name" parameter in tools/call request.');
          }

          const known = new Set(this.getTools().map((tool: MCPToolDefinition) => tool.name));
          if (!known.has(toolName)) {
            throw jsonRpcError(-32602, `Unknown tool: ${toolName}`);
          }
          if (toolArgs === null || typeof toolArgs !== 'object' || Array.isArray(toolArgs)) {
            throw jsonRpcError(-32602, 'Tool arguments must be a JSON object.');
          }

          const execution = await skillsRegistry.executeTool(toolName, toolArgs);
          const structured =
            execution.success && execution.result && typeof execution.result === 'object' && !Array.isArray(execution.result)
              ? execution.result
              : undefined;
          response.result = {
            content: [
              {
                type: 'text',
                text:
                  typeof execution.result === 'string'
                    ? execution.result
                    : JSON.stringify(execution.result ?? null, null, 2),
              },
            ],
            ...(structured ? { structuredContent: structured } : {}),
            isError: !execution.success,
            _meta: {
              skillName: execution.skillName,
              executionMs: Date.now() - startedAt,
            },
          };
          break;
        }

        case 'resources/list': {
          const skills = skillsRegistry.getSkills().filter((skill) => Boolean(skill.readmeContent));
          const page = paginate(skills, params);
          response.result = {
            resources: page.items.map((skill) => ({
              uri: `skill://${skill.repoId}/${skill.id}`,
              name: skill.name,
              title: skill.name,
              mimeType: 'text/markdown',
              description: skill.description,
            })),
            ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
          };
          break;
        }

        case 'resources/templates/list': {
          response.result = {
            resourceTemplates: [
              {
                uriTemplate: 'skill://{repoId}/{skillId}',
                name: 'SKILL.md',
                title: 'Agent skill manual',
                description: 'Full markdown instructions for one catalog skill.',
                mimeType: 'text/markdown',
              },
            ],
          };
          break;
        }

        case 'resources/read': {
          const uri = params?.uri;
          if (typeof uri !== 'string' || !uri) {
            throw jsonRpcError(-32602, 'Missing "uri" parameter.');
          }
          const parsed = parseSkillUri(uri);
          if (!parsed) throw jsonRpcError(-32602, `Unsupported resource URI: ${uri}`);

          const skill = skillsRegistry.getSkillById(parsed.skillId);
          if (!skill || (parsed.repoId && skill.repoId !== parsed.repoId)) {
            throw jsonRpcError(-32002, `Resource not found: ${uri}`);
          }
          response.result = {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: skill.readmeContent,
                _meta: {
                  id: skill.id,
                  repo: skill.repoName,
                  category: skill.category,
                  pathInRepo: skill.pathInRepo,
                  qualityScore: skill.qualityScore ?? null,
                },
              },
            ],
          };
          break;
        }

        case 'prompts/list': {
          const prompts = [
            {
              name: 'orchestrate_agent_skill',
              title: 'Orchestrate an agent skill',
              description: 'Guide an agent to discover, load and follow a GitHub SKILL.md.',
              arguments: [
                {
                  name: 'taskDescription',
                  description: 'Goal or task to accomplish using GitHub skills',
                  required: true,
                },
              ],
            },
          ];
          const page = paginate(prompts, params, 50);
          response.result = {
            prompts: page.items,
            ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
          };
          break;
        }

        case 'prompts/get': {
          const promptName = params?.name;
          if (promptName !== 'orchestrate_agent_skill') {
            throw jsonRpcError(-32602, `Unknown prompt: ${String(promptName)}`);
          }
          const task = params?.arguments?.taskDescription || 'General coding or workflow task';
          response.result = {
            description: 'Guide prompt for skill orchestration',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text:
                    `You have access to ${skillsRegistry.getSkills().length} specialised GitHub agent skills via SkillsWebMCP.\n\n` +
                    `Task: "${task}"\n\n` +
                    '1. Call search_agent_skills with a short topic query.\n' +
                    '2. Pick the 1-2 best matches.\n' +
                    '3. Call get_skill_manual (or resources/read) for only those.\n' +
                    '4. Follow the SKILL.md instructions yourself. Do not load the whole catalog.',
                },
              },
            ],
          };
          break;
        }

        case 'completion/complete': {
          const argument = params?.argument || {};
          const value = String(argument.value || '');
          const refType = params?.ref?.type;
          let values: string[] = [];
          if (refType === 'ref/prompt' || argument.name === 'category') {
            const categories = Array.from(new Set(skillsRegistry.getSkills().map((skill) => skill.category)));
            values = categories
              .filter((category) => category.toLowerCase().includes(value.toLowerCase()))
              .sort()
              .slice(0, 20);
          }
          response.result = {
            completion: { values, total: values.length, hasMore: false },
          };
          break;
        }

        default: {
          if (typeof method === 'string' && method.startsWith('notifications/')) return null;
          throw jsonRpcError(-32601, `Method not found: ${String(method)}`);
        }
      }

      this.addLog({
        type: 'response',
        method: method || 'response',
        payload: response,
        durationMs: Date.now() - startedAt,
      });
      return isNotification ? null : response;
    } catch (error: any) {
      const errorResponse = {
        jsonrpc: '2.0',
        id,
        error: {
          code: typeof error?.code === 'number' ? error.code : -32603,
          message: error?.message || 'Internal error',
          ...(error?.data === undefined ? {} : { data: error.data }),
        },
      };
      this.addLog({
        type: 'error',
        method: method || 'error',
        payload: errorResponse,
        durationMs: Date.now() - startedAt,
      });
      return isNotification ? null : errorResponse;
    }
  }
}

export const mcpServerEngine = new MCPServerEngine();
