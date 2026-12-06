# WebMCP conformance

Target: W3C Web Machine Learning CG draft **2026-12-04** (`https://webmachinelearning.github.io/webmcp/`).
Checklist IDs (`W1`–`W24`) come from `docs/RESEARCH-2026.md` §5.

Runtime: `server/webmcp/runtime.ts` · Input validation: `server/webmcp/validate.ts` ·
Tests: `tests/webmcp-runtime.test.ts`.

## Requirement → implementation → test

| ID | Requirement | Implementation | Test |
|---|---|---|---|
| W1 | `document.modelContext` is the API | `installWebMcpRuntime` defines it non-enumerably on the document; native implementations are never overwritten (`reason:'native'`). `navigator.modelContext` remains a deprecated, non-enumerable alias; `window.webMCP` is a non-normative convenience. | install / native / legacy-alias tests |
| W2 | `[SecureContext]` | Installs only for `https:` or `http://localhost` / `127.0.0.1`; otherwise `{installed:false, reason:'insecure-context'}` and no attribute. | insecure / localhost tests |
| W3 | `registerTool` resolves `undefined`, rejects invalid state | Resolves `undefined`. Duplicate names, empty/oversized/illegal names, and empty-after-trim descriptions reject `InvalidStateError`. `TypeError` is reserved for WebIDL/dictionary conversion failures (non-object tool, non-string fields, missing `execute`, invalid schema). | duplicate, validation tests |
| W4 | Name `^[A-Za-z0-9_.-]{1,128}$`; non-empty description | Enforced for imperative registration with `InvalidStateError`; catalog seeds are sanitized, and empty descriptions get a synthesized fallback. | name/description validation test |
| W5 | Schemas are objects; omitted ⇒ `null` on `Tool`; non-object ⇒ `TypeError` | `normalizeSchema` serializes objects, returns `null` when omitted, rejects strings/arrays/cyclic values. Handles return the stored snapshot. | Tool shape, registration tests |
| W6 | AbortSignal is the only unregistration mechanism | No `unregisterTool`. The registration signal listener removes the entry and fires `toolchange`; listener is removed when unregistered. | abort registration test |
| W7 | Registration abort must not cancel in-flight execution | The execute path uses a separate derived controller; registration abort only removes availability. | “does not cancel an in-flight execution” test |
| W8 | `Tool[]` sorted by name, exact fields | Handles contain exactly `name,title,description,inputSchema,outputSchema,annotations,origin,source`, sorted code-unit ascending. `source` is the owner `window`; `title` defaults to `""`. | Tool shape / sorting tests |
| W9 | Same-origin only without `fromOrigins` | Entries whose owner origin differs from the caller are skipped unless listed in `fromOrigins`; `exposedTo` is checked separately. | cross-origin filter test |
| W10 | `executeTool` resolves to a **DOMString** | Resolves `JSON.stringify(executeResult)`. Author-supplied `content` arrays are ordinary payload and are stringified intact; no MCP wrapping. | DOMString / content-payload tests |
| W11 | Omitted input ⇒ `{}`; non-object ⇒ `TypeError` | Defaults to `{}`, rejects arrays/primitives, validates against the schema, and serializes the normalized input before invoking `execute`. | defaults / schema-error tests |
| W12 | Stale `Tool` handles reject `NotFoundError` | Monotonic registration ID plus a WeakMap handle record; lookup by ID and active state, never by name. Re-registering the same name does not revive old handles. | stale-handle test |
| W13 | Unexposed tools reject `NotFoundError` | Caller-origin exposure is re-checked at execution and reported as `NotFoundError` (not a permission error). | cross-origin filter test |
| W14 | Observable execution errors | `NotFoundError`, `NotAllowedError`, `OperationError`, `AbortError`, `SecurityError`, `NotSupportedError` (opaque origin) are used. Callback failures/results that cannot serialize collapse to a generic `OperationError`; no stack traces or messages cross origins. | error-mapping, permission tests |
| W15 | Abort rejects with the signal reason, aborts the tool signal, fires `toolcancel` | The outer signal aborts a derived controller and rejects with its reason; `toolcancel` carries `toolName`; listeners are removed on settle. | toolactivated/toolcancel test |
| W16 | `toolchange` on registration/unregistration | Fires one `Event('toolchange')` per register/unregister on this document. Cross-document fan-out is not implemented (see limitations). | toolchange/abort test |
| W17 | Consumers re-read `getTools()`; no payload | Events carry no delta. Tests read the registry again after abort and re-registration. | abort / duplicate re-use tests |
| W18 | Three-gate cross-origin access | `exposedTo` (provider) + `fromOrigins` (consumer) are modeled; the iframe gate is exposed via `host.isCrossOriginIframe` and a real/fake `permissionsPolicy`. | cross-origin, iframe permission tests |
| W19 | `exposedTo` / `fromOrigins` must be trustworthy | Every entry is URL-parsed, normalized and checked for HTTPS or localhost; failures reject `SecurityError`. | secure-origin tests |
| W20 | Deployment ships `Permissions-Policy: tools=(self …)` | Runtime honours `document.permissionsPolicy` / `featurePolicy` and rejects with `NotAllowedError`; setting the HTTP header remains a deployment concern (not runtime code). | permission-policy tests |
| W21 | `waitForToolsUntil(promise)` | Returns `undefined`, tracks pending registration promises (including rejection and a 10 s fallback), and requires the `tools` permission. It does **not** block `getTools()`. | waitForToolsUntil test |
| W22 | Honest annotation hints | Accepts only `readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging`; normalizes to booleans. MCP-only hints are ignored here and mapped in server code. | Tool-shape test |
| W23 | Description/size guidance | Not enforced by the runtime; it is author guidance, not a conformance gate. | n/a |
| W24 | Declarative forms are not conformance | Opt-in `config.declarativeForms` (default `false`); synthesizes a schema and submits the form. Labelled non-normative below. | declarative-extension tests |

