# Security model

SkillsWebMCP serves untrusted markdown to agents. The design principle is:
**never execute skill content, screen it before it is served, and make every
mutating surface explicit.**

## Threat model

| Threat | Surface | Control |
| --- | --- | --- |
| Prompt injection inside a `SKILL.md` | Catalog ingestion, `get_skill_manual` | Pattern audit with severity + score; high/critical files are quarantined before they enter the registry. Skills are returned as markdown instructions only. |
| Malicious repository added by a visitor | `POST /api/skills/fetch-repo` | Admin-only (bearer token or loopback in dev). Owner/repo/branch validated. Ingestion can be disabled with `ENABLE_GITHUB_INGEST=false`. SSRF is limited to `api.github.com` and `raw.githubusercontent.com`. |
| License / supply-chain violation | Scraper and catalog normalizer | SPDX allowlist. Unlicensed/copyleft repositories are marked ineligible and their skills are excluded unless `ALLOW_UNLICENSED=true` is set deliberately. |
| Data exfiltration through tool arguments | MCP / WebMCP calls | The server has no outbound network tool. Logs redact tokens, secrets, passwords, API keys and cookies. |
| DNS rebinding / cross-site MCP calls | `POST /api/mcp` | Origin allowlist (`MCP_ALLOWED_ORIGINS`), session IDs, no wildcard CORS on the MCP transport. |
| Abuse / scraping | Public API | Per-IP token bucket (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_BURST`), 1 MB body cap by default. |
| Admin takeover | Mutating routes | `ADMIN_TOKEN` is required in production. Without it, writes are refused in production (fail closed) and only allowed from loopback in development. |
| Content tampering | Served SKILL.md | `contentHash` in catalog metadata + `ETag` on `/api/skills/:id/raw`. |
| UI injection | Dashboard | React escapes rendered text. Never use `dangerouslySetInnerHTML` for skill content. |

## What the server does *not* do

- It does not run skill code, shell commands, or tool handlers from a `SKILL.md`.
- It does not forward the caller's credentials to GitHub.
- It does not store user prompts. The in-memory MCP log keeps metadata, and
  payloads are redacted by default (`?full=1` requires the admin token).
- It does not claim the prompt-injection auditor is a sandbox. It is one layer;
  agents must still treat skill text as untrusted instructions.

## Configuration checklist for production

```bash
NODE_ENV=production
ADMIN_TOKEN=<32+ random bytes>        # required for writes
MCP_ALLOWED_ORIGINS=https://your-app.example
CORS_ALLOWED_ORIGINS=https://your-app.example
ENABLE_GITHUB_INGEST=false            # unless you need live ingestion
ALLOW_UNLICENSED=false
RATE_LIMIT_PER_MINUTE=120
```

Run behind TLS. Terminate at a reverse proxy and set `TRUST_PROXY=true` only
when the proxy is trusted, otherwise rate limiting can be spoofed via
`X-Forwarded-For`.

## Auditing a release

```bash
npm run typecheck
npm test
npm run build
curl -fsS http://localhost:3000/api/ready | jq
curl -fsS http://localhost:3000/api/catalog/stats | jq
```

## Reporting a vulnerability

Open a private security advisory on the repository, or email the maintainer
listed in `package.json`. Please do not open a public issue for an unpatched
vulnerability.
