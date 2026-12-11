# Changelog

## 2.0.0 — 2026-12-06

A conformance, security and catalog-quality release. The public tool names are
unchanged, but several wire-level behaviours are intentionally different.

### MCP

- Target **MCP 2025-11-25** (from `2024-11-05`).
- New Streamable HTTP transport on `/api/mcp`: POST requests, GET SSE streams,
  DELETE session termination, `Mcp-Session-Id`, `MCP-Protocol-Version`, Origin
  validation, protocol negotiation and paginated results.
- Notifications now return `202 Accepted` with an empty body (previously `204`).
- JSON-RPC batching is rejected (removed in MCP 2025-06-18).
- Tool definitions now include `title`, `outputSchema` and `annotations`;
  `tools/call` returns `structuredContent` plus a text block for back-compat.
- Added `resources/templates/list` (`skill://{repoId}/{skillId}`), pagination
  cursors on tools/resources/prompts, `logging/setLevel` and
  `completion/complete`.
- The legacy HTTP+SSE endpoint remains at `/api/mcp/sse` for older clients, but
  is no longer the advertised transport.

### WebMCP

- Rewrote the browser runtime against the W3C WebML CG draft (2026-12-04):
  `document.modelContext`, `registerTool(tool,{signal,exposedTo})`,
  `getTools({fromOrigins})`, `executeTool` → **JSON string**, `waitForToolsUntil`,
  `toolchange`/`toolactivated`/`toolcancel`, stale-handle rejection, secure
  context and `tools` permissions-policy checks.
- Removed the mutating "connect repository" and DOM-alias tools from the browser
  surface; WebMCP now exposes three read-only catalog tools.
- Declarative `<form toolname>` is opt-in and documented as a Chrome-only,
  non-normative extension. `navigator.modelContext` is a deprecated alias.

### Catalog

- Added a quality layer: canonical 19-category taxonomy, slug, content hash,
  word count, 0–100 quality score and deterministic dedupe.
- Strict license policy: unlicensed/copyleft repositories are marked ineligible
  and their skills are **excluded by default** (`ALLOW_UNLICENSED=true` opts in).
- Bundled snapshot regenerated: 4,986 raw entries → **3,694 served skills** from
  17 eligible repositories (289 duplicates removed, 1,003 unlicensed skills
  excluded). The snapshot is 8.3 MB gzip.
- Quarantined skills are excluded from search, resources and by-id lookups.
- Repository placeholders ("No SKILL.md found") are dropped by tag, never served
  as resources.
- Added `npm run check:human`, a dependency-free 48-check black-box audit for a
  running deployment (MCP transport, tools, resources, prompts, WebMCP, catalog,
  security).

### Security and operations

- Severity-scored prompt-injection audit (critical/high/medium/low) with a
  configurable quarantine threshold; audit metadata is stored per skill.
- Admin token guard for ingestion, pinning, mode and log clearing; fail-closed
  in production.
- SSRF-safe ingestion identifiers, 1 MB body cap, per-IP rate limiting, JSON
  404s, redacted MCP logs, security headers and ETag support.
- New `createApp()` application module, structured logger, graceful shutdown,
  `/api/ready`, `/api/catalog/stats`, `/openapi.json` and a CLI.
- Dockerfile, Render blueprint and GitHub Actions CI (typecheck, tests, build,
  smoke).
- 145 Vitest unit/integration tests across the runtime, transport, engine,
  catalog, audit, config and HTTP app.

### Breaking changes

- MCP clients must complete `initialize` and send `Mcp-Session-Id` thereafter.
- MCP notifications expect `202` (not `204`).
- WebMCP `executeTool()` resolves to a JSON string; callers must `JSON.parse`.
- Skills from repositories without a recognized permissive license are no
  longer served by default.
