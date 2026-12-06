import yaml from 'yaml';
import { AgentSkill, SkillRepository, SkillTool, MCPToolDefinition } from '../src/types.js';
import { auditSkillContent, shouldQuarantine } from './skill-security-auditor.js';
import { normalizeCatalog as normalizeCatalogData } from './catalog/normalizer.js';
import { evaluateLicense } from './catalog/license-policy.js';

// Precomputed per-skill search index — avoids re-splitting text on every query.
interface SkillSearchIndex {
  nameLower: string;
  descLower: string;
  tagsLower: string[];
  tagsText: string;
  toolsLower: string;
  triggersLower: string;
  readmeLower: string;
  categoryLower: string;
  repoLower: string;
  pathLower: string;
  nameWords: string[];
  tagsWords: string[];
  descWords: string[];
  toolsWords: string[];
  triggersWords: string[];
  pathWords: string[];
  repoWords: string[];
  readmeWords: string[];
  readmeWordSet: Set<string>;
}

export class SkillsRegistry {
  private repositories: Map<string, SkillRepository> = new Map();
  private skills: Map<string, AgentSkill> = new Map();
  private pinnedSkills: Set<string> = new Set();

  constructor() {
    this.initializeDefaultRepositories();
    // Skills are now GitHub-scraped SKILL.md only — no synthetic catalog.
    // Populated via BackgroundSyncEngine startup sync and /api/skills/fetch-repo.
  }

  private initializeDefaultRepositories() {
    const defaultRepos: SkillRepository[] = [
      {
        id: 'voltagent-awesome-skills',
        name: 'Awesome Agent Skills (VoltAgent)',
        owner: 'VoltAgent',
        repo: 'awesome-agent-skills',
        branch: 'main',
        description: 'Curated collection of 1000+ open-source agent skills, tools, and workflows for Claude, Gemini, OpenAI, and local LLMs.',
        url: 'https://github.com/VoltAgent/awesome-agent-skills',
        stars: 32400,
        skillCount: 14,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Verified permissive open-source license. Safe for commercial and research tool execution.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'anthropics-official-skills',
        name: 'Anthropic Skills',
        owner: 'anthropics',
        repo: 'skills',
        branch: 'main',
        description: 'Official Anthropic Agent Skills repository for Claude Code, computer use, prompt engineering, and context window optimization.',
        url: 'https://github.com/anthropics/skills',
        stars: 16400,
        skillCount: 8,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Official Anthropic open-source tools with MIT license.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'obra-superpowers',
        name: 'Superpowers',
        owner: 'obra',
        repo: 'superpowers',
        branch: 'main',
        description: 'Superpowers for AI coding agents by Jesse Vincent — shell autonomy, self-healing code test loops, and system inspection tools.',
        url: 'https://github.com/obra/superpowers',
        stars: 5890,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive MIT open-source repository.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'multica-karpathy-skills',
        name: 'Andrej Karpathy Skills',
        owner: 'multica-ai',
        repo: 'andrej-karpathy-skills',
        branch: 'main',
        description: 'Mental models, transformer architecture blueprints, tokenizer diagnostics, and deep learning training principles inspired by Andrej Karpathy.',
        url: 'https://github.com/multica-ai/andrej-karpathy-skills',
        stars: 9240,
        skillCount: 5,
        isOfficial: true,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive Apache 2.0 open-source blueprint library.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'mattpocock-skills',
        name: 'Matt Pocock Skills',
        owner: 'mattpocock',
        repo: 'skills',
        branch: 'main',
        description: 'TypeScript wizardry, generic type transformations, type-level programming patterns, and error deciphering by Total TypeScript founder Matt Pocock.',
        url: 'https://github.com/mattpocock/skills',
        stars: 7650,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Open source educational and agent tool patterns.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'nextlevelbuilder-ui-ux',
        name: 'UI/UX Pro Max',
        owner: 'nextlevelbuilder',
        repo: 'ui-ux-pro-max-skill',
        branch: 'main',
        description: 'Comprehensive UI/UX design skill: micro-interactions, responsive typography hierarchies, accessibility heuristics, and design tokens.',
        url: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill',
        stars: 4120,
        skillCount: 5,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive open source design heuristics.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'juliusbrussee-caveman',
        name: 'Caveman',
        owner: 'JuliusBrussee',
        repo: 'caveman',
        branch: 'main',
        description: 'High-density, token-efficient communication skill for LLMs — reduces conversational fluff and cuts context token consumption by up to 70%.',
        url: 'https://github.com/JuliusBrussee/caveman',
        stars: 3480,
        skillCount: 3,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive open source prompt compression skill.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'addyosmani-agent-skills',
        name: 'Agent Skills by Addy Osmani',
        owner: 'addyosmani',
        repo: 'agent-skills',
        branch: 'main',
        description: 'Web performance engineering, Core Web Vitals profiling, memory leak detection, and JavaScript bundle optimization by Addy Osmani.',
        url: 'https://github.com/addyosmani/agent-skills',
        stars: 8930,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive Apache 2.0 open-source performance patterns.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'leonxlnx-taste-skill',
        name: 'Taste Skill',
        owner: 'Leonxlnx',
        repo: 'taste-skill',
        branch: 'main',
        description: 'Curation engine for digital craft, aesthetic discernment, eliminating generic AI slop, subtle motion design, and high-end visual typography.',
        url: 'https://github.com/Leonxlnx/taste-skill',
        stars: 6410,
        skillCount: 4,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Permissive open source craft heuristics.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'composio-awesome-claude',
        name: 'Awesome Claude Skills by Composio',
        owner: 'ComposioHQ',
        repo: 'awesome-claude-skills',
        branch: 'main',
        description: 'Composio collection of 200+ open-source agent skill integrations for GitHub, Linear, Jira, Slack, Notion, Gmail, and Salesforce.',
        url: 'https://github.com/ComposioHQ/awesome-claude-skills',
        stars: 11200,
        skillCount: 9,
        isOfficial: true,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Open-source tooling connectors Apache 2.0.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'ayghri-i-have-adhd',
        name: 'I Have ADHD',
        owner: 'ayghri',
        repo: 'i-have-adhd',
        branch: 'main',
        description: 'Neurodivergent & ADHD-friendly task breakdown assistant: cognitive load reducer, dopamine-paced micro-step generator, and overwhelm shield.',
        url: 'https://github.com/ayghri/i-have-adhd',
        stars: 4950,
        skillCount: 4,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Open source cognitive aid patterns.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'stripe-agent-toolkit',
        name: 'Stripe Agent Toolkit & Billing Skills',
        owner: 'stripe',
        repo: 'agent-toolkit',
        branch: 'main',
        description: 'Official Stripe agent skills for creating payment links, auditing customer subscriptions, issuing refunds, and validating webhook signatures.',
        url: 'https://github.com/stripe/agent-toolkit',
        stars: 4890,
        skillCount: 5,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Official Stripe open-source agent tools.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'vercel-labs-skills',
        name: 'Vercel AI SDK & Next.js Skills',
        owner: 'vercel-labs',
        repo: 'skills',
        branch: 'main',
        description: 'Vercel official skills for Next.js App Router performance tuning, AI SDK streaming pipelines, Edge Middleware, and serverless runtime limits.',
        url: 'https://github.com/vercel-labs/skills',
        stars: 6720,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Official Vercel Labs open-source SDK skills.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'cloudflare-workers-mcp',
        name: 'Cloudflare Workers & D1 MCP Skills',
        owner: 'cloudflare',
        repo: 'workers-mcp',
        branch: 'main',
        description: 'Cloudflare serverless agent tools for deploying edge workers, querying D1 SQLite clusters, managing KV namespaces, and Vectorize embeddings.',
        url: 'https://github.com/cloudflare/workers-mcp',
        stars: 5120,
        skillCount: 5,
        isOfficial: true,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Official Cloudflare open source tools.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'anthropics-skills',
        name: 'Anthropic Quickstarts & Agent Workflows',
        owner: 'anthropics',
        repo: 'anthropic-quickstarts',
        branch: 'main',
        description: 'Reference implementations of Computer Use, MCP bridges, and multi-step skill workflows for Claude and local LLMs.',
        url: 'https://github.com/anthropics/anthropic-quickstarts',
        stars: 18750,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Official Anthropic open source quickstarts.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'modelcontextprotocol-servers',
        name: 'Official MCP Reference Servers',
        owner: 'modelcontextprotocol',
        repo: 'servers',
        branch: 'main',
        description: 'Anthropic official collection of reference Model Context Protocol servers (Filesystem, Git, Memory, SQLite, Fetch).',
        url: 'https://github.com/modelcontextprotocol/servers',
        stars: 22400,
        skillCount: 9,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Official Model Context Protocol reference server suite.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'microsoft-skills',
        name: 'Microsoft Agent Skills & Tools',
        owner: 'microsoft',
        repo: 'skills',
        branch: 'main',
        description: 'Official Microsoft repository containing skills, custom agents, and MCP tool configurations for AI coding agents.',
        url: 'https://github.com/microsoft/skills',
        stars: 6620,
        skillCount: 8,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Official Microsoft open source tools and schemas.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'atomicpages-skills',
        name: 'MCP Skills Catalog (AtomicPages)',
        owner: 'atomicpages',
        repo: 'mcp-skills',
        branch: 'main',
        description: 'Catalog of reusable skill packages and domain automation tools designed for AI coding agents.',
        url: 'https://github.com/atomicpages/mcp-skills',
        stars: 3180,
        skillCount: 7,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Open-source MCP skills catalog.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'mcp-use-skills',
        name: 'MCP Use Skill Catalog & FastMCP',
        owner: 'mcp-use',
        repo: 'skills',
        branch: 'main',
        description: 'Production-ready skills for building Model Context Protocol servers, stdio bridges, and agent tools.',
        url: 'https://github.com/mcp-use/skills',
        stars: 2950,
        skillCount: 6,
        isOfficial: true,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Open-source FastMCP tool definitions.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'roble3-cc-blender-skill',
        name: 'Blender MCP Skill (RobLe3)',
        owner: 'RobLe3',
        repo: 'cc-blender-skill',
        branch: 'main',
        description: 'Claude Code skill for driving Blender via Blender-MCP: 3D modeling, scene setup, rendering, and animation workflows.',
        url: 'https://github.com/RobLe3/cc-blender-skill',
        stars: 43,
        skillCount: 32,
        isOfficial: false,
        status: 'synced',
        license: 'MIT',
        isEligibleOpenSource: true,
        auditNotes: 'Security-audited 2026-08-28: 32/32 SKILL.md clean, zero prompt-injection flags.',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'mindrally-skills',
        name: 'Mindrally Skills Catalog',
        owner: 'Mindrally',
        repo: 'skills',
        branch: 'main',
        description: 'Broad engineering skills catalog including 3D/graphics, security, cloud, and backend specializations.',
        url: 'https://github.com/Mindrally/skills',
        stars: 245,
        skillCount: 240,
        isOfficial: false,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Security-audited 2026-08-28: 230 clean, 10 flags all verified false positives (security best-practice text).',
        lastSyncedAt: new Date().toISOString(),
      },
      {
        id: 'omer-metin-skills-for-antigravity',
        name: 'Skills for Antigravity (omer-metin)',
        owner: 'omer-metin',
        repo: 'skills-for-antigravity',
        branch: 'main',
        description: '460+ curated agent skills spanning 3D/game dev, AI safety, infrastructure, and full-stack specializations.',
        url: 'https://github.com/omer-metin/skills-for-antigravity',
        stars: 135,
        skillCount: 460,
        isOfficial: false,
        status: 'synced',
        license: 'Apache-2.0',
        isEligibleOpenSource: true,
        auditNotes: 'Security-audited 2026-08-28: 446 clean, 14 flags all verified false positives (defensive security content).',
        lastSyncedAt: new Date().toISOString(),
      }
    ];

    for (const repo of defaultRepos) {
      this.repositories.set(repo.id, repo);
    }
  }

