# WebMCP + MCP conformance research (December 2026)

Target: upgrade `skills-webmcp` from MCP `2024-11-05` + legacy `navigator.modelContext` to **MCP
`2025-11-25`** and the **WebMCP CG draft of 4 December 2026**. All URLs accessed **2026-12-06**.
**[uncertain]** marks claims no normative source makes. Specs are normative; Chrome docs and the
WebMCP README are guidance only.
## 1. Executive summary

| Area | Repo today | Current requirement (Dec 2026) |
|---|---|---|
| MCP version | `protocolVersion: "2024-11-05"` | `2025-11-25`; batching removed `2025-06-18`, HTTP+SSE deprecated `2025-03-26` |
| Notification reply | `204 No Content` | `202 Accepted`, empty body |
| Request reply | `application/x-ndjson` (not an MCP media type) | `application/json` **or** `text/event-stream` (client MUST accept both) |
| Session | none | optional `Mcp-Session-Id`: 400 when missing, 404 when terminated |
| Version header | none | `MCP-Protocol-Version: 2025-11-25` on every post-`initialize` request; 400 if invalid |
| Origin | none | validate; invalid `Origin` → 403 |
| Paths/verbs | POST + separate `/api/mcp/sse` | one path with POST and GET; DELETE optional (405 allowed) |
| WebMCP surface | `navigator.modelContext` + `callTool()` | **`document.modelContext`**: `registerTool`/`getTools`/`executeTool`/`waitForToolsUntil` |
| Tool fields | name/description/inputSchema | + `title`, `outputSchema`, `annotations` (`readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging`) |
| Unregistration | — | no `unregisterTool()`; `AbortSignal` passed to `registerTool` |
| Result shape | `{content:[…]}` | `executeTool` resolves a **JSON string** (DOMString); content blocks are not a WebMCP concept |
| Structured output | none | MCP `outputSchema` + `structuredContent`; WebMCP `outputSchema` |
| Long-running work | none | MCP `tasks` (experimental in `2025-11-25`) |

Traps: (1) `{content:[{type:"text"}]}` from `execute()` is author payload that gets JSON-stringified —
pick one unwrap point, never double-encode. (2) MCP `inputSchema` root MUST be `type:"object"`; WebMCP
accepts any JSON Schema. (3) WebMCP names must match `[A-Za-z0-9_.-]{1,128}` and descriptions must be
non-empty. (4) Only `readOnlyHint` maps 1:1 between the annotation vocabularies. (5) The declarative
`<form>` API is Chrome-only and spec-absent (§2.7).
## 2. WebMCP — current specification

Normative: W3C Web ML CG **Draft CG Report, 4 December 2026**
<https://webmachinelearning.github.io/webmcp/>. A CG draft, not a W3C Standard.
### 2.1 API surface

```webidl
partial interface Document {
  [SecureContext, SameObject] readonly attribute ModelContext modelContext;
};
[Exposed=Window, SecureContext]
interface ModelContext : EventTarget {
  Promise<undefined> registerTool(ModelContextTool tool, optional ModelContextRegisterToolOptions options = {});
  undefined waitForToolsUntil(Promise<any> promise);
  Promise<sequence<Tool>> getTools(optional ModelContextGetToolOptions options = {});
  Promise<DOMString> executeTool(Tool tool, optional object inputObject, optional ModelContextExecuteToolOptions options = {});
  attribute EventHandler ontoolchange;
  attribute EventHandler ontoolactivated;
  attribute EventHandler ontoolcancel;
};
```

| Dictionary / interface | Members (exact names) |
|---|---|
| `ModelContextTool` | `required DOMString name`; `USVString title` (optional, exposed as `""` when absent); `required DOMString description`; `object inputSchema`; `object outputSchema`; `required ToolExecuteCallback execute`; `ToolAnnotations annotations` |
| `ToolAnnotations` | `boolean readOnlyHint = false`; `boolean untrustedContentHint = false`; `boolean consequentialHint = false`; `boolean debugging = false` |
| `ModelContextRegisterToolOptions` | `sequence<USVString> exposedTo = []`; `AbortSignal signal` |
| `ModelContextGetToolOptions` | `sequence<USVString> fromOrigins` |
| `ModelContextExecuteToolOptions` | `AbortSignal signal` |
| `ToolExecuteCallback` | `Promise<any> (object inputObject, ToolExecuteCallbackOptions options)`; options = `required AbortSignal signal` |
| `Tool` (read-only) | `name`, `title`, `description`, `inputSchema` (`object?`, null when omitted), `outputSchema`, `source` (`WindowProxy?`), `origin` (`USVString`), `annotations` (`object?`) |

`modelContext` is `[SameObject]` and `[SecureContext]`: on an insecure origin the attribute is absent
(nothing to catch). One `ModelContext` per `Document`; `Tool` objects come only from `getTools()`.
### 2.2 `registerTool(tool, options)`

