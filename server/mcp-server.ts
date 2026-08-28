import { skillsRegistry } from './skills-registry.js';
import { MCPLogEntry } from '../src/types.js';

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
      ...entry
    };
    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(0, this.maxLogs);
    }
  }

  // Handle incoming JSON-RPC 2.0 Request (single or batch)
  public async handleRpcRequest(reqBody: any, clientIp = '127.0.0.1'): Promise<any> {
    if (Array.isArray(reqBody)) {
      const results = await Promise.all(reqBody.map(item => this.handleSingleRpcRequest(item, clientIp)));
      return results.filter(r => r !== null);
    }
    return this.handleSingleRpcRequest(reqBody, clientIp);
  }

  private async handleSingleRpcRequest(reqBody: any, clientIp = '127.0.0.1'): Promise<any> {
    const startTime = Date.now();
    const id = reqBody?.id ?? null;
    const method = reqBody?.method;
    const params = reqBody?.params || {};

    this.addLog({
      type: 'request',
      method: method || 'unknown',
      payload: reqBody,
      clientIp
    });

    let response: any = {
      jsonrpc: '2.0',
      id
    };

    try {
      switch (method) {
        case 'initialize': {
          response.result = {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: { listChanged: true },
              resources: { subscribe: false, listChanged: true },
              prompts: { listChanged: true },
              logging: {}
            },
            serverInfo: {
              name: 'skills-webmcp',
              version: '1.0.0',
              description: 'Production MCP & WebMCP server bridging 4,900+ GitHub agent skills for LLMs and AI coding assistants.'
            }
          };
          break;
        }

        case 'server/discover':
        case 'mcp/discover':
        case 'discover': {
          response.result = {
            resultType: 'complete',
            supportedVersions: ['2024-11-05', '2024-10-07'],
            capabilities: {
              tools: { listChanged: true },
              resources: { listChanged: true },
              prompts: { listChanged: true }
            },
            serverInfo: {
              name: 'skills-webmcp',
              version: '1.0.0',
              description: 'Production MCP bridge server with 4,900+ agent skills.',
              totalSkills: skillsRegistry.getSkills().length,
              activeMode: this.activeMode
            },
            _meta: {
              progressiveTools: 4,
              totalAvailableSkills: skillsRegistry.getSkills().length
            }
          };
          break;
        }

        case 'notifications/initialized': {
          // Client confirms initialization
          return null; // Notifications don't return response
        }

        case 'ping': {
          response.result = {};
          break;
        }

        case 'tools/list': {
          // SKILL.md loader model: only 3 meta tools (search, get_manual, list_active). No direct tool exposure.
          const tools = skillsRegistry.getMCPToolDefinitions('progressive');
          response.result = {
            tools,
            _meta: {
              mode: 'skill-md-loader',
              totalSkills: skillsRegistry.getSkills().length,
              hint: 'Search with search_agent_skills, then load SKILL.md via get_skill_manual or resources/read. Follow the SKILL.md instructions yourself.'
            }
          };
          break;
        }

        case 'tools/call': {
          const toolName = params.name;
          const toolArgs = params.arguments || params.args || {};

          if (!toolName) {
            throw { code: -32602, message: 'Missing "name" parameter in tools/call request.' };
          }

          const execution = await skillsRegistry.executeTool(toolName, toolArgs);

          response.result = {
            content: [
              {
                type: 'text',
                text: typeof execution.result === 'string' ? execution.result : JSON.stringify(execution.result, null, 2)
              }
            ],
            isError: !execution.success,
            _meta: {
              skillName: execution.skillName,
              executionMs: Date.now() - startTime
            }
          };
          break;
        }

        case 'resources/list': {
          const skills = skillsRegistry.getSkills();
          response.result = {
            resources: skills.slice(0, 100).map(s => ({
              uri: `skill://${s.repoId}/${s.id}`,
              name: `${s.name} (Documentation & Triggers)`,
              mimeType: 'text/markdown',
              description: s.description
            }))
          };
          break;
        }

        case 'resources/read': {
          const uri = params.uri || '';
          const skillId = uri.split('/').pop();
          const skill = skillsRegistry.getSkillById(skillId);

          if (!skill) {
            throw { code: -32002, message: `Resource not found: ${uri}` };
          }

          response.result = {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: skill.readmeContent
              }
            ]
          };
          break;
        }

        case 'prompts/list': {
          response.result = {
            prompts: [
              {
                name: 'orchestrate_agent_skill',
                description: 'Initial prompt guiding an LLM to discover and utilize GitHub agent skills on demand.',
                arguments: [
                  {
                    name: 'taskDescription',
                    description: 'Goal or task to accomplish using GitHub skills',
                    required: true
                  }
                ]
              }
            ]
          };
          break;
        }

        case 'prompts/get': {
          const promptName = params.name;
          if (promptName === 'orchestrate_agent_skill') {
            const task = params.arguments?.taskDescription || 'General coding or workflow task';
            response.result = {
              description: 'Guide prompt for skill orchestration',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `You have access to 4,900+ specialized GitHub Agent Skills via the Agent Skills MCP server.\n\nTo accomplish the following task: "${task}"\n\nFirst call 'search_agent_skills' or 'list_active_skills' to find suitable tools, then inspect parameters with 'get_skill_manual', and run the chosen tool via 'execute_skill_action'.`
                  }
                }
              ]
            };
          } else {
            throw { code: -32601, message: `Unknown prompt: ${promptName}` };
          }
          break;
        }

        default: {
          throw { code: -32601, message: `Method not found: ${method}` };
        }
      }

      this.addLog({
        type: 'response',
        method: method || 'response',
        payload: response,
        durationMs: Date.now() - startTime
      });

      return response;
    } catch (err: any) {
      const errorObj = {
        jsonrpc: '2.0',
        id,
        error: {
          code: err.code || -32603,
          message: err.message || 'Internal error',
          data: err.data
        }
      };

      this.addLog({
        type: 'error',
        method: method || 'error',
        payload: errorObj,
        durationMs: Date.now() - startTime
      });

      return errorObj;
    }
  }
}

export const mcpServerEngine = new MCPServerEngine();

