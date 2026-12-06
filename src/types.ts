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

export interface SkillAuditSummary {
  flagged: boolean;
  severity: 'none' | 'low' | 'medium' | 'high' | 'critical';
  score: number;
  hits: Array<{ category: string; count: number; sample: string }>;
  auditedAt?: string;
}

export interface AgentSkill {
  id: string;
  slug?: string;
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
  /** SHA-256 of readmeContent, used for dedupe and ETags. */
  contentHash?: string;
  wordCount?: number;
  qualityScore?: number;
  qualitySignals?: Record<string, number>;
  license?: string | null;
  quarantined?: boolean;
  quarantineReasons?: string[];
  audit?: SkillAuditSummary;
}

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
  licenseSpdx?: string | null;
  licenseVerifiedAt?: string;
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

export interface ToolAnnotations {
  title?: string;
  // MCP 2025-11-25 hints
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  // WebMCP draft hints (not 1:1 with MCP)
  untrustedContentHint?: boolean;
  consequentialHint?: boolean;
  debugging?: boolean;
}

export interface WebMCPTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
    [key: string]: any;
  };
  outputSchema?: Record<string, any>;
  annotations?: ToolAnnotations;
  targetSelector?: string;
  actionType: 'form_submit' | 'dom_query' | 'api_fetch' | 'data_extract';
  status: 'active' | 'incubating';
}

export interface MCPToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, any>;
    required?: string[];
    [key: string]: any;
  };
  outputSchema?: Record<string, any>;
  annotations?: ToolAnnotations;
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