```js
const ac = new AbortController();
await document.modelContext.registerTool({
  name: "get_skill_manual",                    // 1..128, [A-Za-z0-9_.-]
  title: "Get skill manual",
  description: "Returns the full SKILL.md body for one skill id or name.",
  inputSchema: { type: "object", additionalProperties: false,
    properties: { skillIdOrName: { type: "string", description: "Skill id (uuid) or exact name." } },
    required: ["skillIdOrName"] },
  outputSchema: { type: "object", properties: { name: { type: "string" }, body: { type: "string" } } },
  annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false, debugging: false },
  async execute({ skillIdOrName }, { signal }) {        // 2nd arg = abort signal
    const res = await fetch(`/api/skills/${encodeURIComponent(skillIdOrName)}`, { signal });
    return await res.json();                            // any JSON-serializable value
  }
}, { signal: ac.signal, exposedTo: ["https://agent.example"] });
ac.abort();                                             // the only way to unregister
```

Resolves `undefined`. Rejects: `InvalidStateError` (inactive document, duplicate name, name empty/>128/
illegal charset, empty description); `NotAllowedError` (no `tools` permission); `SecurityError`
(`exposedTo` entry unparsable or not potentially trustworthy); `TypeError` (IDL conversion or schema
serialization failure — `inputSchema: ""`, cycles, `toJSON()` → `undefined`); the signal's abort reason
if already aborted. Aborting the registration signal unregisters, fires `toolchange`, and does **not**
cancel an execution already inside the callback.
### 2.3 `getTools()` / `executeTool()`

```js
const tools = await document.modelContext.getTools();                     // same-origin, same tree
const more  = await document.modelContext.getTools({ fromOrigins: ["https://widget.example"] });
const tool  = tools.find(t => t.name === "get_skill_manual");
const value = JSON.parse(await document.modelContext.executeTool(tool, { skillIdOrName: "unlazy" }));
```

