# Deployment

The server is a single Node process: Express API, MCP transport, WebMCP runtime,
and the built React dashboard. The catalog is hydrated from
`data/skills-snapshot.json.gz` (or `.skills-cache.json` when present) and can be
refreshed from GitHub on a schedule.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enables static assets and fail-closed admin auth. |
| `PORT` | `3000` | HTTP port. |
| `APP_URL` | auto | Public URL used in generated links and CORS defaults. |
| `ADMIN_TOKEN` | unset | Required for mutating routes in production. |
| `GITHUB_TOKEN` | unset | Avoids GitHub API rate limits during sync. |
| `MCP_ALLOWED_ORIGINS` | `APP_URL` | Comma-separated browser origins allowed to POST to `/api/mcp`. |
| `CORS_ALLOWED_ORIGINS` | `*` | Origins allowed for public read APIs. |
| `TRUST_PROXY` | `false` | Set `true` only behind a trusted reverse proxy. |
| `RATE_LIMIT_PER_MINUTE` | `240` | Per-IP refill rate; `0` disables. |
| `RATE_LIMIT_BURST` | `80` | Per-IP bucket size. |
| `MAX_BODY_BYTES` | `1000000` | JSON body cap. |
| `ALLOW_UNLICENSED` | `false` | Allow repositories with no SPDX license (not recommended). |
| `ENABLE_ADMIN_API` | `true` | Set `false` to hide all mutating routes. |
| `ENABLE_GITHUB_INGEST` | `true` | Set `false` to freeze the catalog on a public deploy. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent`. |
| `SYNC_INTERVAL_HOURS` | `24` | Background re-scrape cadence. |

## Docker

```bash
docker build -t skills-webmcp .
docker run --rm -p 3000:3000 \
  -e NODE_ENV=production \
  -e ADMIN_TOKEN="$(openssl rand -hex 32)" \
  -e APP_URL=http://localhost:3000 \
  skills-webmcp
```

The image runs as the unprivileged `node` user, includes the catalog snapshot,
and has a `HEALTHCHECK` against `/api/health`.

## Render

`render.yaml` defines a Docker web service with a generated `ADMIN_TOKEN`,
`ENABLE_GITHUB_INGEST=false`, and a health check on `/api/health`. Set
`MCP_ALLOWED_ORIGINS` to the Render URL after the first deploy.

## Vercel / serverless

`server/app.ts` exports `createApp()` without starting a listener. Point the
serverless handler at `server/app.ts` (not `server.ts`, which is the standalone
entrypoint). Two caveats:

- In-memory MCP sessions and rate-limit buckets are per instance. Use a single
  instance, or move them to a shared store before scaling horizontally.
- The writable cache is ephemeral; the bundled snapshot is the source of truth
  on cold starts. Regenerate it with `npm run snapshot`.

## Refresh the catalog snapshot

```bash
npm run dev            # waits for the first sync, writes .skills-cache.json
npm run snapshot       # normalizes + gzips into data/skills-snapshot.json.gz
```

Commit the new snapshot so cold starts see the refreshed catalog.

## Health checks

- `GET /api/health` — process is up (use for liveness).
- `GET /api/ready` — catalog loaded, counts, sync status (use for readiness).
- `GET /api/catalog/stats` — category/repository/license distribution.
- `GET /api/version` — build metadata.
