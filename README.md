# SkillsWebMCP

**A spec-current bridge between the open agent-skill ecosystem and both MCP and WebMCP.**

SkillsWebMCP indexes `SKILL.md` instruction files from license-audited GitHub
repositories and exposes them to agents through two standards at once:

- **MCP `2025-11-25`** — Streamable HTTP JSON-RPC for Claude, Cursor, VS Code,
  Windsurf, Gemini CLI and custom agents.
- **WebMCP** (W3C Web Machine Learning CG draft, 2026) — `document.modelContext`
  for browser agents, extensions and in-page assistants.

A skill is markdown. The server never executes it: an agent searches, loads the
1–2 best matches, reads the instructions, and follows them itself.

**Bundled catalog:** 3,694 skills from 17 license-eligible repositories (22 are
connected; 5 are excluded because they have no SPDX license). Categories are a
fixed 19-item taxonomy, not raw folder names.

---

## Why this exists

Agent skills are exploding, but discovery is fragmented: thousands of repos,
inconsistent frontmatter, no search, no license signal, and no safe way for a
browser agent to call a site's tools. Backend MCP servers don't help an agent
that is already inside a page, and DOM scraping is brittle.

SkillsWebMCP is the missing registry + bridge:

| Problem | What this project does |
| --- | --- |
| Thousands of skills across 20+ repos | One searchable catalog with stable ids, categories, license evidence and quality scores |
| Unknown license / supply chain | SPDX allowlist, strict by default, plus per-repo license evidence |
| Prompt injection in skill text | Severity-scored audit; high/critical files are quarantined before serving |
| Duplicate content across repos | Content-hash dedupe with deterministic survivor selection |
| Browser agents can't use MCP | A spec-faithful `document.modelContext` runtime served as one script |
| MCP clients need the latest transport | Streamable HTTP with sessions, SSE, Origin checks and protocol negotiation |

---

## Architecture

```text
                    ┌──────────────────────────────────────────────┐
   MCP clients      │  POST/GET/DELETE /api/mcp                    │
   Claude · Cursor  │  MCP 2025-11-25 Streamable HTTP               │
   VS Code · CLI    │  sessions · SSE · Origin guard · pagination   │
                    └──────────────────┬───────────────────────────┘
                                       │
                    ┌──────────────────▼───────────────────────────┐
   Browser agents   │  MCP engine (JSON-RPC 2.0)                    │
   document.        │  tools · resources · prompts · completion     │
   modelContext     └──────────────────┬───────────────────────────┘
                    ┌──────────────────▼───────────────────────────┐
                    │  Catalog: search index · dedupe · quality     │
                    │  license policy · prompt-injection audit      │
                    └──────────────────┬───────────────────────────┘
                    ┌──────────────────▼───────────────────────────┐
                    │  Sync: GitHub scraper → content store         │
                    │  SHA-incremental · snapshot hydration         │
                    └──────────────────────────────────────────────┘
```

---

## Quick start

```bash
git clone https://github.com/AbinashBalaraman/skills-webmcp.git
cd skills-webmcp
npm install
cp .env.example .env
npm run dev
```

Open <http://localhost:3000>. The first start hydrates the bundled catalog
snapshot; with an empty cache it scrapes GitHub and writes `.skills-cache.json`.

### Docker

```bash
docker build -t skills-webmcp .
docker run --rm -p 3000:3000 \
  -e NODE_ENV=production \
  -e ADMIN_TOKEN="$(openssl rand -hex 32)" \
  skills-webmcp
```

### CLI

```bash
npm run build
npx skills-webmcp serve
npx skills-webmcp doctor
npx skills-webmcp search "docker"
npx skills-webmcp skill <skill-id>
```

---

## Connect an MCP client

The MCP endpoint is a single URL: `http://localhost:3000/api/mcp`.

**Claude Desktop / Cursor / VS Code / Windsurf** — use the Streamable HTTP
transport. Ready-made snippets:

```bash
curl -s http://localhost:3000/api/mcp/configs | jq
```

Minimal client example:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const transport = new StreamableHTTPClientTransport(new URL('http://localhost:3000/api/mcp'));
const client = new Client({ name: 'my-agent', version: '1.0.0' }, { capabilities: {} });
await client.connect(transport);

const tools = await client.listTools();
const result = await client.callTool({
  name: 'search_agent_skills',
  arguments: { query: 'docker' },
});
```

The legacy HTTP+SSE endpoint (`/api/mcp/sse`) is kept for older clients but is
not advertised as the primary transport.

### MCP tools

| Tool | Purpose |
| --- | --- |
| `search_agent_skills` | Search by keyword/category; returns ids, descriptions, tags, quality scores |
| `get_skill_manual` | Load the full `SKILL.md` markdown for one skill |
| `list_active_skills` | List repositories, licenses and coverage |

Resources are available too: `resources/list`, `resources/templates/list`
(`skill://{repoId}/{skillId}`) and `resources/read`.

---

## Use it from a browser (WebMCP)

```html
<script src="http://localhost:3000/api/webmcp/script"></script>
<script>
  const tools = await document.modelContext.getTools();
  const search = tools.find((tool) => tool.name === 'search_skills');

  // executeTool resolves to a JSON string, per the WebMCP draft.
  const json = await document.modelContext.executeTool(search, { keyword: 'three.js' });
  const result = JSON.parse(json);
</script>
```