`getTools()` walks the caller's **traversable navigable**: own document + same-origin descendants +
descendants whose origin appears in `fromOrigins`; each frame must be allowed `tools`. Output is
**sorted ascending by `name`**, each item carrying exactly `name,title,description,inputSchema,
outputSchema,annotations,origin,source`. Rejects `InvalidStateError`, `NotAllowedError`,
`SecurityError`. `executeTool()` JSON-serializes `inputObject` (omitted ⇒ `{}`), runs in the **owner
document's** realm even cross-origin, and resolves a **`DOMString`** of the callback's return value.
Different top-level tab ⇒ `InvalidStateError` (issue #227). `NotFoundError` covers both "registration
gone" and "not exposed to you", deliberately indistinguishable.

Exceptions by cause: not found / not exposed → `NotFoundError`; input not a JSON object → `DataError`;
callback rejected or result unserializable → `OperationError`; target document unloaded → `AbortError`;
no `tools` permission → `NotAllowedError`; inactive document or wrong traversable → `InvalidStateError`;
opaque-origin tool → `NotSupportedError`; bad `exposedTo`/`fromOrigins` → `SecurityError`.

Aborting `options.signal` rejects with the signal's **reason** (`AbortError` for `controller.abort()`),
aborts the tool's own signal, and fires `toolcancel`; a later natural settlement is discarded. An
in-flight execution survives unregistration.
### 2.4 Events, permissions, origins

- `toolchange` — plain `Event`, no payload; add/remove/update, on each document the tool is exposed to;
  one event per registration (coalescing is open issue #374).
- `toolactivated` — `ToolActivatedEvent {toolName}`; execution begins, right after `execute` is invoked.
- `toolcancel` — `ToolCancelEvent {toolName}`; a pending execution is cancelled.

Listeners must re-call `getTools()`; there is no delta, no `updateTool()`, no lazy schema, no
enabled/disabled state (issues #167, #255).

- Policy-controlled feature **`tools`**, default allowlist **`self`**:
  `<iframe src="https://agent.example/" allow="tools"></iframe>`; `Permissions-Policy: tools=()`
  disables the whole subtree (recommended kill switch).
- Three gates, two-sided opt-in: (1) `allow="tools"`; (2) provider `exposedTo`; (3) consumer
  `fromOrigins`. Missing 2 or 3 ⇒ invisible / `NotFoundError`.
- `exposedTo`/`fromOrigins` entries must be potentially trustworthy (`SecurityError`); opaque origins
  (sandboxed, `data:`) cannot be executed against (`NotSupportedError`). Exposure is scoped to the frame
  tree — unrelated tabs never see the tool.
### 2.5 Best practices (guidance, not normative)

Budget: no spec limit, but every tool costs prompt tokens — ≤500 chars per description, ≤150 per parameter
description, ≤30 per name, ≤1.5K per output; prefer dynamic registration over dozens of tools. Naming:
verb-first and unambiguous (`create-event` vs `start-event-creation`), positive phrasing. Schemas: explicit
types/enums, natural-language enum values (`"express"`, not `1`), accept raw user input, `description` on
every property. Validation: "strict in code, loose in schema" — hard schema rejections stall agents, so
validate in `execute` and return actionable errors. Output schemas: use on consolidated read/search and
id-chaining tools, skip for narrow reads/mutations/navigation. Annotations: `untrustedContentHint` for UGC,
`consequentialHint` for booking/payment/deletion, `readOnlyHint` for pure reads, `debugging` for dev-only
tools. Lifecycle: register the whole surface or none; commit points must be explicit because an abort can
arrive after the action committed.
### 2.6 Declarative `<form>` API — status

**Not in the specification.** The 4 Dec 2026 draft contains only the imperative API; the README calls the
declarative counterpart an explainer that "is not part of the specification at this time"
(<https://github.com/webmachinelearning/webmcp/blob/main/declarative-api-explainer.md>). **Chrome ships and
documents it**: `<form toolname tooldescription>`, `toolparamdescription`, `toolautosubmit`,
`SubmitEvent.agentInvoked`, `SubmitEvent.respondWith()`, CSS `:tool-form-active` / `:tool-submit-active`,
plus the same `toolactivated`/`toolcancel` events
(<https://developer.chrome.com/docs/ai/webmcp/declarative-api>). Treat it as a Chrome-only progressive
enhancement, never a conformance requirement.
### 2.7 What WebMCP does *not* define

No `unregisterTool`, `updateTool`, tool versioning, `content`/`structuredContent` envelope, `isError`,
pagination, progress, tasks, cross-tab execution, or service-worker discovery in the spec (explainer only).
No `requestUserInteraction()` in the current draft — the Chrome secure-tools page still mentions it, but
that page is stale. No numeric tool-count limit.
## 3. MCP `2025-11-25`

Normative: <https://modelcontextprotocol.io/specification/2025-11-25>. JSON-RPC 2.0, **UTF-8**, exactly
one message per POST body (batching removed in `2025-06-18`).
### 3.1 Streamable HTTP

One endpoint path serving **POST and GET**; DELETE optional.

| Request | Client sends | Server answers |
|---|---|---|
| POST *request* | `Accept: application/json, text/event-stream`, one message | `Content-Type: application/json` (one object) **or** `text/event-stream` (response later on the stream) |
| POST *notification*/*response* | same Accept | `202 Accepted`, **no body**; else an HTTP error (e.g. 400) whose body MAY be a JSON-RPC error with **no `id`** |
| GET | `Accept: text/event-stream` | `text/event-stream` or `405 Method Not Allowed` |
| DELETE | `Mcp-Session-Id` | `200/204`, or `405` if unsupported |
| missing required session | — | `400 Bad Request` |
| terminated session | — | `404 Not Found` |
| invalid `Origin` (when present) | — | `403 Forbidden` (body MAY be a JSON-RPC error with no `id`) |
| invalid/unsupported `MCP-Protocol-Version` | — | `400 Bad Request` |

**There is no 406 rule in MCP** (nor 415): POST must be answered with JSON or SSE, and an unsupported GET
with 405.

- `Mcp-Session-Id` is issued on the HTTP response carrying `InitializeResult`; visible ASCII `0x21`–`0x7E`,
  globally unique, cryptographically secure; the client MUST echo it on every later request and MUST
  re-`initialize` without one after a `404`.
- `MCP-Protocol-Version: 2025-11-25` on all requests after initialization; server SHOULD assume
  `2025-03-26` when absent, MUST `400` on an invalid value.
- `Last-Event-ID` resumes a broken stream via **GET** only, replaying that one stream.

```
event: message
id: 42                      # optional, per-stream cursor, unique within the session
data: {"jsonrpc":"2.0","id":7,"result":{...}}

: keep-alive                # comment heartbeat is safe; a named event is not
```

The POST stream SHOULD be primed with an event that has an `id` and **empty `data`**; after the response
the server SHOULD terminate it, and MAY close the connection earlier (without terminating the stream)
after a `retry:` field. Each message goes on **exactly one** stream — never broadcast. Disconnect is not
cancellation. The `event:` name is not fixed by the spec; SDKs use `message` **[uncertain]** for other clients.
### 3.2 Handshake

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{
  "protocolVersion":"2025-11-25",
  "capabilities":{"roots":{"listChanged":true},"sampling":{},"elicitation":{"form":{},"url":{}}},
  "clientInfo":{"name":"skills-webmcp-ui","title":"Skills","version":"2.0.0"}}}
{"jsonrpc":"2.0","id":1,"result":{
  "protocolVersion":"2025-11-25",
  "capabilities":{"tools":{"listChanged":true},"resources":{"subscribe":true,"listChanged":true},
                  "prompts":{"listChanged":true},"logging":{},"completions":{}},
  "serverInfo":{"name":"skills-webmcp","title":"Skills WebMCP","version":"2.0.0"},
  "instructions":"Optional."}}
```

Then `{"jsonrpc":"2.0","method":"notifications/initialized"}`. `initialize` MUST be first; the server MUST
echo a supported requested version or answer with another it supports (latest); the client SHOULD
disconnect if it supports neither. Before `notifications/initialized` the server SHOULD send no requests
except `ping`/`logging`. Both sides MUST honour the negotiated version and only negotiated capabilities.
`initialize` MUST NOT be cancelled. HTTP shutdown = close the connection; there is no shutdown message.
### 3.3 Tools

```json
{"name":"get_skill_manual","title":"Get skill manual",
 "description":"Returns the full SKILL.md body for one skill.",
 "inputSchema":{"type":"object","properties":{"skillIdOrName":{"type":"string"}},"required":["skillIdOrName"]},
 "outputSchema":{"type":"object","properties":{"name":{"type":"string"},"body":{"type":"string"}}},
 "annotations":{"title":"Get skill manual","readOnlyHint":true,"destructiveHint":false,
                "idempotentHint":true,"openWorldHint":false},
 "execution":{"taskSupport":"optional"},"_meta":{}}
```

`tools/list` is paginated. `name` 1–128, case-sensitive, recommended `[A-Za-z0-9_.-]`, unique per server.
`inputSchema` **required**, valid JSON Schema, root `type:"object"`, default dialect 2020-12; no-arg tools
use `{"type":"object","additionalProperties":false}`. `outputSchema` optional, root `type:"object"` only.
Annotation defaults `readOnlyHint=false`, `destructiveHint=true`, `idempotentHint=false`,
`openWorldHint=true`; clients MUST treat them as untrusted. `execution.taskSupport` ∈ `"forbidden"`
(default) | `"optional"` | `"required"`. Optional `icons[]` (`src`, `mimeType?`, `sizes?`).

```json
{"content":[{"type":"text","text":"{\"name\":\"unlazy\",\"body\":\"# …\"}"}],
 "structuredContent":{"name":"unlazy","body":"# …"},"isError":false}
```

`structuredContent` is a JSON **object** and MUST conform when `outputSchema` exists; servers SHOULD also
serialize it into a `text` block. Tool failures go in the result with `isError:true`; protocol errors
(`-32602` unknown tool, malformed params) stay JSON-RPC errors — a `2025-11-25` clarification. Content
types: `text`, `image`, `audio`, `resource_link`, `resource`, each with optional `annotations` (`audience`,
`priority` 0–1, `lastModified`). Emit `notifications/tools/list_changed` when the list changes.
### 3.4 Resources, prompts, completion, logging, pagination

`resources/list` → `{resources:[uri,name,title,description,mimeType,annotations,icons]}`;
`resources/read` → `{contents:[{uri,mimeType,text|blob}]}`; `resources/subscribe` +
`notifications/resources/updated`; `resources/templates/list` →
`{resourceTemplates:[{uriTemplate,name,title?,description?,mimeType?}]}` (RFC 6570 `uriTemplate`).
`prompts/list` / `prompts/get`
(`{name,arguments:{…}}`) → `{description?,messages:[{role,content}]}`. `completion/complete` with
`ref:{type:"ref/prompt",name}` or `{type:"ref/resource",uri}` plus `argument:{name,value}` →
`{completion:{values:[…],total?,hasMore?}}` (needs `completions`). `logging/setLevel` +
`notifications/message {level,logger?,data}` with syslog levels
`debug|info|notice|warning|error|critical|alert|emergency` (needs `logging`). Pagination: opaque `cursor`
in, `nextCursor` out, server-chosen page size, cursors not persisted across sessions, invalid cursor →
`-32602`; applies to `tools/list`, `resources/list`, `resources/templates/list`, `prompts/list`.
### 3.5 Tasks (experimental), cancellation, progress

Tasks: declare `capabilities.tasks = {list:{},cancel:{},requests:{tools:{call:{}}}}` and opt in per tool
via `execution.taskSupport`; a task-augmented call adds `params.task = {"ttl":60000}` and returns a
`CreateTaskResult` — `{task:{taskId,status,statusMessage?,createdAt,lastUpdatedAt,ttl?,pollInterval?}}` —
instead of the result. Then `tasks/get`, `tasks/result` (blocks until terminal), `tasks/cancel` (replaces
`notifications/cancelled` for tasks), optional `notifications/tasks/status`. Statuses
`working|input_required|completed|failed|cancelled`. Task on a `forbidden` tool, or no task on a
`required` tool, → `-32601`.

```json
{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"123","reason":"user"}}
{"jsonrpc":"2.0","method":"notifications/progress","params":{"progressToken":"abc","progress":50,"total":100,"message":"…"}}
```

Progress is opt-in via `_meta.progressToken` (string or integer, unique per active request); `progress`
MUST increase monotonically. Cancellation MUST reference an in-flight request issued in the same direction,
MUST NOT target `initialize`, and receivers SHOULD stop and not reply. Races are expected.
### 3.6 Removed / deprecated (what the repo still does)

- JSON-RPC batching — **removed** `2025-06-18` (changelog #1).
- HTTP+SSE (`GET /sse` + `POST /messages`) — **replaced** `2025-03-26`, back-compat only (changelog #2).
- optional `MCP-Protocol-Version` — required since `2025-06-18` (#8); lifecycle "Operation" SHOULD → MUST (#9).
- `204` for notifications — never valid; use `202` (transports §Sending Messages).

Hosting `/api/mcp/sse` alongside is permitted, but it is not the primary transport and not what
`2025-11-25` clients probe.
## 4. WebMCP ↔ MCP mapping

| Concept | WebMCP | MCP `2025-11-25` | Bridge rule |
|---|---|---|---|
| Id | `name` 1–128 `[A-Za-z0-9_.-]` | `name` 1–128, same recommended charset, unique | 1:1 after sanitizing; keep a slug↔uuid map |
| Display | `title` (may be `""`) | `title` → `annotations.title` → `name` | 1:1; omit rather than send `""` |
| Description | required, non-empty | optional | synthesize from SKILL.md, truncate ~500 chars |
| Input schema | any JSON Schema object, optional | **required**, root `type:"object"` | wrap non-object schemas; default `{type:"object",additionalProperties:false}` |
| Output schema | any JSON Schema object, optional | optional, root `type:"object"` | pass through only when root is an object |
| Result | JSON string of the return value | `content[]` + optional `structuredContent` | object + `outputSchema` ⇒ fill `structuredContent`; always add a `text` block |
| Errors | throw ⇒ `OperationError`, no detail | `isError:true` + text; `-32602` unknown tool | catch in the wrapper, return `isError` so models self-correct |
| Change | `toolchange` + `getTools()` | `notifications/tools/list_changed` | one registry event fans out to both |
| Discovery | `getTools({fromOrigins})` | `tools/list` + `nextCursor` | paginate MCP ~50–100; WebMCP gets all |
| Invoke | `executeTool(tool,args,{signal})` | `tools/call` | one execution core; abort maps both ways |
| Cancel | `AbortSignal`, `toolcancel` | `notifications/cancelled`, `tasks/cancel` | client abort ⇒ abort controller keyed by JSON-RPC id |
| Progress | none | `notifications/progress` | SSE only; degrade silently for WebMCP |
| Trust hints | `readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging` | `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` | only `readOnlyHint` is 1:1; `consequentialHint`→`destructiveHint` is lossy; rest in `_meta["io.webmcp/annotations"]` |
| Origin | `origin`, `source` | none | `_meta["io.webmcp/origin"]`, also for audit |

The directions are asymmetric: an MCP tool surfaced as a WebMCP tool must run in-page (no server-side
auth), and a WebMCP tool surfaced over MCP loses `origin`/`source` and `consequentialHint` semantics unless
encoded in `_meta`.
## 5. Conformance checklist
### WebMCP (W3C CG draft, 2026-12-04)

1. **W1 (MUST)** Expose `document.modelContext` (not `navigator.modelContext`), only in secure contexts; feature-detect with `'modelContext' in document`. — [#document-extension](https://webmachinelearning.github.io/webmcp/#document-extension)
2. **W2 (MUST)** `registerTool` resolves `undefined` and rejects `InvalidStateError` for duplicate/empty/oversized/illegal names, empty description, or an inactive document. — [#dom-modelcontext-registertool](https://webmachinelearning.github.io/webmcp/#dom-modelcontext-registertool)
3. **W3 (MUST)** Names match `^[A-Za-z0-9_.-]{1,128}$` and descriptions are non-empty after sanitization. — [#model-context-tool](https://webmachinelearning.github.io/webmcp/#model-context-tool)
4. **W4 (MUST)** `inputSchema`/`outputSchema` are JSON-Schema objects; omission yields `null` on `Tool`; a non-object throws `TypeError`. — [#model-context-tool](https://webmachinelearning.github.io/webmcp/#model-context-tool)
5. **W5 (MUST)** Unregistration uses the `registerTool` `AbortSignal`; no `unregisterTool` call exists. — [#dom-modelcontext-registertool](https://webmachinelearning.github.io/webmcp/#dom-modelcontext-registertool)
6. **W6 (MUST)** Aborting the registration signal does not cancel an in-flight execution; only `executeTool`'s signal does. — [#unregistration-execution-race](https://webmachinelearning.github.io/webmcp/#unregistration-execution-race)
7. **W7 (MUST)** `getTools()` returns `Tool[]` sorted by `name`, each with exactly `name,title,description,inputSchema,outputSchema,annotations,origin,source`; without `fromOrigins` only same-origin, same-traversable tools. — [#dom-modelcontext-gettools](https://webmachinelearning.github.io/webmcp/#dom-modelcontext-gettools)
8. **W8 (MUST)** `executeTool(tool,input,{signal})` resolves a **DOMString** (JSON text) that callers `JSON.parse`; omitted input ⇒ `{}`; non-object argument `TypeError`; unparsable body `DataError`. — [#dom-modelcontext-executetool](https://webmachinelearning.github.io/webmcp/#dom-modelcontext-executetool)
9. **W9 (MUST)** A stale `Tool`, or one the caller is not exposed to, rejects `NotFoundError` (indistinguishably). — [#unregistration-execution-race](https://webmachinelearning.github.io/webmcp/#unregistration-execution-race)
10. **W10 (MUST)** Observable error set is exactly `NotFoundError, DataError, OperationError, AbortError, NotAllowedError, InvalidStateError, NotSupportedError, SecurityError`; no stack traces or provider messages cross origins. — [#tool-execution-error](https://webmachinelearning.github.io/webmcp/#tool-execution-error)
11. **W11 (MUST)** Aborting `executeTool` rejects with the abort reason, aborts the tool's `options.signal`, and fires `toolcancel` with `toolName`. — [#dom-modelcontextexecutetool](https://webmachinelearning.github.io/webmcp/#dom-modelcontextexecutetool)
12. **W12 (MUST)** Register/unregister fires `toolchange` on every document the tool is exposed to and allowed `tools`; listeners re-read `getTools()` (no payload). — [#events](https://webmachinelearning.github.io/webmcp/#events)
13. **W13 (MUST)** Cross-origin execution requires all three of `allow="tools"`, `exposedTo`, `fromOrigins`; `exposedTo`/`fromOrigins` entries are secure origins or `SecurityError`. — [#security-privacy](https://webmachinelearning.github.io/webmcp/#security-privacy)
14. **W14 (SHOULD)** Ship `Permissions-Policy: tools=(self …)` so the feature is disableable per deployment; `tools=()` kills the subtree. — [#permissions-policy](https://webmachinelearning.github.io/webmcp/#permissions-policy)
15. **W15 (SHOULD)** Async registration calls `waitForToolsUntil(promise)` before page agents read tools (Chrome caps the wait at 10 s). — [#dom-modelcontext-waitfortoolsuntil](https://webmachinelearning.github.io/webmcp/#dom-modelcontext-waitfortoolsuntil)
16. **W16 (SHOULD)** Hints are honest: `readOnlyHint` on reads, `untrustedContentHint` on scraped text, `consequentialHint` never true for this read-only server. — [secure-tools](https://developer.chrome.com/docs/ai/webmcp/secure-tools)
17. **W17 (SHOULD)** Descriptions ≤500 chars, parameter descriptions ≤150, names ≤30, outputs ≤1.5K. — [best-practices](https://developer.chrome.com/docs/ai/webmcp/best-practices)
18. **W18 (MUST NOT)** Depend on the declarative `<form toolname …>` API for conformance; it is not in the spec. — [README](https://github.com/webmachinelearning/webmcp#future-exploration-declarative-api)
### MCP `2025-11-25`

19. **M1 (MUST)** One MCP endpoint path serves POST and GET (DELETE optional). — [transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
20. **M2 (MUST)** POST requests send `Accept: application/json, text/event-stream`; a *request* is answered `application/json` or `text/event-stream`; a *notification*/*response* gets `202 Accepted` with no body — never 204. — [transports#sending-messages-to-the-server](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#sending-messages-to-the-server)
21. **M3 (MUST)** GET returns `text/event-stream` or `405`; never JSON. DELETE terminates the session or answers `405`. — [transports#listening-for-messages-from-the-server](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#listening-for-messages-from-the-server)
22. **M4 (MUST)** If sessions are used: `Mcp-Session-Id` on the `InitializeResult` response, visible ASCII (0x21–0x7E), echoed by the client; missing → `400`; terminated → `404`, then re-initialize. — [transports#session-management](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#session-management)
23. **M5 (MUST)** Every post-`initialize` request carries `MCP-Protocol-Version: 2025-11-25`; invalid/unsupported → `400`; absent → assume `2025-03-26`. — [transports#protocol-version-header](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#protocol-version-header)
24. **M6 (MUST)** `Origin` is validated; a present-but-invalid value → `403` (body MAY be a JSON-RPC error with no `id`). — [transports#security-warning](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#security-warning)
25. **M7 (MUST NOT)** Respond `406` or `415`; MCP defines neither. — [transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
26. **M8 (MUST)** `initialize` is first; the server echoes a supported requested version or returns its latest; the client then sends `notifications/initialized`. — [lifecycle#initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle#initialization)
27. **M9 (MUST NOT)** The server sends requests other than `ping`/`logging` before `notifications/initialized`. — [lifecycle#initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle#initialization)
28. **M10 (MUST)** `tools` capability is declared, with `listChanged` when the list can change. — [tools#capabilities](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#capabilities)
29. **M11 (MUST)** Every `inputSchema` is valid JSON Schema with root `type:"object"`; no-arg tools use `{type:"object",additionalProperties:false}`. — [tools#tool](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#tool)
30. **M12 (MUST)** With `outputSchema`: root `type:"object"`, and `structuredContent` conforms to it. — [tools#output-schema](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#output-schema)
31. **M13 (SHOULD)** Structured results are duplicated as a serialized-JSON `text` block. — [tools#structured-content](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content)
32. **M14 (MUST)** Tool failures return `isError:true` results, not JSON-RPC errors; unknown tool/malformed params stay JSON-RPC errors (`-32602`). — [tools#error-handling](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling)
33. **M15 (MUST)** Clients treat annotations as untrusted; server defaults are `readOnlyHint=false`, `destructiveHint=true`, `idempotentHint=false`, `openWorldHint=true`. — [tools#tool](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#tool)
34. **M16 (SHOULD)** `notifications/tools/list_changed` fires whenever the list changes. — [tools#list-changed-notification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#list-changed-notification)
35. **M17 (MUST)** `tools/list`, `resources/list`, `resources/templates/list`, `prompts/list` take `cursor` and return `nextCursor`; cursors are opaque; invalid → `-32602`. — [pagination](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination)
36. **M18 (MUST)** Resource templates use RFC 6570 `uriTemplate`; resources carry `uri` + `name` and optional `mimeType`/`annotations`. — [resources#resource-templates](https://modelcontextprotocol.io/specification/2025-11-25/server/resources#resource-templates)
37. **M19 (MUST)** `logging` gates `logging/setLevel` + `notifications/message` (syslog levels); `completions` gates `completion/complete` with a `ref/prompt` or `ref/resource`. — [logging](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/logging) · [completion](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/completion)
38. **M20 (MUST NOT)** Send JSON-RPC batches; each POST body is exactly one message. — [2025-06-18 changelog](https://modelcontextprotocol.io/specification/2025-06-18/changelog)
39. **M21 (MUST)** SSE event ids are per-stream and unique within the session; resume only via GET + `Last-Event-ID`; never replay across streams; never broadcast a message. — [transports#resumability-and-redelivery](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#resumability-and-redelivery)
40. **M22 (SHOULD)** A POST-initiated SSE stream is primed with an `id` and empty `data`, and terminated after the response. — [transports#sending-messages-to-the-server](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#sending-messages-to-the-server)
41. **M23 (MUST)** Cancellation is `notifications/cancelled` (not a disconnect); it never targets `initialize`; tasks use `tasks/cancel`. — [cancellation](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)
42. **M24 (MUST)** `notifications/progress` reuses the request's `_meta.progressToken` and `progress` strictly increases. — [progress](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/progress)
43. **M25 (MUST)** Tasks only when `capabilities.tasks.requests.tools.call` is declared and `execution.taskSupport` permits; otherwise `-32601`; `tasks/get`/`tasks/result`/`tasks/cancel` follow the `CreateTaskResult` shape and five statuses. — [tasks](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks)
44. **M26 (MUST)** If authorization is used: `401` + `WWW-Authenticate: Bearer resource_metadata="…"`, and `403` + `error="insufficient_scope"`. — [authorization#error-handling](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization#error-handling)
45. **M27 (MUST)** Payloads are UTF-8 JSON; ids are echoed exactly (string, number, or null preserved). — [transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
46. **M28 (SHOULD)** Legacy HTTP+SSE, if served, is served only alongside the new endpoint and marked deprecated. — [transports#backwards-compatibility](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#backwards-compatibility)
## 6. Pitfalls and implementation notes (Node / Express)

**Transport.** (1) `204` for notifications is wrong — use `202`, no `Content-Type` on the empty body.
(2) Drop `application/x-ndjson`: NDJSON lines are not MCP; answer `application/json` synchronously or open
a real SSE stream. (3) `express.json()` parses JSON **arrays** — reject non-object bodies with `-32600`.
(4) Malformed JSON needs HTTP 400 + `-32700` with `id:null`; the repo's `\"`-unescaping "repair"
middleware turns client bugs into silent corruption — keep it off `/api/mcp`. (5) Validate
`MCP-Protocol-Version` on every request, not just at initialize. (6) Sessions: `crypto.randomUUID()`,
`Map<id,{created,lastSeen,origin}>`, TTL sweep, `404` (not 410/400) after expiry; stateless with no session
header is simpler and fully compliant for a public read-only catalogue. (7) `DELETE` must actually free the
session; `405` only if you never issue ids. (8) Origin: allow an **absent** header (curl,
server-to-server), `403` only on a present-but-unlisted value, compare exact origins (never `startsWith`),
bind `127.0.0.1` locally.

**SSE.** (9) `res.flushHeaders()`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`,
`Connection: keep-alive`, and disable `compression()` on the MCP path (gzip buffers SSE forever).
(10) Heartbeat with `: ping\n\n`, not `event: ping` — an unknown named event forces clients to decide
whether it is a message. (11) `req.on('close')` also fires on normal completion; guard with a `finished` flag
or you abort successful calls. An SSE disconnect is **not** MCP cancellation — keep running until
`notifications/cancelled`, then abort that id's controller. (12) Node's `server.requestTimeout` (300 s) and
proxy idle timeouts kill long GET streams: `res.socket.setTimeout(0)`, align proxy timeouts.

**CORS.** (13) Expose `Mcp-Session-Id, MCP-Protocol-Version`; allow `content-type, mcp-session-id,
mcp-protocol-version, last-event-id, authorization`. (14) `Allow-Origin: *` cannot be combined with
credentials or a wildcard `Allow-Headers` under credentials; echo the exact origin plus
`Allow-Credentials: true` if cookies appear.

**WebMCP polyfill.** (15) ES module; install only when `!('modelContext' in document)` — never shadow native
support (Chrome 149+ origin trial, Edge 150). (16) `executeTool` must resolve `JSON.stringify(result)`;
wrapping in `{content:[…]}` breaks the contract. (17) `AbortSignal` is mandatory: `registerTool(...,{signal})`
removes on abort and fires `toolchange`; `executeTool(...,{signal})` rejects with `signal.reason` and aborts
the tool's signal. (18) `getTools()` must sort by `name` and include `origin`/`source`. (19) When embedded
cross-origin, document both `allow="tools"` and `exposedTo`; with one gate missing, `getTools()` legitimately
returns nothing and looks like a bug. (20) No `navigator.modelContext` shim; if demos must survive, alias
*inside* the polyfill and delete it next major. (21) `title` may be `""`; omit it when bridging to MCP.

**Schema bridging.** (22) Sanitize and de-duplicate SKILL.md names — duplicate WebMCP names throw
`InvalidStateError`, duplicate MCP names violate the spec. (23) Pin
`$schema: "https://json-schema.org/draft/2020-12/schema"` (MCP defaults to 2020-12 when absent) and drop
annotation-only keywords such as `format` if validating strictly. (24) SKILL.md bodies are untrusted:
`untrustedContentHint: true`, and never echo them as tool *descriptions* (tool poisoning, spec §6.3.1).
## 7. References (accessed 2026-12-06)

**WebMCP** — 1. spec, CG Draft 4 Dec 2026 <https://webmachinelearning.github.io/webmcp/> · 2. repo <https://github.com/webmachinelearning/webmcp> · 3. README <https://raw.githubusercontent.com/webmachinelearning/webmcp/main/README.md> · 4. declarative explainer <https://github.com/webmachinelearning/webmcp/blob/main/declarative-api-explainer.md> · 5. implementation status <https://github.com/webmachinelearning/webmcp/blob/main/implementation-status.md> · 6. Chrome overview <https://developer.chrome.com/docs/ai/webmcp> · 7. imperative API <https://developer.chrome.com/docs/ai/webmcp/imperative-api> · 8. declarative API <https://developer.chrome.com/docs/ai/webmcp/declarative-api> · 9. best practices <https://developer.chrome.com/docs/ai/webmcp/best-practices> · 10. secure tools <https://developer.chrome.com/docs/ai/webmcp/secure-tools> · 11. origin trial <https://developer.chrome.com/blog/ai-webmcp-origin-trial>

**MCP** — 12. spec `2025-11-25` <https://modelcontextprotocol.io/specification/2025-11-25> · 13. transports <https://modelcontextprotocol.io/specification/2025-11-25/basic/transports> · 14. lifecycle <https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle> · 15. tools <https://modelcontextprotocol.io/specification/2025-11-25/server/tools> · 16. resources <https://modelcontextprotocol.io/specification/2025-11-25/server/resources> · 17. prompts <https://modelcontextprotocol.io/specification/2025-11-25/server/prompts> · 18. pagination <https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination> · 19. logging <https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/logging> · 20. completion <https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/completion> · 21. tasks <https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/tasks> · 22. cancellation <https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation> · 23. progress <https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/progress> · 24. authorization <https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization> · 25. schema <https://modelcontextprotocol.io/specification/2025-11-25/schema> · 26. changes `2025-11-25` <https://modelcontextprotocol.io/specification/2025-11-25/changelog> · 27. changes `2025-06-18` <https://modelcontextprotocol.io/specification/2025-06-18/changelog> · 28. changes `2025-03-26` <https://modelcontextprotocol.io/specification/2025-03-26/changelog> · 29. JSON-RPC 2.0 <https://www.jsonrpc.org/specification> · 30. JSON Schema 2020-12 <https://json-schema.org/draft/2020-12>
