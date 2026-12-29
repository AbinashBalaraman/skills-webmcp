# Catalog trust review

## Who uses this and what should work?

A developer browses the React repository explorer; a client searches over MCP or the browser-facing WebMCP adapter. Both should discover a real catalog entry, identify its source, and deliberately read the intended manual as untrusted text. This is a documentation catalog, not an executor or an assurance that a skill is safe to run.

## What was examined

Reviewed the default branch at `5df3a17`: the React explorer and inspector, Express routes, MCP JSON-RPC resources and tools, WebMCP discovery/invoke adapter, registry/search logic, custom repository fetch, background metadata/ingest, content store and cache/snapshot reader and writer. Examined field-level metadata in the shipped gzip offline; no third-party skill was installed, run or sent anywhere.

| Priority | Local evidence | Outcome |
|---|---|---|
| 1. Catalog eligibility | Two intake paths accepted unknown/missing SPDX IDs. The old cache loader trusted saved flags. The source snapshot held 4,986 entries, including 1,021 from five sources with uncertain stored licenses. | One explicit allowlist across intake, hydration and export; old records for revoked sources and orphan entries no longer enter the served registry. Snapshot regeneration retains 3,965 entries. |
| 2. Identity and provenance | In those 3,965 entries, 479 display names appear more than once, affecting 1,132 entries. Name-based lookup silently returned the first. MCP resource lookup used the last URI segment, not the owning repository. | Exact case-sensitive IDs take priority; duplicate display/tool names do not silently select a manual. Clients can compare source paths; MCP resource reads require the canonical URI. Each manual tool response marks third-party text as untrusted. |
| 3. Shared diagnostics | Both transport paths passed raw requests/responses to one shared inspector. A retained response could carry a manual after its source was removed; request payloads and client IPs were unnecessary to see event timing. | The central log records a bounded method, event type and duration, not caller data, IP addresses or manual bodies. The UI labels these as event summaries. |

Counts are catalog records, not 3,965 independently verified real skills: two admitted records have the existing fallback marker. Last-sync dates and licenses describe stored repository metadata, not a live GitHub recheck. A network outage preserves the last-known eligibility; positive evidence of withdrawal does not.

## Primary-source checks

- [GitHub license API](https://docs.github.com/en/rest/licenses/licenses): detection of a repository license file does not inspect individual-file exceptions. Report the actual metadata rather than treating a public repository as licensed.
- [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) and [resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources): use stable tool contracts, explicit tool errors and resource URIs. Tests cover this implementation's subset, not a conformance certification.
- [WebMCP draft](https://webmachinelearning.github.io/webmcp/): browser registration and the project's custom HTTP bridge are distinct. The local HTTP flow was verified; that does not establish native browser support.

## Verification and limits

Run `npm test`, `npm run lint`, `npm run build`, then `npm run test:smoke`. The compiled server binds loopback on a free port; a local two-source fixture drives REST, MCP and WebMCP discovery, search, ambiguous selection, exact manual read, resource identity and inspector metadata. No live credential or public target is used. Eight regression tests cover policy, cache replacement, pin/skill eviction, both metadata intake paths, errors and snapshot export. The offline filter is reproducible from the original gzip.

Only source changes are supplied here: no third-party manuals were added or republished. Before distributing a new snapshot, run `npm run snapshot -- --filter-bundled` locally and review the file-level terms of sources selected for distribution. Historical Git objects and existing on-disk stores are not erased.

Next steps outside this slice: store a per-file blob revision with every served manual; separate fallback/placeholder records from real manuals; run browser-level UX/accessibility and real client interoperability checks before a public release. No specific browser or public deployment is certified.

The human explorer now requests card metadata via `GET /api/skills?view=cards` and requests exactly one manual via `GET /api/skills/manual/:id` when its Inspect button is selected. IDs, source paths, missing records, and plain-text rendering are explicit. The original full-shape REST list remains compatible for existing clients.