The runtime implements `registerTool(tool, { signal, exposedTo })`,
`getTools({ fromOrigins })`, `executeTool(tool, args, { signal })`,
`waitForToolsUntil(promise)`, `toolchange`/`toolactivated`/`toolcancel`, stale
handle rejection, secure-context and `tools` permissions-policy checks, and the
spec's error names. `navigator.modelContext` is a deprecated alias. Declarative
`<form toolname>` tools are an opt-in Chrome-only extension, not part of the
spec.

See [docs/WEBMCP-CONFORMANCE.md](docs/WEBMCP-CONFORMANCE.md).

---

## HTTP API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness |
| `GET` | `/api/ready` | Readiness + catalog counts |
| `GET` | `/api/catalog/stats` | Category, repository and license distribution |
| `POST` | `/api/mcp` | MCP Streamable HTTP |
| `GET` | `/api/mcp/sse` | Legacy SSE transport |
| `GET` | `/api/mcp/configs` | Client configuration snippets |
| `GET` | `/api/skills?search=&category=&page=&limit=` | Paginated catalog |
| `GET` | `/api/skills/:id` | Skill metadata |
| `GET` | `/api/skills/:id/raw` | `SKILL.md` with ETag |
| `POST` | `/api/webmcp/invoke` | HTTP invocation of a WebMCP tool |
| `GET` | `/api/webmcp/intro` | Self-discovery spec |
| `GET` | `/api/webmcp/script` | Browser runtime |
| `GET` | `/llms.txt` | LLM-oriented usage guide |
| `GET` | `/openapi.json` | OpenAPI 3.1 |
| `POST` | `/api/skills/fetch-repo` | Admin: ingest a repository |
| `POST` | `/api/skills/toggle-pin` | Admin: pin a skill |

Mutating routes require `Authorization: Bearer $ADMIN_TOKEN` in production.
See [docs/SECURITY.md](docs/SECURITY.md).

---

## Catalog pipeline

1. **Discover** repositories and verify an SPDX license against a strict
   allowlist (`ALLOW_UNLICENSED=false` by default).
2. **Scrape** `SKILL.md` files from `raw.githubusercontent.com`, incrementally by
   blob SHA; unchanged files skip re-download.
3. **Audit** every file for prompt injection, exfiltration, destructive
   commands, hidden content, obfuscation and credential harvesting. Verdict =
   severity + 0–100 score; high/critical is quarantined.
4. **Normalize** category (a fixed taxonomy, not folder names), slug, word
   count, content hash, license and quality score.
5. **Deduplicate** by content hash and by name+description, preferring official
   repositories, higher quality and longer content. Pinned skills are never
   dropped.
6. **Serve** through a BM25-style search index with typo tolerance, synonyms,
   acronyms and per-repo diversification.

The bundled gzip snapshot makes cold starts instant. Refresh it with
`npm run snapshot`.

More: [docs/CATALOG.md](docs/CATALOG.md).

---

## Configuration

Copy `.env.example` to `.env`. The most important variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ADMIN_TOKEN` | unset | Required for writes in production |
| `GITHUB_TOKEN` | unset | Raises GitHub API limits during sync |
| `MCP_ALLOWED_ORIGINS` | `APP_URL` | Browser origins allowed to POST to `/api/mcp` |
| `ALLOW_UNLICENSED` | `false` | Allow repos without SPDX metadata |
| `ENABLE_GITHUB_INGEST` | `true` | Set `false` to freeze a public catalog |
| `RATE_LIMIT_PER_MINUTE` | `240` | Per-IP refill rate (`0` disables) |
| `LOG_LEVEL` | `info` | Structured JSON logs |

Full table: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Development

```bash
npm run dev        # Express + Vite, hot reload
npm run typecheck  # tsc --noEmit
npm test           # Vitest unit + integration tests
npm run check:human # black-box audit of a running instance (APP_URL=...)
npm run build      # Vite client + bundled Express server
npm start          # run dist/server.cjs
```

CI: the GitHub Actions template is `docs/ci/github-actions.yml`. Copy it to
`.github/workflows/ci.yml` and push with a token that has the `workflow` scope
(`gh auth refresh -s workflow`). It typechecks, runs the 145 tests, builds and
smoke-tests the bundled server.

Project layout:

```text
server.ts                 Entrypoint (starts the server)
server/app.ts             createApp(): middleware + all routes
server/config.ts          Env schema + redacted config
server/mcp-server.ts      MCP 2025-11-25 JSON-RPC engine
server/mcp/               Streamable HTTP transport + session store
server/webmcp/            WebMCP browser runtime + schema validation
server/catalog/           License policy + normalization/dedupe/quality
server/skills-registry.ts Catalog, search index, tool dispatch
server/github-scraper.ts  License audit + SHA-incremental scraping
server/skill-security-auditor.ts  Severity-scored content audit
src/                      React dashboard
tests/                    Vitest + supertest
docs/                     Research, security, deployment, conformance
```

Research that drove the upgrade: [docs/RESEARCH-2026.md](docs/RESEARCH-2026.md).

---

## Limits and roadmap

- In-memory MCP sessions and rate-limit buckets are per instance; move them to a
  shared store before horizontal scaling.
- No OAuth on the MCP endpoint (loopback/local use, or put it behind your own
  gateway).
- Cross-origin WebMCP propagation is implemented as spec-shaped metadata
  (`exposedTo` / `fromOrigins`); real cross-frame propagation needs the browser's
  native implementation.
- Task-augmented MCP calls (`tasks/*`, experimental in 2025-11-25) are not
  implemented.

## License

[MIT](LICENSE) © Abinash Balaraman