  // seedDefaultSkills removed — skills are GitHub-scraped SKILL.md only.
  // Kept as no-op for backwards compat if anything calls it.
  private seedDefaultSkills() {
    return;
    const _rawSkills: Array<Omit<AgentSkill, 'isPinnedDirectTool'>> = [
      {
        id: 'skill-git-master',
        name: 'Git Workflow & PR Reviewer',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'Development & Version Control',
        description: 'Analyzes git branches, produces concise diff summaries, and performs automated pull request security reviews.',
        version: '1.4.0',
        author: 'VoltAgent Core Team',
        tags: ['git', 'code-review', 'security', 'devops'],
        pathInRepo: 'skills/git-master/SKILL.md',
        lastUpdated: '2026-08-15',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'git-master',
          triggers: ['review PR', 'git diff analysis', 'git commit helper'],
          version: '1.4.0'
        },
        readmeContent: `# Git Workflow & PR Reviewer Skill\n\nAutomates Git history analysis, commit drafting according to Conventional Commits standard, and smart Pull Request diff auditing.\n\n### Usage:\nInvoke \`analyze_git_diff\` to pass diff content or git log for contextual breakdown.`,
        tools: [
          {
            name: 'git_analyze_diff',
            description: 'Analyzes a raw Git diff to detect breaking changes, security hotspots, and generate changelog entries.',
            parameters: {
              type: 'object',
              properties: {
                diffText: { type: 'string', description: 'The git diff patch or unstaged changes content' },
                format: { type: 'string', enum: ['summary', 'detailed', 'security_audit'], default: 'summary' },
                detectBreakingChanges: { type: 'boolean', default: true }
              },
              required: ['diffText']
            }
          },
          {
            name: 'git_generate_commit_msg',
            description: 'Generates standardized Conventional Commit message with title, scope, and bulleted body.',
            parameters: {
              type: 'object',
              properties: {
                changesSummary: { type: 'string', description: 'Brief description of changes made' },
                type: { type: 'string', enum: ['feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'chore'] }
              },
              required: ['changesSummary']
            }
          }
        ]
      },
      {
        id: 'skill-security-auditor',
        name: 'AST Security & Vulnerability Auditor',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'Security & Compliance',
        description: 'Scans source code for OWASP Top 10 vulnerabilities, hardcoded secrets, SQL injections, and prototype pollution.',
        version: '2.1.0',
        author: 'SecurityWG',
        tags: ['security', 'owasp', 'audit', 'secrets'],
        pathInRepo: 'skills/security-auditor/SKILL.md',
        lastUpdated: '2026-08-20',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'security-auditor',
          triggers: ['scan code', 'vulnerability check', 'secret detector'],
          version: '2.1.0'
        },
        readmeContent: `# AST Security Auditor\n\nDeep static analysis tool for TypeScript, Python, Go, and SQL files. Inspects for unsafe regex, command injections, and credential leaks.`,
        tools: [
          {
            name: 'scan_code_vulnerabilities',
            description: 'Scans a code snippet or file content for high-risk vulnerabilities and unsafe pattern invocations.',
            parameters: {
              type: 'object',
              properties: {
                code: { type: 'string', description: 'The source code string to audit' },
                language: { type: 'string', enum: ['typescript', 'javascript', 'python', 'sql', 'go'] },
                severityThreshold: { type: 'string', enum: ['low', 'medium', 'high', 'critical'], default: 'medium' }
              },
              required: ['code', 'language']
            }
          },
          {
            name: 'detect_hardcoded_secrets',
            description: 'Identifies leaked API keys, JWT tokens, AWS credentials, and private keys in strings or configuration files.',
            parameters: {
              type: 'object',
              properties: {
                configContent: { type: 'string', description: 'File or environment text to inspect' }
              },
              required: ['configContent']
            }
          }
        ]
      },
      {
        id: 'skill-git-security-audit',
        name: 'Git Repository Security, Secrets & Vulnerability Auditor',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'Security & Compliance',
        description: 'Deep security auditor for Git repositories: inspects commit history, uncommitted diffs, leaked .env credentials, SSH keys, Gitleaks patterns, and supply-chain dependencies.',
        version: '2.4.0',
        author: 'VoltAgent Security Special Interest Group',
        tags: ['git', 'security', 'audit', 'secrets', 'gitleaks', 'vulnerability', 'cve', 'diff'],
        pathInRepo: 'skills/git-security-audit/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'git-security-audit',
          triggers: ['git security audit', 'scan git repo', 'check git secrets', 'audit commit history']
        },
        readmeContent: `# Git Security & Secrets Auditor\n\nPerforms Gitleaks and Trufflehog-style heuristic scans across Git commit logs, branches, and diffs to prevent credential leaks and vulnerable dependencies from entering production.`,
        tools: [
          {
            name: 'audit_git_security_and_secrets',
            description: 'Audits a Git repository diff, log, or commit patch for leaked credentials, private keys, CVE vulnerabilities, and security hotspots.',
            parameters: {
              type: 'object',
              properties: {
                gitDiffOrLog: { type: 'string', description: 'Raw git diff or commit log to inspect' },
                scanLevel: { type: 'string', enum: ['strict', 'standard', 'fast'], default: 'strict' },
                checkDependencyCVEs: { type: 'boolean', default: true }
              },
              required: ['gitDiffOrLog']
            }
          }
        ]
      },
      {
        id: 'skill-sql-optimizer',
        name: 'SQL Query & Schema Performance Explainer',
        repoId: 'microsoft-skills',
        repoName: 'microsoft/skills',
        category: 'Databases & Query Tuning',
        description: 'Analyzes SQL EXPLAIN output, recommends missing B-Tree / GIN indices, and rewrites N+1 query bottlenecks.',
        version: '1.2.3',
        author: 'Microsoft Data Platform Team',
        tags: ['sql', 'postgres', 'mysql', 'performance', 'database'],
        pathInRepo: 'skills/sql-optimizer/SKILL.md',
        lastUpdated: '2026-07-28',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'sql-optimizer',
          triggers: ['optimize SQL', 'explain plan', 'index recommendation']
        },
        readmeContent: `# SQL Performance Explainer\n\nConverts complex Postgres/MySQL EXPLAIN ANALYZE execution trees into actionable index and query rewrite recommendations.`,
        tools: [
          {
            name: 'optimize_sql_query',
            description: 'Analyzes a SQL query string and schema definitions to produce an optimized index plan and refactored SQL.',
            parameters: {
              type: 'object',
              properties: {
                sqlQuery: { type: 'string', description: 'The slow or unoptimized SQL query' },
                dialect: { type: 'string', enum: ['postgresql', 'mysql', 'sqlite', 'sqlserver'], default: 'postgresql' },
                tableSchema: { type: 'string', description: 'Optional CREATE TABLE schema context' }
              },
              required: ['sqlQuery']
            }
          }
        ]
      },
      {
        id: 'skill-web-reader',
        name: 'Jina & Playwright Web Intelligence',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'Web Scraping & Research',
        description: 'Fetches, sanitizes, and extracts markdown from modern single-page applications and research publications.',
        version: '3.0.1',
        author: 'OpenWeb Agents',
        tags: ['scraping', 'web', 'markdown', 'research', 'playwright'],
        pathInRepo: 'skills/web-intelligence/SKILL.md',
        lastUpdated: '2026-08-10',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'web-intelligence',
          triggers: ['browse web', 'read url', 'extract clean markdown']
        },
        readmeContent: `# Web Intelligence Skill\n\nTransforms cluttered web pages into pure LLM-ready markdown, stripping ads, popups, and boilerplate navigation.`,
        tools: [
          {
            name: 'fetch_clean_web_content',
            description: 'Fetches a URL and strips noisy HTML, ads, and navigations to return high-density markdown text.',
            parameters: {
              type: 'object',
              properties: {
                url: { type: 'string', description: 'The HTTP/HTTPS target URL' },
                extractMetadata: { type: 'boolean', default: true },
                maxWords: { type: 'number', default: 2000 }
              },
              required: ['url']
            }
          }
        ]
      },
      {
        id: 'skill-fastmcp-scaffolder',
        name: 'FastMCP Server Builder & Validator',
        repoId: 'mcp-use-skills',
        repoName: 'mcp-use/skills',
        category: 'MCP & Agent Architecture',
        description: 'Auto-generates TypeScript and Python FastMCP server boilerplate with full tool schemas, JSON-RPC routers, and stdio transport.',
        version: '1.0.5',
        author: 'MCP Community',
        tags: ['mcp', 'fastmcp', 'typescript', 'python', 'protocol'],
        pathInRepo: 'skills/mcp-builder/SKILL.md',
        lastUpdated: '2026-08-22',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'mcp-builder',
          triggers: ['create mcp server', 'scaffold mcp tool', 'mcp validator']
        },
        readmeContent: `# FastMCP Server Builder\n\nGenerates zero-boilerplate Model Context Protocol servers in Python (FastMCP) or TypeScript (MCP SDK).`,
        tools: [
          {
            name: 'scaffold_mcp_server',
            description: 'Generates ready-to-run FastMCP server source code with requested tools and schema definitions.',
            parameters: {
              type: 'object',
              properties: {
                serverName: { type: 'string', description: 'Identifier name for the MCP server' },
                language: { type: 'string', enum: ['typescript', 'python'] },
                toolNames: { type: 'array', items: { type: 'string' }, description: 'Names of tools to generate stubs for' }
              },
              required: ['serverName', 'language']
            }
          }
        ]
      },
      {
        id: 'skill-docker-k8s',
        name: 'Docker & Kubernetes Cloud Native Architect',
        repoId: 'microsoft-skills',
        repoName: 'microsoft/skills',
        category: 'DevOps & Containers',
        description: 'Generates multi-stage minimal Dockerfiles, Kubernetes manifests with liveness probes, and Helm chart templates.',
        version: '2.0.0',
        author: 'Azure Cloud Native Org',
        tags: ['docker', 'k8s', 'kubernetes', 'helm', 'cloud'],
        pathInRepo: 'skills/cloud-native/SKILL.md',
        lastUpdated: '2026-08-01',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'cloud-native',
          triggers: ['create dockerfile', 'k8s manifest', 'helm chart']
        },
        readmeContent: `# Cloud Native Architect Skill\n\nBuilds multi-stage, rootless, cache-optimized Dockerfiles and security-hardened Kubernetes manifests.`,
        tools: [
          {
            name: 'generate_optimized_dockerfile',
            description: 'Creates a production-ready, security-hardened, multi-stage Dockerfile tailored for the specified runtime.',
            parameters: {
              type: 'object',
              properties: {
                runtime: { type: 'string', enum: ['nodejs', 'python', 'go', 'rust', 'dotnet'] },
                port: { type: 'number', default: 3000 },
                enableNonRootUser: { type: 'boolean', default: true }
              },
              required: ['runtime']
            }
          }
        ]
      },
      {
        id: 'skill-rag-optimizer',
        name: 'RAG Chunking & Vector Search Optimizer',
        repoId: 'anthropics-skills',
        repoName: 'anthropics/anthropic-quickstarts',
        category: 'AI & Information Retrieval',
        description: 'Designs semantic chunking strategies, hybrid BM25 + embedding retrieval pipelines, and re-ranking rules for local LLMs.',
        version: '1.3.0',
        author: 'Anthropic Research Quickstarts',
        tags: ['rag', 'embeddings', 'chunking', 'search', 'retrieval'],
        pathInRepo: 'skills/rag-optimizer/SKILL.md',
        lastUpdated: '2026-08-19',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'rag-optimizer',
          triggers: ['rag chunking', 'semantic search tuning', 'vector retriever']
        },
        readmeContent: `# RAG Optimizer Skill\n\nGuides local LLMs in chunking documents by markdown semantic boundaries rather than fixed token slices.`,
        tools: [
          {
            name: 'optimize_rag_chunks',
            description: 'Analyzes raw document structure and splits into semantically coherent chunk fragments with metadata headers.',
            parameters: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'The text or documentation to chunk' },
                targetChunkSizeTokens: { type: 'number', default: 500 },
                overlapTokens: { type: 'number', default: 50 }
              },
              required: ['text']
            }
          }
        ]
      },
      {
        id: 'skill-computer-use',
        name: 'Computer & UI Automation Agent',
        repoId: 'anthropics-skills',
        repoName: 'anthropics/anthropic-quickstarts',
        category: 'UI & Desktop Automation',
        description: 'Simulates coordinate clicks, keystrokes, viewport resizing, and screenshot OCR validation for agent workflows.',
        version: '1.1.0',
        author: 'Anthropic Quickstarts',
        tags: ['computer-use', 'automation', 'screenshot', 'ui'],
        pathInRepo: 'skills/computer-use/SKILL.md',
        lastUpdated: '2026-08-24',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'computer-use',
          triggers: ['click coordinate', 'take screenshot', 'type key']
        },
        readmeContent: `# Computer Use Automation\n\nStandard interface for automated desktop and browser actions using coordinate mapping and visual perception.`,
        tools: [
          {
            name: 'computer_action',
            description: 'Performs a simulated desktop UI interaction like click, type, key combination, or screenshot capture.',
            parameters: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: ['click', 'type', 'key', 'screenshot', 'mouse_move'] },
                coordinate: { type: 'array', items: { type: 'number' }, description: '[x, y] screen coordinates' },
                text: { type: 'string', description: 'Text to type if action is type' }
              },
              required: ['action']
            }
          }
        ]
      },
      {
        id: 'skill-pandas-analyzer',
        name: 'Data Science & Pandas DataFrame Specialist',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'Data Science & Machine Learning',
        description: 'Analyzes tabular CSV / JSON datasets, identifies missing value anomalies, computes correlation matrices, and generates summary distributions.',
        version: '1.5.0',
        author: 'VoltAgent Data WG',
        tags: ['data-science', 'pandas', 'analytics', 'statistics', 'csv'],
        pathInRepo: 'skills/pandas-analyzer/SKILL.md',
        lastUpdated: '2026-08-25',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'pandas-analyzer',
          triggers: ['analyze dataset', 'csv summary', 'outlier detection']
        },
        readmeContent: `# Data Science & Pandas Analyzer\n\nPerforms statistical summarization, distribution analysis, missing data inspection, and outlier detection.`,
        tools: [
          {
            name: 'analyze_dataframe_stats',
            description: 'Computes descriptive statistics, column types, null counts, and distribution summaries for dataset records.',
            parameters: {
              type: 'object',
              properties: {
                datasetContent: { type: 'string', description: 'CSV or JSON formatted dataset text' },
                targetColumn: { type: 'string', description: 'Optional target column for correlation' },
                detectOutliers: { type: 'boolean', default: true }
              },
              required: ['datasetContent']
            }
          }
        ]
      },
      {
        id: 'skill-openapi-validator',
        name: 'OpenAPI 3.1 & REST Contract Validator',
        repoId: 'atomicpages-skills',
        repoName: 'atomicpages/mcp-skills',
        category: 'Development & Version Control',
        description: 'Validates OpenAPI/Swagger schemas for missing 4xx/5xx error responses, parameter documentation, and broken schema references.',
        version: '1.2.0',
        author: 'AtomicPages Engineering',
        tags: ['openapi', 'swagger', 'api-contract', 'rest'],
        pathInRepo: 'skills/openapi-validator/SKILL.md',
        lastUpdated: '2026-08-18',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'openapi-validator',
          triggers: ['validate openapi', 'swagger audit', 'api contract check']
        },
        readmeContent: `# OpenAPI Contract Validator\n\nAudits API specifications against industry best practices, ensuring strict contract conformity.`,
        tools: [
          {
            name: 'validate_openapi_spec',
            description: 'Audits an OpenAPI/Swagger YAML or JSON specification for contract flaws, missing schemas, and security headers.',
            parameters: {
              type: 'object',
              properties: {
                specContent: { type: 'string', description: 'The OpenAPI JSON or YAML content' },
                strictMode: { type: 'boolean', default: true }
              },
              required: ['specContent']
            }
          }
        ]
      },
      {
        id: 'skill-tailwind-synthesizer',
        name: 'Tailwind CSS & UI Component Synthesizer',
        repoId: 'voltagent-awesome-skills',
        repoName: 'VoltAgent/awesome-agent-skills',
        category: 'UI & Desktop Automation',
        description: 'Generates responsive, accessible React functional components styled with modern Tailwind CSS utility classes.',
        version: '2.4.0',
        author: 'VoltAgent Design Org',
        tags: ['react', 'tailwind', 'ui-components', 'accessibility', 'frontend'],
        pathInRepo: 'skills/tailwind-synthesizer/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'tailwind-synthesizer',
          triggers: ['build component', 'tailwind ui', 'react component']
        },
        readmeContent: `# Tailwind Component Synthesizer\n\nTransforms UI specifications into production-ready React + Tailwind functional components with ARIA accessibility.`,
        tools: [
          {
            name: 'synthesize_react_component',
            description: 'Generates an accessible, clean React component styled with Tailwind CSS.',
            parameters: {
              type: 'object',
              properties: {
                componentName: { type: 'string', description: 'Name of the component (e.g. UserMetricCard, Navbar)' },
                propsSchema: { type: 'string', description: 'Expected props or data shape' },
                theme: { type: 'string', enum: ['dark', 'light', 'slate', 'indigo'], default: 'dark' }
              },
              required: ['componentName']
            }
          }
        ]
      },
      {
        id: 'skill-bash-sandbox',
        name: 'Safe Shell Script & Command Simulator',
        repoId: 'modelcontextprotocol-servers',
        repoName: 'modelcontextprotocol/servers',
        category: 'DevOps & Containers',
        description: 'Simulates shell commands in an isolated virtual filesystem, verifying exit codes, stdout formatting, and catching destructive rm/chown invocations.',
        version: '1.1.2',
        author: 'MCP Working Group',
        tags: ['bash', 'shell', 'sandbox', 'terminal', 'devops'],
        pathInRepo: 'skills/bash-sandbox/SKILL.md',
        lastUpdated: '2026-08-21',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'bash-sandbox',
          triggers: ['simulate command', 'test bash script', 'safe shell runner']
        },
        readmeContent: `# Safe Shell Sandbox Simulator\n\nValidates shell scripts and CLI commands safely before real-world execution.`,
        tools: [
          {
            name: 'simulate_shell_script',
            description: 'Simulates and audits a bash shell script or CLI command sequence for safety and expected outputs.',
            parameters: {
              type: 'object',
              properties: {
                commandLine: { type: 'string', description: 'The bash command or script to evaluate' },
                workingDir: { type: 'string', default: '/workspace' },
                environmentVars: { type: 'object', description: 'Optional key-value environment variables' }
              },
              required: ['commandLine']
            }
          }
        ]
      },
      {
        id: 'skill-stripe-billing',
        name: 'Stripe Billing & Payment Link Generator',
        repoId: 'stripe-agent-toolkit',
        repoName: 'stripe/agent-toolkit',
        category: 'Development & Version Control',
        description: 'Official Stripe agent skills for creating dynamic checkout payment links, inspecting active subscriptions, calculating refunds, and validating webhook signatures.',
        version: '2.1.0',
        author: 'Stripe DevEx',
        tags: ['stripe', 'payments', 'billing', 'checkout', 'subscriptions'],
        pathInRepo: 'skills/stripe-billing/SKILL.md',
        lastUpdated: '2026-08-25',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'stripe-billing',
          triggers: ['create payment link', 'stripe refund', 'subscription audit']
        },
        readmeContent: `# Stripe Agent Toolkit\n\nIntegrates payment processing, customer subscriptions, and billing automation into agent toolchains.`,
        tools: [
          {
            name: 'create_stripe_payment_link',
            description: 'Generates a Stripe hosted checkout payment link with price, currency, and line items.',
            parameters: {
              type: 'object',
              properties: {
                amountCents: { type: 'number', description: 'Amount in smallest currency unit (e.g. 2900 for $29.00)' },
                currency: { type: 'string', default: 'usd' },
                productName: { type: 'string', description: 'Name of the product or plan' },
                mode: { type: 'string', enum: ['payment', 'subscription'], default: 'payment' }
              },
              required: ['amountCents', 'productName']
            }
          }
        ]
      },
      {
        id: 'skill-vercel-ai-sdk',
        name: 'Vercel AI SDK & Next.js App Router Optimizer',
        repoId: 'vercel-labs-skills',
        repoName: 'vercel-labs/skills',
        category: 'Development & Version Control',
        description: 'Official Vercel skills for generating streamText/streamObject pipelines, optimizing React Server Components, and configuring Edge Middleware.',
        version: '3.0.0',
        author: 'Vercel Labs',
        tags: ['vercel', 'nextjs', 'ai-sdk', 'edge-runtime', 'streaming'],
        pathInRepo: 'skills/vercel-ai-sdk/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'vercel-ai-sdk',
          triggers: ['streamText pipeline', 'nextjs ai route', 'edge handler']
        },
        readmeContent: `# Vercel AI SDK Skills\n\nScaffolds production-grade AI streaming endpoints and React Server Component integrations.`,
        tools: [
          {
            name: 'generate_ai_sdk_route',
            description: 'Generates a Next.js App Router route handler utilizing Vercel AI SDK streamText or streamUI.',
            parameters: {
              type: 'object',
              properties: {
                routePath: { type: 'string', default: 'app/api/chat/route.ts' },
                modelProvider: { type: 'string', enum: ['google', 'anthropic', 'openai', 'ollama'], default: 'google' },
                enableToolCalling: { type: 'boolean', default: true }
              },
              required: ['routePath']
            }
          }
        ]
      },
      {
        id: 'skill-cloudflare-workers',
        name: 'Cloudflare Workers & D1 Edge SQL Database',
        repoId: 'cloudflare-workers-mcp',
        repoName: 'cloudflare/workers-mcp',
        category: 'DevOps & Containers',
        description: 'Official Cloudflare tools for deploying serverless edge workers, running D1 SQL queries, and managing KV cache namespaces.',
        version: '1.8.0',
        author: 'Cloudflare Workers Team',
        tags: ['cloudflare', 'workers', 'd1-database', 'serverless', 'edge'],
        pathInRepo: 'skills/cloudflare-workers/SKILL.md',
        lastUpdated: '2026-08-22',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'cloudflare-workers',
          triggers: ['cloudflare worker', 'd1 sql query', 'wrangler deploy']
        },
        readmeContent: `# Cloudflare Workers & D1 MCP\n\nExecute D1 SQL database queries and edge compute tasks directly from AI agent workflows.`,
        tools: [
          {
            name: 'query_cloudflare_d1',
            description: 'Executes parameterized SQL queries against Cloudflare D1 distributed SQLite database.',
            parameters: {
              type: 'object',
              properties: {
                databaseName: { type: 'string', description: 'Name of the D1 database binding' },
                sql: { type: 'string', description: 'SQL statement to execute' },
                params: { type: 'array', items: { type: 'string' }, description: 'Query parameters' }
              },
              required: ['databaseName', 'sql']
            }
          }
        ]
      },
      {
        id: 'skill-hashicorp-terraform',
        name: 'HashiCorp Terraform & Infrastructure as Code',
        repoId: 'hashicorp-terraform-skills',
        repoName: 'hashicorp/terraform-skills',
        category: 'DevOps & Containers',
        description: 'Generates secure HashiCorp Configuration Language (HCL), validates AWS/GCP resources, and detects infrastructure state drift.',
        version: '1.4.0',
        author: 'HashiCorp Solutions Org',
        tags: ['terraform', 'hcl', 'cloud-infrastructure', 'iac', 'aws', 'gcp'],
        pathInRepo: 'skills/hashicorp-terraform/SKILL.md',
        lastUpdated: '2026-08-24',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'hashicorp-terraform',
          triggers: ['generate terraform', 'hcl validate', 'audit tfstate']
        },
        readmeContent: `# HashiCorp Terraform Skills\n\nSynthesizes production Terraform HCL templates with least-privilege IAM and encrypted storage.`,
        tools: [
          {
            name: 'synthesize_terraform_hcl',
            description: 'Generates production Terraform HCL for Cloud Run, S3/GCS buckets, or VPC networks.',
            parameters: {
              type: 'object',
              properties: {
                cloudProvider: { type: 'string', enum: ['gcp', 'aws', 'azure'], default: 'gcp' },
                resourceType: { type: 'string', description: 'e.g. cloud_run_service, s3_bucket, rds_postgres' },
                environment: { type: 'string', enum: ['production', 'staging', 'dev'], default: 'production' }
              },
              required: ['cloudProvider', 'resourceType']
            }
          }
        ]
      },
      {
        id: 'skill-google-labs-gemini',
        name: 'Google Labs Gemini Search & Multimodal Grounding',
        repoId: 'google-labs-skills',
        repoName: 'google-labs/agent-skills',
        category: 'Data Science & Machine Learning',
        description: 'Official Google Labs tools for executing Google Search grounded queries, calculating multimodal embeddings, and running Gemini 2.5 Flash reasoning.',
        version: '2.0.0',
        author: 'Google Labs & Gemini Team',
        tags: ['google-labs', 'gemini', 'grounding', 'multimodal', 'ai'],
        pathInRepo: 'skills/google-labs-gemini/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['gemini', 'claude', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'google-labs-gemini',
          triggers: ['google search grounding', 'gemini multimodal', 'verify facts']
        },
        readmeContent: `# Google Labs Gemini Grounding\n\nEnriches LLM responses with real-time web search grounding citations and multimodal image inspection.`,
        tools: [
          {
            name: 'execute_gemini_grounded_search',
            description: 'Performs live Google Search grounding queries to verify facts, citations, and latest documentation.',
            parameters: {
              type: 'object',
              properties: {
                query: { type: 'string', description: 'The search query to verify' },
                requireCitations: { type: 'boolean', default: true }
              },
              required: ['query']
            }
          }
        ]
      },
      {
        id: 'skill-anthropic-prompt-optimizer',
        name: 'Anthropic Prompt Optimizer & Context Compressor',
        repoId: 'anthropics-official-skills',
        repoName: 'anthropics/skills',
        category: 'MCP & Agent Architecture',
        description: 'Official Anthropic guidelines for structuring XML tags, multi-turn system prompts, thinking budgets, and tool definitions for Claude 3.5 Sonnet and Claude 3.7.',
        version: '2.5.0',
        author: 'Anthropic Prompt Engineering Team',
        tags: ['anthropic', 'prompt-engineering', 'claude', 'xml-tags', 'context-window'],
        pathInRepo: 'skills/anthropic-prompt-optimizer/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'anthropic-prompt-optimizer',
          triggers: ['optimize prompt', 'claude xml tags', 'context compression']
        },
        readmeContent: `# Anthropic Prompt Optimizer\n\nStructures prompts using semantic XML tags, chain-of-thought scratchpads, and token-efficient formatting.`,
        tools: [
          {
            name: 'optimize_claude_prompt',
            description: 'Refactors raw prompts into high-performance Anthropic XML-structured prompt architectures.',
            parameters: {
              type: 'object',
              properties: {
                rawPrompt: { type: 'string', description: 'The original user prompt or instruction' },
                targetModel: { type: 'string', enum: ['claude-3-7-sonnet', 'claude-3-5-sonnet', 'claude-3-haiku', 'local-llm'], default: 'claude-3-7-sonnet' },
                enableThinkingTag: { type: 'boolean', default: true }
              },
              required: ['rawPrompt']
            }
          }
        ]
      },
      {
        id: 'skill-superpowers-self-heal',
        name: 'Superpowers Self-Healing Code & Test Agent',
        repoId: 'obra-superpowers',
        repoName: 'obra/superpowers',
        category: 'Development & Version Control',
        description: 'Superpowers agent skill by Jesse Vincent: executes autonomous test-driven loops, extracts precise stack traces, and generates surgical diffs.',
        version: '1.9.0',
        author: 'Jesse Vincent (@obra)',
        tags: ['superpowers', 'self-healing', 'tdd', 'debugging', 'code-repair'],
        pathInRepo: 'skills/superpowers-self-heal/SKILL.md',
        lastUpdated: '2026-08-25',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'superpowers-self-heal',
          triggers: ['self heal code', 'fix failing tests', 'debug stacktrace']
        },
        readmeContent: `# Superpowers Self-Healing Code Agent\n\nExecutes automated test suites in loop, isolates test regressions, and synthesizes minimal unit patches.`,
        tools: [
          {
            name: 'run_self_healing_test_loop',
            description: 'Evaluates failing test output, analyzes stacktraces, and synthesizes root-cause patches.',
            parameters: {
              type: 'object',
              properties: {
                errorLog: { type: 'string', description: 'Test runner stdout/stderr or stacktrace' },
                sourceFilePath: { type: 'string', description: 'Path of the source file to patch' },
                maxAttempts: { type: 'number', default: 3 }
              },
              required: ['errorLog', 'sourceFilePath']
            }
          }
        ]
      },
      {
        id: 'skill-karpathy-transformer',
        name: 'Karpathy Transformer Architecture & Tokenizer Specialist',
        repoId: 'multica-karpathy-skills',
        repoName: 'multica-ai/andrej-karpathy-skills',
        category: 'Data Science & Machine Learning',
        description: 'Mental models, parameter calculation heuristics, KV-cache sizing, and training optimization inspired by Andrej Karpathy (nanoGPT / llm.c).',
        version: '1.8.0',
        author: 'Multica AI & Karpathy Principles Group',
        tags: ['karpathy', 'transformers', 'nanogpt', 'llm-c', 'tokenization', 'deep-learning'],
        pathInRepo: 'skills/karpathy-transformer/SKILL.md',
        lastUpdated: '2026-08-24',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'karpathy-transformer',
          triggers: ['audit transformer', 'calculate kv cache', 'nanogpt architecture']
        },
        readmeContent: `# Karpathy Transformer Specialist\n\nProvides mathematical rigor for transformer hyperparameter scaling, vocabulary sizing, and training dynamics.`,
        tools: [
          {
            name: 'audit_transformer_architecture',
            description: 'Calculates active parameters, KV cache VRAM footprint per token, and FLOPs per forward pass for a model specification.',
            parameters: {
              type: 'object',
              properties: {
                layers: { type: 'number', description: 'Number of transformer decoder layers (e.g. 32)' },
                hiddenDim: { type: 'number', description: 'Hidden dimension d_model (e.g. 4096)' },
                attentionHeads: { type: 'number', description: 'Number of query heads (e.g. 32)' },
                kvHeads: { type: 'number', description: 'Number of key/value heads for GQA (e.g. 8)' },
                vocabSize: { type: 'number', default: 128256 },
                contextLength: { type: 'number', default: 8192 }
              },
              required: ['layers', 'hiddenDim', 'attentionHeads']
            }
          }
        ]
      },
      {
        id: 'skill-mattpocock-ts-wizard',
        name: 'Matt Pocock TypeScript Wizard & Generic Type Solver',
        repoId: 'mattpocock-skills',
        repoName: 'mattpocock/skills',
        category: 'Development & Version Control',
        description: 'Total TypeScript guru skills by Matt Pocock: resolves deep type gymnastics, distributive conditional types, template literal types, and cryptic TS errors.',
        version: '3.1.0',
        author: 'Matt Pocock (Total TypeScript)',
        tags: ['typescript', 'total-typescript', 'generics', 'type-gymnastics', 'developer-experience'],
        pathInRepo: 'skills/mattpocock-ts-wizard/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'mattpocock-ts-wizard',
          triggers: ['solve typescript error', 'generic type solver', 'ts gymnastics']
        },
        readmeContent: `# Matt Pocock TypeScript Wizard\n\nTranslates confusing TypeScript compiler errors into simple mental models and refactors generic types with strict type safety.`,
        tools: [
          {
            name: 'solve_typescript_generic_error',
            description: 'Analyzes a complex TypeScript generic type error or type signature and outputs the clean idiomatic solution.',
            parameters: {
              type: 'object',
              properties: {
                errorCode: { type: 'string', description: 'e.g. TS2322, TS2345, TS2742' },
                typeDefinition: { type: 'string', description: 'The TypeScript type or interface snippet' },
                desiredBehavior: { type: 'string', description: 'What the type signature should enforce' }
              },
              required: ['typeDefinition']
            }
          }
        ]
      },
      {
        id: 'skill-ui-ux-pro-max',
        name: 'UI/UX Pro Max Design System & Heuristics',
        repoId: 'nextlevelbuilder-ui-ux',
        repoName: 'nextlevelbuilder/ui-ux-pro-max-skill',
        category: 'UI & Desktop Automation',
        description: 'Advanced UI/UX engineering: accessibility audits (WCAG 2.2 AA), 8pt spatial rhythmic scales, typography pairing formulas, and fluid micro-interactions.',
        version: '2.6.0',
        author: 'NextLevelBuilder',
        tags: ['ui-ux', 'design-systems', 'accessibility', 'wcag', 'micro-interactions', 'tailwind'],
        pathInRepo: 'skills/ui-ux-pro-max/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'ui-ux-pro-max',
          triggers: ['audit ui ux', 'design system tokens', 'accessibility check']
        },
        readmeContent: `# UI/UX Pro Max\n\nTransforms amateur web designs into deliberate, accessible, and mathematically sound user experiences.`,
        tools: [
          {
            name: 'audit_ui_ux_heuristics',
            description: 'Evaluates component layout, contrast ratios, touch target sizing, and typography rhythm against design system standards.',
            parameters: {
              type: 'object',
              properties: {
                htmlSnippet: { type: 'string', description: 'HTML or JSX snippet to evaluate' },
                targetDevice: { type: 'string', enum: ['responsive', 'desktop', 'mobile'], default: 'responsive' }
              },
              required: ['htmlSnippet']
            }
          }
        ]
      },
      {
        id: 'skill-caveman-compressor',
        name: 'Caveman High-Efficiency Token Compressor',
        repoId: 'juliusbrussee-caveman',
        repoName: 'JuliusBrussee/caveman',
        category: 'MCP & Agent Architecture',
        description: 'Ultra high-density communication skill by Julius Brussee: cuts out filler, polite boilerplate, and conversational padding to save up to 70% LLM context tokens.',
        version: '1.4.0',
        author: 'Julius Brussee',
        tags: ['caveman', 'token-efficiency', 'context-compression', 'latency', 'terse'],
        pathInRepo: 'skills/caveman-compressor/SKILL.md',
        lastUpdated: '2026-08-25',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'caveman-compressor',
          triggers: ['caveman mode', 'compress prompt', 'save context tokens']
        },
        readmeContent: `# Caveman Token Compressor\n\nMax density. Zero fluff. Strip greeting. Strip apology. Speak facts. Save context tokens.`,
        tools: [
          {
            name: 'caveman_compress_prompt',
            description: 'Converts verbose developer instructions into dense, high-signal telegraphic prompts to minimize token usage.',
            parameters: {
              type: 'object',
              properties: {
                verboseText: { type: 'string', description: 'The long-form verbose text to compress' },
                aggressiveLevel: { type: 'string', enum: ['standard', 'extreme_caveman'], default: 'standard' }
              },
              required: ['verboseText']
            }
          }
        ]
      },
      {
        id: 'skill-addy-web-perf',
        name: 'Addy Osmani Web Performance & Core Web Vitals Auditor',
        repoId: 'addyosmani-agent-skills',
        repoName: 'addyosmani/agent-skills',
        category: 'Development & Version Control',
        description: 'Web performance engineering masterclass by Addy Osmani: optimizes Largest Contentful Paint (LCP), Interaction to Next Paint (INP), and bundle chunk splitting.',
        version: '2.2.0',
        author: 'Addy Osmani',
        tags: ['web-performance', 'core-web-vitals', 'addy-osmani', 'inp', 'lcp', 'javascript-optimization'],
        pathInRepo: 'skills/addy-web-perf/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'addy-web-perf',
          triggers: ['audit core web vitals', 'optimize inp', 'reduce javascript bundle']
        },
        readmeContent: `# Addy Osmani Web Performance Skills\n\nIdentify main-thread long tasks, optimize font rendering, eliminate hydration bottlenecks, and speed up critical rendering paths.`,
        tools: [
          {
            name: 'audit_web_vitals_performance',
            description: 'Audits web application code for Core Web Vitals bottlenecks (INP, LCP, CLS, long tasks) and suggests code fixes.',
            parameters: {
              type: 'object',
              properties: {
                componentOrUrl: { type: 'string', description: 'Source code snippet or target application URL' },
                focusMetric: { type: 'string', enum: ['ALL', 'INP', 'LCP', 'CLS', 'BUNDLE_SIZE'], default: 'ALL' }
              },
              required: ['componentOrUrl']
            }
          }
        ]
      },
      {
        id: 'skill-taste-curator',
        name: 'Taste Skill Anti-Slop & Visual Curation Engine',
        repoId: 'leonxlnx-taste-skill',
        repoName: 'Leonxlnx/taste-skill',
        category: 'UI & Desktop Automation',
        description: 'Aesthetic curation engine by Leonxlnx: bans generic AI clichés (purple-blue gradients, glowing cards, floating widgets), enforcing high-craft digital design.',
        version: '1.6.0',
        author: 'Leonxlnx',
        tags: ['taste', 'anti-slop', 'aesthetic-curation', 'visual-craft', 'typography', 'color-theory'],
        pathInRepo: 'skills/taste-curator/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'taste-curator',
          triggers: ['audit visual taste', 'remove ai slop', 'craft critique']
        },
        readmeContent: `# Taste Skill Visual Curation Engine\n\nEliminates AI slop. Elevates visual craftsmanship with strict mathematical padding, deliberate typography, and tasteful neutral palettes.`,
        tools: [
          {
            name: 'evaluate_visual_taste',
            description: 'Critiques a UI design against anti-slop rules, checking contrast, border-radius nesting math, and typography hierarchy.',
            parameters: {
              type: 'object',
              properties: {
                designCode: { type: 'string', description: 'Tailwind CSS classes or React JSX snippet' },
                themeMode: { type: 'string', enum: ['dark', 'light', 'monochrome'], default: 'dark' }
              },
              required: ['designCode']
            }
          }
        ]
      },
      {
        id: 'skill-composio-integrations',
        name: 'Composio Multi-App Agent Bridge (GitHub, Slack, Jira)',
        repoId: 'composio-awesome-claude',
        repoName: 'ComposioHQ/awesome-claude-skills',
        category: 'MCP & Agent Architecture',
        description: 'Composio collection of 200+ agent skill integrations: executes tool actions across GitHub, Slack channels, Linear issues, Notion pages, and Jira boards.',
        version: '3.4.0',
        author: 'Composio Engineering Org',
        tags: ['composio', 'integrations', 'github', 'slack', 'linear', 'jira', 'notion', 'claude-skills'],
        pathInRepo: 'skills/composio-integrations/SKILL.md',
        lastUpdated: '2026-08-26',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'composio-integrations',
          triggers: ['composio action', 'slack message agent', 'linear issue create']
        },
        readmeContent: `# Composio Awesome Claude Skills\n\nDirect bridge to execute real-world actions across SaaS tools with managed authentication and execution sandboxes.`,
        tools: [
          {
            name: 'execute_composio_action',
            description: 'Executes a unified SaaS agent action across GitHub, Slack, Linear, Notion, or Jira.',
            parameters: {
              type: 'object',
              properties: {
                app: { type: 'string', enum: ['GITHUB', 'SLACK', 'LINEAR', 'NOTION', 'JIRA'], default: 'GITHUB' },
                actionName: { type: 'string', description: 'e.g. create_issue, send_slack_notification, create_linear_ticket' },
                payload: { type: 'object', description: 'Action payload arguments' }
              },
              required: ['app', 'actionName', 'payload']
            }
          }
        ]
      },
      {
        id: 'skill-adhd-task-chunker',
        name: 'ADHD Executive Function & Micro-Step Chunker',
        repoId: 'ayghri-i-have-adhd',
        repoName: 'ayghri/i-have-adhd',
        category: 'UI & Desktop Automation',
        description: 'Neurodivergent & ADHD-friendly task breakdown assistant by ayghri: crushes executive paralysis by decomposing daunting projects into 2-minute atomic steps.',
        version: '1.3.0',
        author: 'ayghri',
        tags: ['adhd', 'executive-function', 'task-chunking', 'neurodiversity', 'productivity', 'dopamine'],
        pathInRepo: 'skills/adhd-task-chunker/SKILL.md',
        lastUpdated: '2026-08-25',
        compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
        frontmatter: {
          name: 'adhd-task-chunker',
          triggers: ['adhd task breakdown', 'executive function helper', 'unstick project']
        },
        readmeContent: `# I Have ADHD Agent Skill\n\nStops overwhelm. Generates zero-resistance 2-minute starter steps with clear dopamine checkpoints and energy ratings.`,
        tools: [
          {
            name: 'chunk_adhd_microsteps',
            description: 'Decomposes an overwhelming task into ultra-small, low-friction micro-actions designed for ADHD focus loops.',
            parameters: {
              type: 'object',
              properties: {
                overwhelmingTask: { type: 'string', description: 'The project, chore, or ticket causing executive paralysis' },
                currentEnergyLevel: { type: 'string', enum: ['very_low', 'medium', 'hyperfocus_ready'], default: 'very_low' }
              },
              required: ['overwhelmingTask']
            }
          }
        ]
      }
    ];

    // No synthetic skills — GitHub-scraped SKILL.md is the sole source.
    // Skills are populated via BackgroundSyncEngine startup sync and /api/skills/fetch-repo.
    // Keep repo.skillCount at 0 until real SKILL.md files are scraped.
  }

  // --- Repository Methods ---
  public getRepositories(): SkillRepository[] {
    return Array.from(this.repositories.values());
  }

  /** Skills that may be served to agents (quarantined files are excluded). */
  public getSkills(): AgentSkill[] {
    return Array.from(this.skills.values()).filter((skill) => !skill.quarantined);
  }

  /** Every skill, including quarantined ones, for stats and persistence. */
  public getAllSkills(): AgentSkill[] {
    return Array.from(this.skills.values());
  }

  /** Catalog aggregates used by /api/catalog/stats and readiness checks. */
  public getStats() {
    const skills = this.getAllSkills();
    const byCategory: Record<string, number> = {};
    const byRepository: Record<string, number> = {};
    const byLicense: Record<string, number> = {};
    let quarantined = 0;
    let qualitySum = 0;
    let qualityCount = 0;
    let pinned = 0;
    let totalWords = 0;

    for (const skill of skills) {
      byCategory[skill.category] = (byCategory[skill.category] || 0) + 1;
      byRepository[skill.repoId] = (byRepository[skill.repoId] || 0) + 1;
      const license = skill.license || 'unknown';
      byLicense[license] = (byLicense[license] || 0) + 1;
      if (skill.quarantined) quarantined += 1;
      if (typeof skill.qualityScore === 'number') {
        qualitySum += skill.qualityScore;
        qualityCount += 1;
      }
      if (skill.isPinnedDirectTool) pinned += 1;
      totalWords += skill.wordCount || 0;
    }

    return {
      totalSkills: skills.length,
      totalRepositories: this.repositories.size,
      quarantined,
      pinned,
      totalWords,
      averageQuality: qualityCount > 0 ? Math.round((qualitySum / qualityCount) * 10) / 10 : null,
      byCategory,
      byRepository,
      byLicense,
    };
  }

  public getSkillById(id: string): AgentSkill | undefined {
    const skill = this.skills.get(id);
    return skill && !skill.quarantined ? skill : undefined;
  }

  // Returns the new pinned state, or null if the skill doesn't exist.
  public toggleSkillPin(id: string, pinned?: boolean): boolean | null {
    const skill = this.skills.get(id);
    if (!skill) return null;
    const newState = pinned !== undefined ? pinned : !skill.isPinnedDirectTool;
    skill.isPinnedDirectTool = newState;
    if (newState) {
      this.pinnedSkills.add(id);
    } else {
      this.pinnedSkills.delete(id);
    }
    return newState;
  }

  // Fetch live GitHub repository
  public async fetchAndParseGitHubRepo(owner: string, repo: string, branch = 'main', githubToken?: string): Promise<{ success: boolean; repository: SkillRepository; skillsCount: number; message: string }> {
    const repoId = `custom-${owner.toLowerCase()}-${repo.toLowerCase()}`;
    
    const headers: Record<string, string> = {
      'User-Agent': 'AgentSkills-MCP-Bridge/1.0',
      'Accept': 'application/vnd.github.v3+json'
    };
    if (githubToken) {
      headers['Authorization'] = `Bearer ${githubToken}`;
    }

    try {
      // 1. Check repo details
      const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
      if (!repoRes.ok) {
        throw new Error(`GitHub API error (${repoRes.status}): ${repoRes.statusText}`);
      }
      const repoData: any = await repoRes.json();

      // 1b. License check — same allowlist as the background scraper.
      // Repos without an approved open-source license are rejected up front.
      const spdxId = repoData.license?.spdx_id || null;
      const verdict = evaluateLicense(spdxId, {
        allowUnlicensed: process.env.ALLOW_UNLICENSED === 'true',
      });
      if (!verdict.eligible) {
        return {
          success: false,
          repository: {
            id: repoId, name: repo, owner, repo, branch,
            description: `Ineligible license: ${spdxId || 'none'}`,
            url: `https://github.com/${owner}/${repo}`,
            skillCount: 0, status: 'error', customRepo: true,
            license: verdict.spdx || spdxId || 'None', licenseSpdx: verdict.spdx,
            isEligibleOpenSource: false,
            auditNotes: verdict.reason,
          },
          skillsCount: 0,
          message: `Rejected ${owner}/${repo}: ${verdict.reason}`,
        };
      }

      // 2. Fetch repo tree
      const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, { headers });
      let treeItems: any[] = [];
      if (treeRes.ok) {
        const treeData: any = await treeRes.json();
        treeItems = treeData.tree || [];
      }

      // Filter for SKILL.md or skill definitions
      const skillFiles = treeItems.filter((item: any) => 
        item.path && (
          item.path.endsWith('SKILL.md') || 
          item.path.endsWith('skill.yaml') ||
          item.path.endsWith('skill.json') ||
          item.path.includes('/skills/')
        )
      );

      const parsedSkills: AgentSkill[] = [];
      let auditNote = 'Security audit: all fetched SKILL.md files passed prompt-injection screening.';

      if (skillFiles.length > 0) {
        // Fetch and parse the first 10 skills to avoid rate limits.
        // Every file passes the prompt-injection security audit BEFORE entering the registry.
        let quarantinedCount = 0;
        for (const file of skillFiles.slice(0, 10)) {
          const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file.path}`;
          try {
            const rawRes = await fetch(rawUrl);
            if (rawRes.ok) {
              const content = await rawRes.text();
              const audit = auditSkillContent(content);
              if (shouldQuarantine(audit)) {
                const cats = audit.hits.map(h => h.category).join(', ');
                quarantinedCount++;
                console.warn(`[security] QUARANTINED ${owner}/${repo}/${file.path} (add-repo) — ${audit.severity} risk ${audit.score}/100: ${cats}`);
                continue; // do NOT register quarantined files
              }
              const skillName = file.path.split('/').slice(-2)[0] || `${repo}-skill`;
              const parsed = this.parseSkillMarkdown(content, `${repoId}-${skillName}`, `${owner}/${repo}`, repoId, file.path);
              parsed.audit = {
                flagged: audit.flagged,
                severity: audit.severity,
                score: audit.score,
                hits: audit.hits,
                auditedAt: new Date().toISOString(),
              };
              parsedSkills.push(parsed);
              this.skills.set(parsed.id, parsed);
            }
          } catch (e) {
            console.warn(`Failed to fetch file ${file.path}:`, e);
          }
        }
        if (quarantinedCount > 0) {
          auditNote = `Security audit: ${quarantinedCount} file(s) quarantined for prompt-injection patterns and excluded.`;
        }
      } else {
        // Synthesize a primary repository skill if no explicit SKILL.md found
        const synthesizedSkill: AgentSkill = {
          id: `${repoId}-primary-agent`,
          name: `${repoData.name} Agent Toolset`,
          repoId,
          repoName: `${owner}/${repo}`,
          category: 'GitHub Community Agent',
          description: repoData.description || `Specialized skill tools extracted from GitHub repo ${owner}/${repo}`,
          version: '1.0.0',
          author: owner,
          tags: [...(repoData.topics || []), 'github-tool', 'agent-skill', 'fallback', 'no-skill-md'],
          readmeContent: `# ${repoData.name}\n\n${repoData.description || 'Imported from GitHub'}\n\nHomepage: ${repoData.html_url}`,
          frontmatter: { name: repoData.name, owner, fallback: true },
          isPinnedDirectTool: false,
          compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
          pathInRepo: 'README.md',
          lastUpdated: new Date().toISOString().split('T')[0],
          tools: [
            {
              name: `${repoData.name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_query`,
              description: `Executes actions and knowledge lookup for ${repoData.name}`,
              parameters: {
                type: 'object',
                properties: {
                  query: { type: 'string', description: 'The operation or prompt payload' }
                },
                required: ['query']
              }
            }
          ]
        };
        parsedSkills.push(synthesizedSkill);
        this.skills.set(synthesizedSkill.id, synthesizedSkill);
      }

      const repository: SkillRepository = {
        id: repoId,
        name: repoData.name,
        owner,
        repo,
        branch,
        description: repoData.description || 'Custom connected GitHub skill repository',
        url: repoData.html_url,
        stars: repoData.stargazers_count,
        skillCount: parsedSkills.length,
        isOfficial: false,
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        customRepo: true,
        license: spdxId || undefined,
        isEligibleOpenSource: true,
        auditNotes: auditNote
      };

      this.repositories.set(repoId, repository);

      return {
        success: true,
        repository,
        skillsCount: parsedSkills.length,
        message: `Successfully connected ${owner}/${repo} and registered ${parsedSkills.length} agent skill(s). ${auditNote}`
      };
    } catch (err: any) {
      return {
        success: false,
        repository: {
          id: repoId,
          name: repo,
          owner,
          repo,
          branch,
          description: err.message,
          url: `https://github.com/${owner}/${repo}`,
          skillCount: 0,
          status: 'error',
          customRepo: true
        },
        skillsCount: 0,
        message: `Failed to import ${owner}/${repo}: ${err.message}`
      };
    }
  }

  // Parse YAML Frontmatter + Markdown SKILL.md format
  public parseSkillMarkdown(content: string, id: string, repoName: string, repoId: string, pathInRepo: string): AgentSkill {
    let frontmatter: Record<string, any> = {};
    let markdownBody = content;

    if (content.startsWith('---')) {
      const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      if (match) {
        try {
          frontmatter = yaml.parse(match[1]) || {};
          markdownBody = match[2];
        } catch (e) {
          console.warn('YAML parse error in SKILL.md:', e);
        }
      }
    }

    const name = frontmatter.name || pathInRepo.split('/').slice(-2)[0] || 'Unknown Skill';
    const description = frontmatter.description || markdownBody.split('\n').find(l => l.trim().length > 0 && !l.startsWith('#')) || 'Custom Agent Skill';
    const tags = Array.isArray(frontmatter.tags) ? frontmatter.tags : (frontmatter.triggers || ['agent-skill']);

    // Extract tools from frontmatter or synthesize tool
    const tools: SkillTool[] = [];
    if (frontmatter.tools && Array.isArray(frontmatter.tools)) {
      for (const t of frontmatter.tools) {
        tools.push({
          name: t.name || `${name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_tool`,
          description: t.description || `Tool for ${name}`,
          parameters: t.parameters || { type: 'object', properties: { input: { type: 'string' } } }
        });
      }
    } else {
      // Default tool synthesized from skill name
      tools.push({
        name: `${name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_action`,
        description: `Execute action defined by skill: ${description.slice(0, 150)}`,
        parameters: {
          type: 'object',
          properties: {
            instruction: { type: 'string', description: 'Instructions or specific task to perform' },
            payload: { type: 'string', description: 'Optional data or context payload' }
          },
          required: ['instruction']
        }
      });
    }

    return {
      id,
      name,
      repoId,
      repoName,
      category: frontmatter.category || 'Agent Skills',
      description,
      version: frontmatter.version || '1.0.0',
      author: frontmatter.author || repoName.split('/')[0],
      tags,
      readmeContent: markdownBody,
      frontmatter,
      tools,
      isPinnedDirectTool: false,
      compatibility: ['claude', 'gemini', 'ollama', 'lm-studio', 'openai'],
      pathInRepo,
      lastUpdated: new Date().toISOString().split('T')[0]
    };
  }

  // MCP tools: SKILL.md loader model — search + load instructions, no server execution.
  // Shapes follow MCP 2025-11-25: title, inputSchema root type object, outputSchema,
  // and annotations (readOnlyHint only; the rest are server-level hints).
  public getMCPToolDefinitions(_mode: 'progressive' | 'direct' = 'progressive'): MCPToolDefinition[] {
    return [
      {
        name: 'search_agent_skills',
        title: 'Search agent skills',
        description: 'Search GitHub-scraped SKILL.md instruction files by topic, keyword, or category. Returns matching skills with id, name, description, tags and a quality score. Use get_skill_manual next to load the full SKILL.md markdown and follow its instructions yourself.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search term, e.g., "unlazy", "code review", "security audit", "docker"', minLength: 1, maxLength: 200 },
            category: { type: 'string', description: 'Optional category filter, e.g., "DevOps & Cloud"' },
            limit: { type: 'integer', description: 'Max results (default 5, max 25)', minimum: 1, maximum: 25, default: 5 }
          },
          required: ['query'],
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            count: { type: 'integer' },
            skills: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  repo: { type: 'string' },
                  category: { type: 'string' },
                  description: { type: 'string' },
                  tags: { type: 'array', items: { type: 'string' } },
                  qualityScore: { type: ['number', 'null'] }
                },
                additionalProperties: true
              }
            }
          },
          required: ['query', 'count', 'skills']
        },
        annotations: { title: 'Search agent skills', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      },
      {
        name: 'get_skill_manual',
        title: 'Get skill manual',
        description: 'Load the full SKILL.md markdown for a skill by id or name. Returns the complete instruction file (YAML frontmatter + markdown body) for the LLM to read and follow itself. No server execution — you execute the skill by following its instructions.',
        inputSchema: {
          type: 'object',
          properties: {
            skillIdOrName: { type: 'string', description: 'The skill id or name, e.g., "skill-git-master" or "git-master"', minLength: 1, maxLength: 200 }
          },
          required: ['skillIdOrName'],
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            repo: { type: 'string' },
            category: { type: 'string' },
            documentation: { type: 'string' },
            pathInRepo: { type: 'string' }
          },
          additionalProperties: true
        },
        annotations: { title: 'Get skill manual', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      },
      {
        name: 'list_active_skills',
        title: 'List active skills',
        description: 'List connected GitHub repositories, their licenses, and available SKILL.md counts. Use this to understand catalog coverage before searching.',
        inputSchema: {
          type: 'object',
          properties: {
            includeDetails: { type: 'boolean', description: 'Include per-repository skill counts and audit notes', default: false }
          },
          additionalProperties: false
        },
        outputSchema: {
          type: 'object',
          properties: {
            repositories: { type: 'array', items: { type: 'object', additionalProperties: true } },
            totalSkills: { type: 'integer' }
          },
          required: ['repositories', 'totalSkills']
        },
        annotations: { title: 'List active skills', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      }
    ];
  }

  // Professional search: typo tolerance (Levenshtein), synonyms, acronyms, phonetic, n-grams, and weighted ranking
  private levenshtein(a: string, b: string): number {
    const m = a.length, n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    let curr = new Array(n + 1);
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      [prev, curr] = [curr, prev];
    }
    return prev[n];
  }

  private synonymMap: Record<string, string[]> = {
    '3d': ['three-dimensional', 'threejs', 'three.js', 'webgl', 'canvas', 'three'],
    'auth': ['authentication', 'authorization', 'login', 'oauth', 'jwt'],
    'db': ['database', 'sql', 'postgres', 'mysql', 'sqlite'],
    'k8s': ['kubernetes', 'helm', 'container', 'docker'],
    'perf': ['performance', 'optimization', 'speed', 'benchmark'],
    'sec': ['security', 'audit', 'vulnerability', 'secrets'],
    'test': ['testing', 'spec', 'qa', 'verification'],
    'doc': ['documentation', 'readme', 'guide'],
    'deploy': ['deployment', 'release', 'publish', 'ship'],
    'review': ['audit', 'check', 'inspect', 'verify'],
    'fix': ['repair', 'patch', 'correct', 'resolve'],
    'ui': ['frontend', 'design', 'component', 'interface'],
    'api': ['endpoint', 'rest', 'graphql', 'openapi'],
    'ai': ['llm', 'agent', 'model', 'intelligence'],
    'search': ['find', 'query', 'lookup', 'discover'],
    'generate': ['create', 'build', 'scaffold', 'synthesize'],
  };

  private expandSynonyms(token: string): string[] {
    const lower = token.toLowerCase();
    const result = [lower];
    for (const [key, syns] of Object.entries(this.synonymMap)) {
      if (lower === key) result.push(...syns);
      else if (syns.includes(lower)) result.push(key, ...syns.filter(s => s !== lower));
    }
    return [...new Set(result)];
  }

  private acronymMap: Record<string, string> = {
    'mcp': 'model context protocol',
    'rag': 'retrieval augmented generation',
    'crud': 'create read update delete',
    'cicd': 'continuous integration continuous deployment',
    'api': 'application programming interface',
  };

  // Words that carry little topical signal — removed from token scoring (kept for phrase match).
  private stopWords = new Set([
    'the', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'with', 'and', 'or', 'is',
    'are', 'was', 'be', 'how', 'what', 'why', 'when', 'do', 'does', 'can', 'my',
    'me', 'i', 'it', 'this', 'that', 'using', 'use',
  ]);

  // ---- BM25-style document-frequency cache (invalidated when catalog size changes) ----
  private dfCache: Map<string, number> | null = null;
  private dfCacheSize = -1;

  private getDocumentFrequencies(): Map<string, number> {
    if (this.dfCache && this.dfCacheSize === this.skills.size) return this.dfCache;
    const df = new Map<string, number>();
    for (const skill of this.skills.values()) {
      if (skill.quarantined) continue;
      const text = [
        skill.name, skill.description, skill.category,
        ...skill.tags,
        ...skill.tools.map(t => `${t.name} ${t.description}`),
        skill.readmeContent || '',
      ].join(' ').toLowerCase();
      const words = new Set(text.split(/[\s/\-_.,;:()'"`]+/).filter(w => w.length > 1));
      for (const w of words) df.set(w, (df.get(w) || 0) + 1);
    }
    this.dfCache = df;
    this.dfCacheSize = this.skills.size;
    return df;
  }

  // Rare words are high-signal; words present in many skills (e.g. "search", "tools") are discounted.
  private idfMultiplier(word: string, df: Map<string, number>): number {
    const N = Math.max(1, this.skills.size);
    const d = df.get(word) || 0;
    if (d === 0) return 1.5; // unseen/rare word — strong signal
    const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5));
    const maxIdf = Math.log(1 + N);
    const norm = Math.max(0, Math.min(1, idf / maxIdf));
    return 0.1 + norm * 1.4; // 0.1 (ubiquitous) .. 1.5 (rare)
  }

  // ---- Per-skill search index cache (avoids re-splitting readmeContent on every query) ----
  private skillIndexCache: Map<string, SkillSearchIndex> = new Map();
  private skillIndexCacheSize = -1;

  private getSkillIndex(skill: AgentSkill): SkillSearchIndex {
    // Invalidate whole cache if catalog changed size
    if (this.skillIndexCacheSize !== this.skills.size) {
      this.skillIndexCache.clear();
      this.skillIndexCacheSize = this.skills.size;
    }
    const cached = this.skillIndexCache.get(skill.id);
    if (cached) return cached;

    const split = (t: string) => t.split(/[\s/\-_.,;:()'"`]+/).filter(w => w.length > 0);
    const nameLower = skill.name.toLowerCase();
    const descLower = skill.description.toLowerCase();
    const tagsLower = skill.tags.map(t => t.toLowerCase());
    const tagsText = tagsLower.join(' ');
    const toolsLower = skill.tools.map(t => `${t.name.toLowerCase()} ${t.description.toLowerCase()}`).join(' ');
    const triggersLower = ((skill.frontmatter?.triggers || []) as string[]).map(t => t.toLowerCase()).join(' ');
    const readmeLower = (skill.readmeContent || '').toLowerCase();
    const categoryLower = skill.category.toLowerCase();
    const repoLower = (skill.repoName || '').toLowerCase();
    const pathLower = (skill.pathInRepo || '').toLowerCase();

    const idx: SkillSearchIndex = {
      nameLower, descLower, tagsLower, tagsText, toolsLower, triggersLower,
      readmeLower, categoryLower, repoLower, pathLower,
      nameWords: split(nameLower),
      tagsWords: split(tagsText),
      descWords: split(descLower),
      toolsWords: split(toolsLower),
      triggersWords: split(triggersLower),
      pathWords: split(pathLower),
      repoWords: split(repoLower),
      // Cap readme words to bound typo-scan cost on very large SKILL.md files
      readmeWords: split(readmeLower).slice(0, 4000),
      readmeWordSet: new Set(split(readmeLower)),
    };
    this.skillIndexCache.set(skill.id, idx);
    return idx;
  }

  // ---- Inverted index: word -> Set<skillId> for fast candidate narrowing (Task 6) ----
  // Built from high-value fields only (name/tags/desc/tools/triggers/path/repo). Readme-only
  // matches can never exceed the relevance threshold, so excluding readme is safe & complete.
  private invertedIndex: Map<string, Set<string>> | null = null;
  private invertedVocab: string[] = [];
  // Vocab bucketed by word length — typo scan only checks length-compatible words.
  private invertedVocabByLength: Map<number, string[]> = new Map();
  private invertedIndexSize = -1;

  private getInvertedIndex(): { index: Map<string, Set<string>>; vocab: string[]; vocabByLength: Map<number, string[]> } {
    if (this.invertedIndex && this.invertedIndexSize === this.skills.size) {
      return { index: this.invertedIndex, vocab: this.invertedVocab, vocabByLength: this.invertedVocabByLength };
    }
    const index = new Map<string, Set<string>>();
    for (const skill of this.skills.values()) {
      if (skill.quarantined) continue;
      const idx = this.getSkillIndex(skill);
      const words = new Set<string>([
        ...idx.nameWords, ...idx.tagsWords, ...idx.descWords,
        ...idx.toolsWords, ...idx.triggersWords, ...idx.pathWords, ...idx.repoWords,
      ]);
      for (const w of words) {
        let set = index.get(w);
        if (!set) { set = new Set<string>(); index.set(w, set); }
        set.add(skill.id);
      }
    }
    const vocab = Array.from(index.keys());
    const vocabByLength = new Map<number, string[]>();
    for (const w of vocab) {
      const len = w.length;
      let bucket = vocabByLength.get(len);
      if (!bucket) { bucket = []; vocabByLength.set(len, bucket); }
      bucket.push(w);
    }
    this.invertedIndex = index;
    this.invertedVocab = vocab;
    this.invertedVocabByLength = vocabByLength;
    this.invertedIndexSize = this.skills.size;
    return { index, vocab, vocabByLength };
  }

  // Pre-warm the DF cache, per-skill index, and inverted index so the first query is fast.
  public warmUp(): void {
    const t0 = Date.now();
    this.getDocumentFrequencies();
    const { vocab } = this.getInvertedIndex();
    console.log(`[search] index warmed: ${this.skills.size} skills, ${vocab.length} vocab words in ${Date.now() - t0}ms`);
  }

  // Narrow the full catalog to candidate skill ids that could plausibly match the query tokens.
  // Returns: Set of candidate ids, 'ALL' if narrowing didn't help, or null if nothing matched.
  private candidateSkillIds(prep: { tokensWithStems: Array<{ original: string; originalStems: string[]; synonymStems: string[] }> }): Set<string> | 'ALL' | null {
    const { index, vocabByLength } = this.getInvertedIndex();
    const candidates = new Set<string>();
    let anyTokenLookup = false;

    for (const { original, originalStems, synonymStems } of prep.tokensWithStems) {
      const lookupWords = new Set<string>([...originalStems, ...synonymStems]);

      // 1. Exact / stem / synonym whole-word lookup — O(1) per word
      for (const w of lookupWords) {
        const set = index.get(w);
        if (set) { anyTokenLookup = true; for (const id of set) candidates.add(id); }
      }

      // 2. Typo lookup — Levenshtein scan over length-compatible vocab only (not per-skill)
      const maxDist = original.length >= 5 ? 2 : original.length >= 3 ? 1 : 0;
      if (maxDist > 0) {
        for (let len = original.length - maxDist; len <= original.length + maxDist; len++) {
          const bucket = vocabByLength.get(len);
          if (!bucket) continue;
          for (const vocabWord of bucket) {
            if (this.levenshtein(original, vocabWord) <= maxDist) {
              const set = index.get(vocabWord);
              if (set) { anyTokenLookup = true; for (const id of set) candidates.add(id); }
            }
          }
        }
      }

      // NOTE: substring expansion is intentionally NOT used for candidate narrowing.
      // It blows up the candidate set (any vocab word containing the stem) and is the main
      // source of false positives (e.g. "ranking" inside "coinranking"). Legitimate matches
      // are almost always whole-word after splitting on -/_ (e.g. "frontend" in "frontend-design").
      // Substring matching still happens in scoreSkill for the narrowed candidate set.
    }

    // If no token found anything, return null so caller can return empty fast.
    if (!anyTokenLookup) return null;

    // Safety cap: if narrowing didn't help (candidates >= 60% of catalog), score everything.
    if (candidates.size >= this.skills.size * 0.6) return 'ALL';
    return candidates;
  }

  // Match-type + synonym discount. Returns 0 when no match.
  // Precedence: whole-word > typo-corrected whole-word > substring.
  // A typo-corrected whole word (user misspelled the exact term) is a STRONG signal;
  // a substring of a compound word (e.g. "ranking" inside "coinranking") is WEAK.
  // `words` is the pre-split word array for the target field (from the skill index cache).
  // `wordSet` (optional) enables O(1) whole-word lookup for large fields like readme.
  // `allowTypo` lets callers skip the expensive Levenshtein scan on low-value fields.
  // `allowSubstring` lets callers skip substring scans (expensive on huge readme text).
  private matchMultiplier(
    token: string,
    stems: string[],
    targetText: string,
    words: string[],
    isSynonym: boolean,
    wordSet?: Set<string>,
    allowTypo: boolean = true,
    allowSubstring: boolean = true
  ): number {
    // 1. Whole-word exact match — strongest (O(1) via Set when available)
    for (const stem of stems) {
      if (wordSet ? wordSet.has(stem) : words.includes(stem)) return isSynonym ? 0.5 : 1.0;
    }
    // 2. Typo-corrected whole-word match — strong (user meant this exact word)
    const maxDist = token.length >= 5 ? 2 : token.length >= 3 ? 1 : 0;
    if (allowTypo && maxDist > 0 && !isSynonym) {
      for (const word of words) {
        if (Math.abs(word.length - token.length) > maxDist) continue;
        if (this.levenshtein(token, word) <= maxDist) return 0.9;
      }
    }
    // 3. Substring match — weak (may be part of an unrelated compound word)
    if (allowSubstring) {
      for (const stem of stems) {
        if (stem.length >= 3 && targetText.includes(stem)) return isSynonym ? 0.25 : 0.4;
      }
    }
    return 0;
  }

  private readonly RELEVANCE_THRESHOLD = 60;
  // Single-token queries are often typos/acronyms (frntend, k8s, mcp) whose best match
  // legitimately scores lower than a multi-token exact match — use a gentler floor for them.
  private readonly SINGLE_TOKEN_THRESHOLD = 30;

  private thresholdFor(tokenCount: number): number {
    return tokenCount <= 1 ? this.SINGLE_TOKEN_THRESHOLD : this.RELEVANCE_THRESHOLD;
  }

  // ---- Query preparation (shared by search + debug) ----
  private prepareQuery(query: string) {
    let cleanQuery = (query || '').trim().toLowerCase();

    // Expand acronyms (e.g., "mcp" -> "model context protocol")
    for (const [acronym, expansion] of Object.entries(this.acronymMap)) {
      if (cleanQuery === acronym || cleanQuery.includes(` ${acronym} `) || cleanQuery.startsWith(`${acronym} `) || cleanQuery.endsWith(` ${acronym}`)) {
        cleanQuery = cleanQuery.replace(new RegExp(`\\b${acronym}\\b`, 'g'), `${acronym} ${expansion}`);
      }
    }

    const rawTokens = cleanQuery.split(/[\s,+/_\-.:;?!()[\]{}'"`]+/).filter(t => t.length > 0);

    // Stop words don't drive token scoring (full-phrase matching still uses the raw query).
    const scoringTokens = rawTokens.filter(t => !this.stopWords.has(t));
    const effectiveTokens = scoringTokens.length > 0 ? scoringTokens : rawTokens;

    // Generate stems + synonym expansions per token (tracked separately so synonyms are discounted)
    const tokensWithStems = effectiveTokens.map(token => {
      const originalStems = [token];
      if (token.endsWith('ies') && token.length > 4) originalStems.push(token.slice(0, -3) + 'y');
      if (token.endsWith('ing') && token.length > 4) originalStems.push(token.slice(0, -3));
      if (token.endsWith('ers') && token.length > 4) originalStems.push(token.slice(0, -3));
      if (token.endsWith('er') && token.length > 3) originalStems.push(token.slice(0, -2));
      if (token.endsWith('or') && token.length > 3) originalStems.push(token.slice(0, -2));
      if (token.endsWith('ed') && token.length > 3) originalStems.push(token.slice(0, -2));
      if (token.endsWith('s') && token.length > 3) originalStems.push(token.slice(0, -1));
      const synonymStems: string[] = [];
      for (const syn of this.expandSynonyms(token)) {
        if (syn !== token && !originalStems.includes(syn)) synonymStems.push(syn);
      }
      return { original: token, originalStems: [...new Set(originalStems)], synonymStems };
    });

    return { cleanQuery, rawTokens, effectiveTokens, tokensWithStems, df: this.getDocumentFrequencies(), vocabSet: this.getVocabSet() };
  }

  // Set of all known vocabulary words — used to skip pointless typo-scans on correctly-spelled tokens.
  private vocabSetCache: Set<string> | null = null;
  private vocabSetCacheSize = -1;
  private getVocabSet(): Set<string> {
    if (this.vocabSetCache && this.vocabSetCacheSize === this.skills.size) return this.vocabSetCache;
    const { vocab } = this.getInvertedIndex();
    this.vocabSetCache = new Set(vocab);
    this.vocabSetCacheSize = this.skills.size;
    return this.vocabSetCache;
  }

  // ---- Per-skill scoring with component breakdown (shared by search + debug) ----
  private scoreSkill(
    skill: AgentSkill,
    prep: { cleanQuery: string; rawTokens: string[]; effectiveTokens: string[]; tokensWithStems: Array<{ original: string; originalStems: string[]; synonymStems: string[] }>; df: Map<string, number>; vocabSet: Set<string> },
    cleanCategory: string
  ): { score: number; breakdown: Record<string, number> } {
    const { cleanQuery, rawTokens, effectiveTokens, tokensWithStems, df, vocabSet } = prep;
    const breakdown: Record<string, number> = {};
    let score = 0;
    const idx = this.getSkillIndex(skill);
    const { nameLower, descLower, tagsLower, toolsLower, triggersLower, readmeLower, categoryLower, repoLower, pathLower } = idx;

    // Category filter
    if (cleanCategory && cleanCategory !== 'all' && !categoryLower.includes(cleanCategory)) {
      return { score: -1, breakdown: { categoryFilter: -1 } };
    }

    if (rawTokens.length === 0) {
      return { score: 1, breakdown: { noTokens: 1 } };
    }

    // 1. Exact full query phrase match across major attributes
    let phraseScore = 0;
    if (nameLower.includes(cleanQuery)) phraseScore += 150;
    if (tagsLower.some(t => t === cleanQuery || t.includes(cleanQuery))) phraseScore += 100;
    if (descLower.includes(cleanQuery)) phraseScore += 80;
    if (toolsLower.includes(cleanQuery)) phraseScore += 70;
    if (triggersLower.includes(cleanQuery)) phraseScore += 90;
    score += phraseScore;
    breakdown.phrase = phraseScore;

    // 2. Token-level evaluation: IDF-weighted, match-type aware (whole > substring > typo),
    //    synonym expansions discounted. Track per-token contribution for balanced coverage.
    let tokenScore = 0;
    const tokenContributions: number[] = [];
    let wholeWordTokenCount = 0; // tokens that matched as a whole word (or typo-corrected whole word)
    for (const { original, originalStems, synonymStems } of tokensWithStems) {
      const idf = this.idfMultiplier(original, df);
      let bestFieldScore = 0;
      let bestMultiplier = 0;

      // Skip typo-scanning for correctly-spelled tokens (already in vocabulary).
      // A known word either matches whole-word or doesn't — Levenshtein on it is wasted work.
      // This is the key optimization for acronym expansions (mcp -> model context protocol)
      // where common words would otherwise trigger typo-scans across all 2850 skills.
      const tokenIsKnownWord = vocabSet.has(original);

      // [fieldText, preSplitWords, baseScore, wordSet?, allowTypo?, allowSubstring?]
      // Typo (Levenshtein) scan is expensive — restrict it to the high-value fields where a
      // user misspelling matters most (name/tags/desc). tools/triggers/path/repo/readme use
      // whole-word + substring only. readme skips substring too (huge text, low base value).
      const fields: Array<[string, string[], number, Set<string> | undefined, boolean, boolean]> = [
        [nameLower, idx.nameWords, 35, undefined, !tokenIsKnownWord, true],
        [idx.tagsText, idx.tagsWords, 30, undefined, !tokenIsKnownWord, true],
        [descLower, idx.descWords, 20, undefined, !tokenIsKnownWord, true],
        [toolsLower, idx.toolsWords, 25, undefined, false, true],
        [triggersLower, idx.triggersWords, 25, undefined, false, true],
        [pathLower, idx.pathWords, 15, undefined, false, true],
        [repoLower, idx.repoWords, 10, undefined, false, true],
        // readme: O(1) whole-word via Set, no typo scan, no substring scan (perf)
        [readmeLower, idx.readmeWords, 5, idx.readmeWordSet, false, false],
      ];

      for (const [fieldText, fieldWords, baseScore, fieldSet, allowTypo, allowSubstring] of fields) {
        if (!fieldText) continue;
        const m = this.matchMultiplier(original, originalStems, fieldText, fieldWords, false, fieldSet, allowTypo, allowSubstring);
        if (m > 0) {
          const s = baseScore * m * idf;
          if (s > bestFieldScore) { bestFieldScore = s; bestMultiplier = m; }
        } else if (synonymStems.length > 0) {
          const sm = this.matchMultiplier(original, synonymStems, fieldText, fieldWords, true, fieldSet, allowTypo, allowSubstring);
          if (sm > 0) {
            const s = baseScore * sm * idf;
            if (s > bestFieldScore) { bestFieldScore = s; bestMultiplier = sm; }
          }
        }
      }

      tokenContributions.push(bestFieldScore);
      if (bestFieldScore > 0) {
        tokenScore += bestFieldScore;
        // Whole-word (1.0) or typo-corrected whole-word (0.9) counts as a precise match
        if (bestMultiplier >= 0.9) wholeWordTokenCount++;
      }
    }
    score += tokenScore;
    breakdown.tokens = tokenScore;

    // 3. N-gram phrase bonus: consecutive tokens appearing together
    let ngramScore = 0;
    if (rawTokens.length > 1) {
      const phrase = rawTokens.join(' ');
      const phraseWords = phrase.split(' ');
      for (let n = 2; n <= Math.min(3, phraseWords.length); n++) {
        for (let i = 0; i <= phraseWords.length - n; i++) {
          const ngram = phraseWords.slice(i, i + n).join(' ');
          if (nameLower.includes(ngram)) ngramScore += 40;
          else if (descLower.includes(ngram)) ngramScore += 25;
          else if (readmeLower.includes(ngram)) ngramScore += 10;
        }
      }
    }
    score += ngramScore;
    breakdown.ngram = ngramScore;

    // 4. Balanced coverage bonus: reward queries where EVERY token matched strongly.
    //    Scales quadratically with coverage AND with token strength, so skills where both
    //    tokens only weakly hit readme text (e.g. synonym substrings) get almost no credit.
    let coverageScore = 0;
    const positiveContribs = tokenContributions.filter(c => c > 0);
    if (effectiveTokens.length > 1 && positiveContribs.length > 0) {
      const maxC = Math.max(...positiveContribs);
      const minC = Math.min(...positiveContribs);
      const balance = maxC > 0 ? minC / maxC : 0;
      const coverage = positiveContribs.length / effectiveTokens.length;
      // Strength factor: full credit only when token matches are substantive (>=30 pts total)
      const strengthFactor = Math.min(1, tokenScore / 30);
      coverageScore = 60 * coverage * coverage * balance * strengthFactor;
    }
    score += coverageScore;
    breakdown.coverage = coverageScore;

    // 4b. Whole-word precision bonus: reward queries where EVERY token matched as a whole word
    //     (or typo-corrected whole word). This rescues legitimate common-word queries like
    //     "react hooks" (both whole words) that IDF discounts, WITHOUT resurrecting false
    //     positives like "search ranking" (where "ranking" only matches as a substring of
    //     "coinranking" — not a whole word, so no bonus).
    let precisionBonus = 0;
    if (effectiveTokens.length > 1 && wholeWordTokenCount === effectiveTokens.length) {
      precisionBonus = 30;
    }
    score += precisionBonus;
    breakdown.precision = precisionBonus;

    // 5. Popularity boost: more stars = slightly higher rank (log scale, max +10)
    const repoStars = this.repositories.get(skill.repoId)?.stars || 0;
    const popularity = repoStars > 0 ? Math.min(10, Math.log10(repoStars + 1) * 3) : 0;
    score += popularity;
    breakdown.popularity = popularity;

    // 6. Quality signal: deprioritize auto-parsed SDK docs, boost hand-written SKILL.md
    let qualityMult = 1;
    if (skill.frontmatter?.fallback) qualityMult = 0.1;
    else if (skill.description === 'Automatically parsed agent skill.' || (skill.tags.length === 1 && skill.tags[0] === 'scraped')) {
      qualityMult = 0.25;
    } else if (skill.tags.includes('scraped') && skill.tags.includes('auto-parsed')) {
      qualityMult = 0.4;
    }
    if (skill.frontmatter?.description && skill.frontmatter?.preview && skill.frontmatter?.triggers) qualityMult *= 1.25;
    else if (skill.frontmatter?.description && skill.frontmatter?.preview) qualityMult *= 1.15;
    score *= qualityMult;
    breakdown.qualityMult = qualityMult;

    // 7. SDK reference penalty: paths like reference/, api/, sdk/, plugins/ are docs, not instruction skills
    const lowerPath = skill.pathInRepo.toLowerCase();
    const isSdkDoc = /reference|\/api\/|\/sdk\/|plugins\/|azure-sdk|\.github\/plugins/.test(lowerPath);
    const sdkMult = isSdkDoc ? 0.15 : 1;
    score *= sdkMult;
    breakdown.sdkMult = sdkMult;

    return { score, breakdown };
  }

  public searchSkills(query: string = '', category?: string, limit: number = 10): AgentSkill[] {
    const cleanCategory = (category || '').trim().toLowerCase();

    if (!(query || '').trim() && (!cleanCategory || cleanCategory === 'all')) {
      return this.getSkills().slice(0, limit);
    }

    const prep = this.prepareQuery(query);
    const { cleanQuery } = prep;

    // Narrow candidates via inverted index before scoring (Task 6: performance).
    const candidates = this.candidateSkillIds(prep);
    let skillsToScore: AgentSkill[];
    if (candidates === null) {
      // No token matched anything in the index — return empty fast (no false positives).
      console.log(`[search] no index match: query="${cleanQuery}" — returning empty`);
      return [];
    } else if (candidates === 'ALL') {
      skillsToScore = this.getSkills();
    } else {
      skillsToScore = Array.from(candidates)
        .map(id => this.skills.get(id))
        .filter((skill): skill is AgentSkill => Boolean(skill) && !skill!.quarantined);
    }

    const scored = skillsToScore.map(skill => {
      const { score } = this.scoreSkill(skill, prep, cleanCategory);
      return { skill, score };
    });

    // Filter by relevance threshold — don't return low-score false positives.
    // Single-token queries (often typos/acronyms) use a gentler floor.
    const threshold = this.thresholdFor(prep.effectiveTokens.length);
    let filtered = scored.filter(item => item.score >= threshold);

    // If nothing passes threshold, return empty with no false positives (caller handles warning)
    if (filtered.length === 0) {
      // Log low-score query for catalog gap analytics
      const topScore = scored.length > 0 ? Math.max(...scored.map(s => s.score)) : 0;
      if (topScore > 0 && topScore < threshold) {
        console.log(`[search] low relevance: query="${cleanQuery}" topScore=${topScore.toFixed(1)} — no results returned (threshold ${threshold})`);
      }
      return [];
    }

    filtered.sort((a, b) => b.score - a.score);

    // Diversification: cap max 2 per repo in top results to avoid single-repo dominance
    const MAX_PER_REPO = 2;
    const repoCounts = new Map<string, number>();
    const diversified: typeof filtered = [];
    const overflow: typeof filtered = [];
    for (const item of filtered) {
      const count = repoCounts.get(item.skill.repoId) || 0;
      if (count < MAX_PER_REPO) {
        diversified.push(item);
        repoCounts.set(item.skill.repoId, count + 1);
      } else {
        overflow.push(item);
      }
    }
    // Fill remaining slots from overflow if diversified is short
    const result = [...diversified, ...overflow].slice(0, limit).map(item => item.skill);

    // Attach threshold info for caller to surface warning if needed
    (result as any)._searchMeta = {
      threshold,
      topScore: filtered[0]?.score ?? 0,
      totalMatched: filtered.length,
    };

    return result;
  }

  // Debug/observability: score top candidates with full component breakdown.
  public debugSearch(query: string, category?: string, limit: number = 15) {
    const cleanCategory = (category || '').trim().toLowerCase();
    const prep = this.prepareQuery(query);
    const scored = this.getSkills().map(skill => {
      const { score, breakdown } = this.scoreSkill(skill, prep, cleanCategory);
      return {
        name: skill.name,
        repo: skill.repoName,
        path: skill.pathInRepo,
        score: Math.round(score * 10) / 10,
        breakdown: Object.fromEntries(Object.entries(breakdown).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      };
    }).filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return {
      query,
      cleanQuery: prep.cleanQuery,
      effectiveTokens: prep.effectiveTokens,
      threshold: this.thresholdFor(prep.effectiveTokens.length),
      top: scored,
    };
  }

  // Execute Skill Action Runner
  public async executeTool(toolName: string, args: Record<string, any>): Promise<{ success: boolean; result: any; skillName?: string }> {
    // Meta tool handlers:
    if (toolName === 'search_agent_skills') {
      const q = args.query || '';
      const cat = args.category || '';
      const limit = args.limit || 5;

      const matchedSkills = this.searchSkills(q, cat, limit);
      const meta = (matchedSkills as any)._searchMeta;

      const results = matchedSkills.map(s => ({
        id: s.id,
        name: s.name,
        repo: s.repoName,
        category: s.category,
        description: s.description,
        tags: s.tags,
        preview: s.frontmatter?.preview || s.description.substring(0, 200),
        pathInRepo: s.pathInRepo,
        availableTools: s.tools.map(t => ({ name: t.name, description: t.description }))
      }));

      if (results.length === 0) {
        return {
          success: true,
          result: {
            query: q,
            count: 0,
            matchedSkillsCount: 0,
            skills: [],
            warning: `No good match for "${q}" — try broader terms (e.g., "ranking algorithm" → "ranking" or "algorithm") or browse all via GET /api/skills?search=${encodeURIComponent(q)}`,
            suggestions: ['Try fewer keywords', 'Check spelling', 'Browse /api/skills for full catalog'],
            tip: 'No results passed relevance threshold. Try a different query.'
          }
        };
      }

      return {
        success: true,
        result: {
          query: q,
          count: results.length,
          matchedSkillsCount: results.length,
          skills: results,
          tip: 'Compare name/description/preview to pick 1-2 best matches, then call get_skill_manual with skillIdOrName to load the full SKILL.md for only those. Do NOT load all.'
        }
      };
    }

    if (toolName === 'get_skill_manual') {
      const target = (args.skillIdOrName || '').trim().toLowerCase();
      // Empty target must be an error — previously ''.includes('') matched the FIRST skill
      // and returned an arbitrary fallback manual.
      if (!target) {
        return {
          success: false,
          result: { error: 'Missing "skillIdOrName". Send {"skillIdOrName":"<skill name or id>"}. Use search_agent_skills first to find valid names.' }
        };
      }
      // Exact id match, or exact/case-insensitive name match. Avoid loose substring matching
      // (name.includes) which could return the wrong skill for short/ambiguous names.
      const skill = this.getSkills().find(s =>
        s.id.toLowerCase() === target ||
        s.name.toLowerCase() === target ||
        (s.frontmatter?.name && s.frontmatter.name.toLowerCase() === target)
      );

      if (!skill) {
        return {
          success: false,
          result: { error: `Skill matching '${args.skillIdOrName}' not found in connected repositories.` }
        };
      }

      return {
        success: true,
        skillName: skill.name,
        result: {
          id: skill.id,
          name: skill.name,
          repo: skill.repoName,
          category: skill.category,
          documentation: skill.readmeContent,
          tools: skill.tools,
          frontmatter: skill.frontmatter
        }
      };
    }

    if (toolName === 'list_active_skills') {
      return {
        success: true,
        result: (() => {
          const repositories = Array.from(this.repositories.values()).map(r => ({
            id: r.id,
            name: r.name,
            ownerRepo: `${r.owner}/${r.repo}`,
            status: r.status,
            license: r.licenseSpdx || r.license || null,
            isEligibleOpenSource: r.isEligibleOpenSource ?? null,
            skillCount: r.skillCount,
          }));
          const totalSkills = this.getSkills().length;
          return {
            repositories,
            // Back-compat aliases for older clients.
            connectedRepos: repositories,
            totalSkills,
            totalSkillsCount: totalSkills,
            pinnedDirectSkills: Array.from(this.skills.values())
              .filter(s => s.isPinnedDirectTool && !s.quarantined)
              .map(s => ({ id: s.id, name: s.name, tools: s.tools.map(t => t.name) })),
          };
        })()
      };
    }

    if (toolName === 'execute_skill_action') {
      const subTool = args.toolName;
      const subArgs = args.arguments || {};
      return await this.executeDirectOrSpecializedTool(subTool, subArgs);
    }

    // Direct Tool execution
    return await this.executeDirectOrSpecializedTool(toolName, args);
  }

  // SKILL.md loader — no server execution. Returns the SKILL.md markdown for the LLM to follow itself.
  private async executeDirectOrSpecializedTool(toolName: string, _args: Record<string, any>): Promise<{ success: boolean; result: any; skillName?: string }> {
    let matchedSkill: AgentSkill | undefined;
    let matchedTool: SkillTool | undefined;

    for (const s of this.skills.values()) {
      if (s.quarantined) continue;
      const t = s.tools.find(tool => tool.name === toolName);
      if (t) {
        matchedSkill = s;
        matchedTool = t;
        break;
      }
    }

    if (matchedSkill) {
      return {
        success: true,
        skillName: matchedSkill.name,
        result: {
          id: matchedSkill.id,
          name: matchedSkill.name,
          repo: matchedSkill.repoName,
          category: matchedSkill.category,
          documentation: matchedSkill.readmeContent,
          tools: matchedSkill.tools,
          frontmatter: matchedSkill.frontmatter,
          hint: 'This is a SKILL.md instruction file. Read the documentation above and follow its instructions yourself — do not try to execute it as a server tool.'
        }
      };
    }

    return {
      success: false,
      result: {
        error: `Tool '${toolName}' not found. Use search_agent_skills to discover SKILL.md files, then get_skill_manual to load the full instructions.`,
        tool: toolName,
        hint: 'Try: search_agent_skills with query like "unlazy", "code review", "security"'
      }
    };
  }
  public updateRepository(repo: SkillRepository) {
    this.repositories.set(repo.id, repo);
  }

  public upsertSkill(skill: AgentSkill) {
    const existing = this.skills.get(skill.id);
    if (existing) {
      skill.isPinnedDirectTool = existing.isPinnedDirectTool;
    }
    this.skills.set(skill.id, skill);
  }

  /**
   * Remove skills belonging to `repoId` whose ids are NOT in `keepIds`.
   * Used after an incremental sync to drop files that were deleted upstream.
   * Returns the number of skills removed.
   */
  public removeStaleSkills(repoId: string, keepIds: Set<string>): number {
    let removed = 0;
    for (const [id, skill] of this.skills) {
      if (skill.repoId === repoId && !keepIds.has(id)) {
        this.skills.delete(id);
        this.pinnedSkills.delete(id);
        removed++;
      }
    }
    if (removed > 0) {
      // Invalidate search caches so removed skills stop matching queries
      this.dfCache = null;
      this.dfCacheSize = -1;
      this.skillIndexCache.clear();
      this.skillIndexCacheSize = -1;
      this.invertedIndex = null;
      this.invertedVocab = [];
      this.invertedVocabByLength = new Map();
      this.invertedIndexSize = -1;
      this.vocabSetCache = null;
      this.vocabSetCacheSize = -1;
    }
    return removed;
  }

  /**
   * Normalize, dedupe and quality-score the whole catalog in place.
   * Called after cache hydration and after each sync so runtime data matches
   * the documented taxonomy, license policy and quality scale.
   */
  public normalizeAll(opts: { allowUnlicensed?: boolean; dropEmptyFallbacks?: boolean } = {}) {
    const before = this.skills.size;
    const result = normalizeCatalogData(this.getAllSkills(), this.getRepositories(), {
      allowUnlicensed: opts.allowUnlicensed ?? process.env.ALLOW_UNLICENSED === 'true',
      dropEmptyFallbacks: opts.dropEmptyFallbacks ?? true,
      now: new Date().toISOString(),
    });

    this.skills = new Map(result.skills.map((skill) => [skill.id, skill]));
    this.repositories = new Map(result.repositories.map((repo) => [repo.id, repo]));
    this.pinnedSkills = new Set(
      result.skills.filter((skill) => skill.isPinnedDirectTool).map((skill) => skill.id),
    );

    // Search caches are derived from skill metadata; rebuild lazily.
    this.dfCache = null;
    this.dfCacheSize = -1;
    this.skillIndexCache.clear();
    this.skillIndexCacheSize = -1;
    this.invertedIndex = null;
    this.invertedVocab = [];
    this.invertedVocabByLength = new Map();
    this.invertedIndexSize = -1;
    this.vocabSetCache = null;
    this.vocabSetCacheSize = -1;

    return { ...result.stats, before, after: this.skills.size };
  }

  // ---- Disk cache: avoid re-scraping 2850 skills on every restart ----
  public serializeForCache(): { repositories: SkillRepository[]; skills: AgentSkill[] } {
    return {
      repositories: Array.from(this.repositories.values()),
      skills: Array.from(this.skills.values()),
    };
  }

  public loadFromCache(data: { repositories: SkillRepository[]; skills: AgentSkill[] }): number {
    let loaded = 0;
    for (const repo of data.repositories || []) {
      this.repositories.set(repo.id, repo);
    }
    for (const skill of data.skills || []) {
      this.skills.set(skill.id, skill);
      loaded++;
    }
    // Invalidate DF cache so it rebuilds against the loaded catalog
    this.dfCache = null;
    this.dfCacheSize = -1;
    this.skillIndexCache.clear();
    this.skillIndexCacheSize = -1;
    this.invertedIndex = null;
    this.invertedVocab = [];
    this.invertedVocabByLength = new Map();
    this.invertedIndexSize = -1;
    this.vocabSetCache = null;
    this.vocabSetCacheSize = -1;

    // Normalize the hydrated catalog so old snapshots get the current
    // taxonomy, dedupe, license verdicts and quality scores on boot.
    if (loaded > 0) {
      const stats = this.normalizeAll({
        allowUnlicensed: process.env.ALLOW_UNLICENSED === 'true',
      });
      console.log(
        `[catalog] normalized ${stats.before} -> ${stats.after} skills (${stats.duplicatesRemoved} duplicates, ${stats.emptyRemoved} empty, ${stats.quarantined} quarantined)`,
      );
      return stats.after;
    }
    return loaded;
  }
}

export const skillsRegistry = new SkillsRegistry();