## Notes

- **Result shape.** The 2026-12-04 draft returns `Promise<DOMString>`. This runtime follows that, not the
  MCP-style `{content:[…]}` result from the earlier project brief. A tool that returns an MCP payload is
  simply an author payload and is JSON-stringified; callers must `JSON.parse` it.
- **Server-backed tools.** Catalog tools without `execute` are seeded with an `execute` closure that
  POSTs `{name,args}` to `invokePath` with the derived signal. The endpoint's parsed JSON response is
  returned as the DOMString; if it has `content`, the whole response is stringified (no unwrapping).
  Transport/parse failures become `OperationError`. Non-2xx JSON bodies are returned as data, which
  lets the bridge expose `{success:false,…}` to the caller.
- **Registration errors.** `W3`/`W4` use `InvalidStateError` for duplicate names, empty or over-128
  names, illegal name characters, and descriptions that are empty after trimming. `TypeError` is
  reserved for structural/WebIDL conversion failures: a non-object tool, non-string name or
  description, missing `execute`, or a schema that is not an object/JSON-serializable. All failures
  reject the returned Promise rather than throwing synchronously.
- **Input schema validation** (`type`, `required`, `properties`, `enum`, `default`, bounds, lengths,
  `pattern`, `items`, `additionalProperties:false`) is a project extension. Failures are `TypeError`
  with `$` paths before `execute` is called. The same algorithm is exported from `validate.ts` for
  server-side use and duplicated inside the serialized installer.
- **DataError and wrong-traversable InvalidStateError** are not reachable in this single-document
  runtime: `executeTool` accepts a JavaScript object (no JSON body to parse) and there is no
  cross-tab execution path. Opaque-origin handles still reject with `NotSupportedError`.
- **Legacy alias.** `navigator.modelContext` (default on, `config.legacyAlias:false` disables it) and
  the non-enumerable `callTool(name,args)` helper are deprecated and not spec surface. They never
  shadow a native implementation.
- **Declarative forms.** `<form toolname>` is **non-normative** and absent from the spec. It is off by
  default, uses a synthesized input schema, and returns `{submitted:…}` data; do not cite it for
  conformance.
- **`toolactivated` / `toolcancel`** are supported as dispatch hooks and event-handler properties.
  `ToolActivatedEvent`/`ToolCancelEvent` are approximated with `Event` plus `toolName`.

## Not implemented (and why)

- **Cross-origin frame-tree propagation.** A single-document polyfill cannot see other documents'
  `ModelContext` objects. Origin metadata, `exposedTo`, `fromOrigins`, and iframe permission gates are
  modeled; actual execution always runs in the installing document's realm. A browser engine is
  required for true cross-document discovery and notification.
- **Service workers.** Background discovery is only a supplementary explainer, not in the CG draft.
- **Streaming results.** The draft's `executeTool` resolves once; there is no streaming surface.
- **Output-schema validation.** `outputSchema` is exposed but not enforced; the draft leaves output
  validation to agents, and results are serialized once.
- **Permissions-Policy response headers.** The runtime can enforce a policy but cannot emit headers.
- **Opaque-origin execution.** Rejected with `NotSupportedError`; browsing contexts with opaque
  origins have no stable origin to compare.
