export interface SkillParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  description: string;
  required?: boolean;
  default?: any;
  enum?: string[];
}

export interface SkillTool {
  name: string;
  description: string;
  parameters: Record<string, any>; // JSON schema
  handlerSnippet?: string;
  sourceFile?: string;
}

export interface AgentSkill {
  id: string;
  name: string;
  repoId: string;
  repoName: string;
  category: string;
  description: string;
  version?: string;
  author?: string;
  tags: string[];
  readmeContent: string;
  frontmatter: Record<string, any>;
  tools: SkillTool[];
  isPinnedDirectTool: boolean;
  compatibility: ('claude' | 'gemini' | 'ollama' | 'lm-studio' | 'openai')[];
  pathInRepo: string;
  lastUpdated?: string;
}

/** Metadata needed to render a catalog card, never the manual or its schemas. */
export type SkillCard = Pick<AgentSkill, 'id' | 'name' | 'repoId' | 'repoName' | 'category' |
  'description' | 'tags' | 'pathInRepo' | 'isPinnedDirectTool'> & { toolNames: string[] };

export interface SkillRepository {
  id: string;
  name: string;
  owner: string;
  repo: string;
  branch: string;
  description: string;
  url: string;
  stars?: number;
  skillCount: number;
  isOfficial?: boolean;
  status: 'synced' | 'syncing' | 'error';
  lastSyncedAt?: string;
  customRepo?: boolean;
  license?: string;
  isEligibleOpenSource?: boolean;
  auditNotes?: string;
}

export interface SyncEngineStatus {
  isRunning: boolean;
  lastRunAt: string | null;
  nextScheduledRunAt: string | null;
  intervalHours: number;
  totalSkillsAudited: number;
  openSourceLicensesVerified: number;
  flaggedOrRemovedCount: number;
  recentAuditLogs: Array<{
    timestamp: string;
    repo: string;
    status: 'verified' | 'updated' | 'skipped' | 'licensed_ok';
    details: string;
  }>;
}

export interface WebMCPTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
  targetSelector?: string;
  actionType: 'form_submit' | 'dom_query' | 'api_fetch' | 'data_extract';
  status: 'active' | 'incubating';
}

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
  };
}

export interface MCPLogEntry {
  id: string;
  timestamp: string;
  type: 'request' | 'response' | 'notification' | 'error';
  method: string;
  payload: any;
  durationMs?: number;
  clientIp?: string;
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface LLMProviderConfig {
  provider: 'ollama' | 'lmstudio' | 'gemini' | 'custom';
  baseUrl: string;
  model: string;
  temperature: number;
  stream: boolean;
  mode: 'progressive' | 'direct'; // progressive disclosure vs all active tools
}

export interface ToolExecutionTrace {
  id: string;
  toolName: string;
  input: Record<string, any>;
  output: any;
  status: 'success' | 'error';
  executionTimeMs: number;
  skillSource?: string;
}

export interface OrchestrationStep {
  stepNumber: number;
  thought?: string;
  toolCalls?: ToolExecutionTrace[];
  modelResponse?: string;
}
