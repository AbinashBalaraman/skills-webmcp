/**
 * WebMCP browser runtime (W3C Web Machine Learning CG draft, 2026-12-04).
 *
 * The runtime is shipped into pages with `buildWebMcpRuntime()`, which uses
 * `Function.prototype.toString()`. For that reason `installWebMcpRuntime()`
 * must never reference imports, module-scope constants, or helpers outside its
 * own body. Every helper lives inside the function. Keep the body ES2019-safe:
 * no optional chaining, no nullish coalescing, no top-level await.
 *
 * Spec: https://webmachinelearning.github.io/webmcp/
 */

export interface WebMcpRuntimeConfig {
  tools: Array<{
    name: string;
    title?: string;
    description: string;
    inputSchema: any;
    outputSchema?: any;
    annotations?: any;
    /** Test/aggregation extension: owner origin for server-seeded tools. */
    origin?: string;
    /** Test/aggregation extension: cross-origin exposure for seeded tools. */
    exposedTo?: string[];
    /** Optional local implementation. Serialized builds always synthesize. */
    execute?: (args: any, options: { signal: any }) => any;
  }>;
  invokePath?: string;             // default '/api/webmcp/invoke'
  legacyAlias?: boolean;           // default true
  declarativeForms?: boolean;      // default false
  debug?: boolean;                 // default false
}

export interface WebMcpHost {
  window: any;
  document: any;
  navigator: any;
  location: any;
  fetch: any;
  EventCtor: any;
  EventTargetCtor: any;
  AbortControllerCtor: any;
  DOMExceptionCtor: any;
  MutationObserverCtor?: any;
  /** Optional permissions policy override, useful in tests/embeds. */
  permissionsPolicy?: any;
  /** Set by hosts that know they are a cross-origin iframe. */
  isCrossOriginIframe?: boolean;
}

export interface WebMcpInstallResult {
  installed: boolean;
  reason?: string;
  modelContext?: any;
}

/**
 * Install the WebMCP runtime on a host. The returned object's `modelContext`
 * is the `document.modelContext` value. The function is self-contained; see
 * the file comment.
 */
export function installWebMcpRuntime(host: WebMcpHost, config: WebMcpRuntimeConfig): WebMcpInstallResult {
  var cfg: any = config || {};
  var win: any = host && host.window ? host.window : host;
  var doc: any = (host && host.document) || (win && win.document);

  if (!win || !doc) {
    return { installed: false, reason: 'invalid-host' };
  }

  // Never shadow a native implementation (current Chrome exposes a real
  // document.modelContext). Check this before anything else.
  var existing: any = null;
  try {
    existing = doc.modelContext;
  } catch (e) {
    existing = null;
  }
  if (existing) {
    if (existing.__webmcpRuntime === true) {
      return { installed: false, reason: 'already-installed', modelContext: existing };
    }
    return { installed: false, reason: 'native', modelContext: existing };
  }

  var nav: any = (host && host.navigator) || (win && win.navigator) || {};
  var loc: any = (host && host.location) || (win && win.location) || {};
  var EventCtor: any = (host && host.EventCtor) || (win && win.Event) ||
    (typeof Event !== 'undefined' ? Event : null);
  var EventTargetCtor: any = (host && host.EventTargetCtor) || (win && win.EventTarget) ||
    (typeof EventTarget !== 'undefined' ? EventTarget : null);
  var AbortControllerCtor: any = (host && host.AbortControllerCtor) || (win && win.AbortController) ||
    (typeof AbortController !== 'undefined' ? AbortController : null);
  var DOMExceptionCtor: any = (host && host.DOMExceptionCtor) || (win && win.DOMException) ||
    (typeof DOMException !== 'undefined' ? DOMException : null);
  var MutationObserverCtor: any = (host && host.MutationObserverCtor) ||
    (win && win.MutationObserver) || null;
  var URLImpl: any = (host && (host as any).URL) || (win && win.URL) ||
    (typeof URL !== 'undefined' ? URL : null);
  var fetchFn: any = (host && host.fetch) || (win && win.fetch) || null;
  if (fetchFn && host === win && typeof fetchFn.bind === 'function') {
    try { fetchFn = fetchFn.bind(win); } catch (e) { /* use function as-is */ }
  }
  var consoleObj: any = (win && win.console) || (typeof console !== 'undefined' ? console : null);

  function debugLog(first?: any, second?: any, third?: any): void {
    if (!cfg.debug || !consoleObj || typeof consoleObj.log !== 'function') return;
    var args: any[] = ['[WebMCP]'];
    if (first !== undefined) args.push(first);
    if (second !== undefined) args.push(second);
    if (third !== undefined) args.push(third);
    try { consoleObj.log.apply(consoleObj, args); } catch (e) { /* ignore */ }
  }

  function makeDOMException(message: string, name: string): any {
    if (DOMExceptionCtor) {
      try { return new DOMExceptionCtor(message, name); } catch (e) { /* fall through */ }
    }
    var error: any = new Error(message);
    error.name = name;
    return error;
  }

  var invokePath = typeof cfg.invokePath === 'string' && cfg.invokePath
    ? cfg.invokePath
    : '/api/webmcp/invoke';

  // ---- origins ------------------------------------------------------------
  function parseOrigin(value: any): string | null {
    if (typeof value !== 'string' || value === '') return null;
    if (!URLImpl) return null;
    try {
      var parsed = new URLImpl(value);
      if (!parsed.origin || parsed.origin === 'null') return null;
      return parsed.origin;
    } catch (e) {
      return null;
    }
  }

  function isSecureOrigin(value: any): boolean {
    var parsed = parseOrigin(value);
    if (!parsed) return false;
    try {
      var url = new URLImpl(parsed);
      if (url.protocol === 'https:') return true;
      if (url.protocol === 'http:' &&
          (url.hostname === 'localhost' ||
           url.hostname === '127.0.0.1' ||
           url.hostname === '[::1]' ||
           url.hostname === '::1')) {
        return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  var originRaw = loc.origin;
  if (!originRaw && loc.protocol && (loc.host || loc.hostname)) {
    originRaw = loc.protocol + '//' + (loc.host || loc.hostname);
  }
  var pageOrigin = parseOrigin(originRaw);
  if (!pageOrigin && typeof originRaw === 'string') pageOrigin = originRaw;
  if (!pageOrigin) pageOrigin = 'null';

  // [SecureContext]: no modelContext on insecure origins. This mirrors the
  // browser behaviour where the attribute is simply absent.
  if (!isSecureOrigin(pageOrigin)) {
    return { installed: false, reason: 'insecure-context' };
  }

  // ---- permissions policy -------------------------------------------------
  function policyObject(): any {
    if (host && host.permissionsPolicy) return host.permissionsPolicy;
    if (doc && doc.permissionsPolicy) return doc.permissionsPolicy;
    if (doc && doc.featurePolicy) return doc.featurePolicy;
    return null;
  }

  function toolsPermissionAllowed(): boolean {
    var policy = policyObject();
    var verdict: any = null;

    if (policy && typeof policy.allowsFeature === 'function') {
      try {
        verdict = policy.allowsFeature('tools');
      } catch (e) {
        verdict = false;
      }
      if (verdict === false) return false;
    }

    // In a cross-origin iframe, `tools` must be delegated with allow="tools".
    // A host can tell us it is cross-origin; a policy implementation that
    // returns true is treated as the delegation.
    var crossOrigin = host && (
      host.isCrossOriginIframe === true ||
      (host as any).isCrossOrigin === true ||
      (host as any).crossOrigin === true
    );
    if (crossOrigin) {
      return verdict === true;
    }
    return true;
  }

  function assertToolsPermission(): void {
    if (!toolsPermissionAllowed()) {
      throw makeDOMException(
        'WebMCP is disabled by the "tools" permissions policy.',
        'NotAllowedError'
      );
    }
  }

  // ---- JSON helpers -------------------------------------------------------
  function isPlainObject(value: any): boolean {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function cloneJson(value: any): any {
    if (value === undefined) return undefined;
    try {
      var text = JSON.stringify(value);
      if (typeof text !== 'string') return undefined;
      return JSON.parse(text);
    } catch (e) {
      return value;
    }
  }

  function serializeResult(value: any, operationLabel: string): string {
    var text: any;
    try {
      text = JSON.stringify(value);
    } catch (e) {
      throw makeDOMException(operationLabel + ' returned a value that is not JSON-serializable.', 'OperationError');
    }
    if (typeof text !== 'string') {
      throw makeDOMException(operationLabel + ' returned a value that is not JSON-serializable.', 'OperationError');
    }
    return text;
  }

  // ---- argument validation ------------------------------------------------
  // Mirror of server/webmcp/validate.ts for the supported JSON Schema subset.
  // It must be duplicated here because installWebMcpRuntime is serialized with
  // Function.prototype.toString() and cannot import the module version.
  function validateEmbedded(schema: any, args: any): { ok: boolean; value: any; errors: string[] } {
    var errors: string[] = [];

    function hasOwn(value: any, key: string): boolean {
      return Object.prototype.hasOwnProperty.call(value, key);
    }

    function isObj(value: any): boolean {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function cloneValue(value: any): any {
      if (Array.isArray(value)) {
        return value.map(cloneValue);
      }
      if (isObj(value)) {
        var proto = Object.getPrototypeOf(value);
        if (proto === Object.prototype || proto === null) {
          var copy: any = {};
          Object.keys(value).forEach(function (key) {
            copy[key] = cloneValue(value[key]);
          });
          return copy;
        }
      }
      return value;
    }

    function describeType(value: any): string {
      if (value === null) return 'null';
      if (Array.isArray(value)) return 'array';
      return typeof value;
    }

    function typeMatches(value: any, type: string): boolean {
      if (type === 'string') return typeof value === 'string';
      if (type === 'number') return typeof value === 'number' && isFinite(value);
      if (type === 'integer') return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
      if (type === 'boolean') return typeof value === 'boolean';
      if (type === 'object') return isObj(value);
      if (type === 'array') return Array.isArray(value);
      if (type === 'null') return value === null;
      return false;
    }

    function deepEqual(a: any, b: any): boolean {
      if (a === b) return true;
      if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i += 1) {
          if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
      }
      if (isObj(a) && isObj(b)) {
        var aKeys = Object.keys(a);
        var bKeys = Object.keys(b);
        if (aKeys.length !== bKeys.length) return false;
        for (var j = 0; j < aKeys.length; j += 1) {
          if (!hasOwn(b, aKeys[j]) || !deepEqual(a[aKeys[j]], b[aKeys[j]])) return false;
        }
        return true;
      }
      return false;
    }

    function safeString(value: any): string {
      try {
        var text = JSON.stringify(value);
        return typeof text === 'string' ? text : String(value);
      } catch (e) {
        return String(value);
      }
    }

    function childPath(base: string, key: string): string {
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return base + '.' + key;
      return base + '[' + JSON.stringify(key) + ']';
    }

    function validateNode(node: any, value: any, path: string): void {
      if (node === undefined || node === null || node === true) return;
      if (node === false) {
        errors.push(path + ': schema does not allow any value');
        return;
      }
      if (!isObj(node)) {
        errors.push(path + ': invalid schema');
        return;
      }
      if (value === null && node.nullable === true) return;

      if (node.type !== undefined) {
        var types = Array.isArray(node.type) ? node.type : [node.type];
        var valid = false;
        for (var i = 0; i < types.length; i += 1) {
          if (typeof types[i] === 'string' && typeMatches(value, types[i])) { valid = true; break; }
        }
        if (!valid) {
          errors.push(path + ': expected ' + types.join(' or ') + ', got ' + describeType(value));
          return;
        }
      }

      if (Array.isArray(node.enum)) {
        var found = false;
        for (var e = 0; e < node.enum.length; e += 1) {
          if (deepEqual(node.enum[e], value)) { found = true; break; }
        }
        if (!found) errors.push(path + ': expected one of ' + safeString(node.enum));
      }

      if (hasOwn(node, 'const') && !deepEqual(node.const, value)) {
        errors.push(path + ': expected ' + safeString(node.const));
      }

      if (typeof value === 'number') {
        if (typeof node.minimum === 'number' && value < node.minimum) {
          errors.push(path + ': must be >= ' + node.minimum);
        }
        if (typeof node.maximum === 'number' && value > node.maximum) {
          errors.push(path + ': must be <= ' + node.maximum);
        }
      }

      if (typeof value === 'string') {
        if (typeof node.minLength === 'number' && value.length < node.minLength) {
          errors.push(path + ': must have length >= ' + node.minLength);
        }
        if (typeof node.maxLength === 'number' && value.length > node.maxLength) {
          errors.push(path + ': must have length <= ' + node.maxLength);
        }
        if (typeof node.pattern === 'string') {
          var pattern: any = null;
          try { pattern = new RegExp(node.pattern); } catch (patternError) {
            errors.push(path + ': invalid pattern in schema');
          }
          if (pattern && !pattern.test(value)) {
            errors.push(path + ': must match pattern /' + node.pattern + '/');
          }
        }
      }

      if (Array.isArray(value)) {
        if (typeof node.minItems === 'number' && value.length < node.minItems) {
          errors.push(path + ': must contain at least ' + node.minItems + ' item(s)');
        }
        if (typeof node.maxItems === 'number' && value.length > node.maxItems) {
          errors.push(path + ': must contain at most ' + node.maxItems + ' item(s)');
        }
        if (Array.isArray(node.items)) {
          for (var t = 0; t < node.items.length && t < value.length; t += 1) {
            validateNode(node.items[t], value[t], path + '[' + t + ']');
          }
        } else if (node.items !== undefined) {
          for (var n = 0; n < value.length; n += 1) {
            validateNode(node.items, value[n], path + '[' + n + ']');
          }
        }
      }

      if (isObj(value)) {
        var properties = isObj(node.properties) ? node.properties : null;
        var required = Array.isArray(node.required) ? node.required : [];

        if (properties) {
          Object.keys(properties).forEach(function (key) {
            var propertySchema = properties[key];
            var present = hasOwn(value, key) && value[key] !== undefined;
            if (!present) {
              if (isObj(propertySchema) && hasOwn(propertySchema, 'default')) {
                value[key] = cloneValue(propertySchema.default);
              } else {
                if (required.indexOf(key) !== -1) {
                  errors.push(childPath(path, key) + ': missing required property');
                }
                return;
              }
            }
            validateNode(propertySchema, value[key], childPath(path, key));
          });
        }

        for (var r = 0; r < required.length; r += 1) {
          var requiredKey = required[r];
          if (properties && hasOwn(properties, requiredKey)) continue;
          if (!hasOwn(value, requiredKey) || value[requiredKey] === undefined) {
            errors.push(childPath(path, requiredKey) + ': missing required property');
          }
        }

        if (node.additionalProperties === false) {
          Object.keys(value).forEach(function (key) {
            if (!properties || !hasOwn(properties, key)) {
              errors.push(childPath(path, key) + ': unexpected property');
            }
          });
        } else if (isObj(node.additionalProperties)) {
          Object.keys(value).forEach(function (key) {
            if (!properties || !hasOwn(properties, key)) {
              validateNode(node.additionalProperties, value[key], childPath(path, key));
            }
          });
        }
      }
    }

    var value = cloneValue(args);
    if (value === undefined) {
      if (isObj(schema) && hasOwn(schema, 'default')) value = cloneValue(schema.default);
      else value = {};
    }

    validateNode(schema, value, '$');
    return { ok: errors.length === 0, value: value, errors: errors };
  }

  // ---- tool registry ------------------------------------------------------
  var NAME_RE = /^[A-Za-z0-9_.-]{1,128}$/;
  var nextRegistrationId = 1;
  var byId: any = new Map();
  var byName: any = new Map();
  var handles: any = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var pendingReadiness = 0;

  function fireEvent(modelContext: any, type: string, toolName: string | null): void {
    var event: any = null;
    if (EventCtor) {
      try {
        event = new EventCtor(type);
      } catch (e) {
        event = null;
      }
    }
    if (!event) {
      event = { type: type, target: modelContext };
    }
    if (toolName !== null) {
      try { event.toolName = toolName; } catch (e) { /* ignore */ }
      try {
        Object.defineProperty(event, 'toolName', {
          value: toolName,
          configurable: true,
          enumerable: true
        });
      } catch (e) { /* ignore */ }
    }
    try {
      if (typeof modelContext.dispatchEvent === 'function') {
        modelContext.dispatchEvent(event);
      }
    } catch (e) { /* ignored: a listener must not break registration */ }
    var handlerName = type === 'toolchange'
      ? '_ontoolchange'
      : type === 'toolactivated'
        ? '_ontoolactivated'
        : '_ontoolcancel';
    var handler = handlers[handlerName];
    if (typeof handler === 'function') {
      try { handler.call(modelContext, event); } catch (e) { /* ignore */ }
    }
  }

  var handlers: any = {
    _ontoolchange: null,
    _ontoolactivated: null,
    _ontoolcancel: null
  };

  function fireToolChange(): void {
    fireEvent(modelContext, 'toolchange', null);
  }

  function entryExposedTo(entry: any, callerOrigin: string): boolean {
    if (entry.origin === callerOrigin) return true;
    for (var i = 0; i < entry.exposedTo.length; i += 1) {
      if (entry.exposedTo[i] === callerOrigin) return true;
    }
    return false;
  }

  function makeHandle(entry: any): any {
    var handle: any = {
      name: entry.name,
      title: entry.title,
      description: entry.description,
      inputSchema: entry.inputSchema === null ? null : cloneJson(entry.inputSchema),
      outputSchema: entry.outputSchema === null ? null : cloneJson(entry.outputSchema),
      annotations: entry.annotations === null ? null : cloneJson(entry.annotations),
      origin: entry.origin,
      source: entry.source
    };
    if (handles) {
      handles.set(handle, { entry: entry, id: entry.id });
    } else {
      try {
        Object.defineProperty(handle, '__webmcpRegistrationId', {
          value: entry.id,
          enumerable: false,
          configurable: false
        });
      } catch (e) { /* ignore */ }
    }
    return handle;
  }

  function handleRecord(handle: any): any {
    if (!handle || typeof handle !== 'object') return null;
    if (handles) return handles.get(handle) || null;
    if (handle.__webmcpRegistrationId === undefined) return null;
    return { entry: byId.get(handle.__webmcpRegistrationId), id: handle.__webmcpRegistrationId };
  }

  function unregisterEntry(entry: any): boolean {
    if (!entry || !entry.active) return false;
    entry.active = false;
    if (byName.get(entry.name) === entry) byName.delete(entry.name);
    byId.delete(entry.id);
    if (typeof entry.abortCleanup === 'function') {
      try { entry.abortCleanup(); } catch (e) { /* ignore */ }
      entry.abortCleanup = null;
    }
    fireToolChange();
    return true;
  }

  function addEntry(definition: any): any {
    var entry: any = {
      id: nextRegistrationId,
      name: definition.name,
      title: definition.title,
      description: definition.description,
      inputSchema: definition.inputSchema,
      outputSchema: definition.outputSchema,
      annotations: definition.annotations,
      execute: definition.execute,
      origin: definition.origin,
      source: definition.source,
      exposedTo: definition.exposedTo || [],
      declarative: !!definition.declarative,
      element: definition.element || null,
      active: true,
      abortCleanup: null
    };
    nextRegistrationId += 1;
    byId.set(entry.id, entry);
    byName.set(entry.name, entry);
    return entry;
  }

  function normalizeSchema(value: any, fieldName: string): any {
    if (value === undefined) return null;
    if (value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('WebMCP tool ' + fieldName + ' must be a JSON Schema object.');
    }
    try {
      var text = JSON.stringify(value);
      if (typeof text !== 'string') {
        throw new TypeError('WebMCP tool ' + fieldName + ' must be JSON-serializable.');
      }
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof TypeError && error.message.indexOf('WebMCP tool') === 0) throw error;
      throw new TypeError('WebMCP tool ' + fieldName + ' must be JSON-serializable.');
    }
  }

  function normalizeAnnotations(value: any): any {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('WebMCP tool annotations must be an object.');
    }
    return {
      readOnlyHint: !!value.readOnlyHint,
      untrustedContentHint: !!value.untrustedContentHint,
      consequentialHint: !!value.consequentialHint,
      debugging: !!value.debugging
    };
  }

  function normalizeExposedTo(value: any): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      throw new TypeError('WebMCP exposedTo must be an array of origins.');
    }
    var normalized: string[] = [];
    for (var i = 0; i < value.length; i += 1) {
      var parsed = parseOrigin(value[i]);
      if (!parsed || !isSecureOrigin(parsed)) {
        throw makeDOMException(
          'WebMCP exposedTo entries must be potentially trustworthy origins.',
          'SecurityError'
        );
      }
      if (normalized.indexOf(parsed) === -1) normalized.push(parsed);
    }
    return normalized;
  }

  function synthServerExecute(name: string): any {
    return function (args: any, options: any): any {
      if (typeof fetchFn !== 'function') {
        throw new Error('WebMCP server-backed tool "' + name + '" has no fetch implementation.');
      }
      var signal = options && options.signal ? options.signal : undefined;
      var body: string;
      try {
        body = JSON.stringify({ name: name, args: args || {} });
      } catch (e) {
        throw new TypeError('WebMCP tool arguments must be JSON-serializable.');
      }
      return Promise.resolve(fetchFn(invokePath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        signal: signal
      })).then(function (response: any) {
        if (!response) throw new Error('WebMCP tool "' + name + '" received an empty response.');
        if (typeof response.json === 'function') return response.json();
        if (typeof response.text === 'function') {
          return Promise.resolve(response.text()).then(function (text: string) {
            return JSON.parse(text);
          });
        }
        return response.body;
      });
    };
  }

  // ---- declarative form extension (non-normative, opt-in) ------------------
  function synthesizeFormSchema(form: any): any {
    var properties: any = {};
    var required: string[] = [];
    var controls = form && typeof form.querySelectorAll === 'function'
      ? form.querySelectorAll('[name]')
      : [];
    for (var i = 0; i < controls.length; i += 1) {
      var control = controls[i];
      var name = control.getAttribute ? control.getAttribute('name') : null;
      if (!name) continue;
      var tag = control.tagName ? String(control.tagName).toLowerCase() : 'input';
      var property: any = { type: 'string' };
      if (tag === 'input') {
        var inputType = control.getAttribute ? (control.getAttribute('type') || 'text').toLowerCase() : 'text';
        if (inputType === 'number' || inputType === 'range') property.type = 'number';
        else if (inputType === 'checkbox') property.type = 'boolean';
      } else if (tag === 'select' && typeof control.querySelectorAll === 'function') {
        var optionNodes = control.querySelectorAll('option');
        var values: string[] = [];
        for (var o = 0; o < optionNodes.length; o += 1) {
          if (optionNodes[o].value) values.push(optionNodes[o].value);
        }
        if (values.length) property.enum = values;
      }
      var description = control.getAttribute ? control.getAttribute('toolparamdescription') : null;
      if (description) property.description = description;
      properties[name] = property;
      if (control.hasAttribute && control.hasAttribute('required')) required.push(name);
    }
    var schema: any = { type: 'object', properties: properties };
    if (required.length) schema.required = required;
    schema.additionalProperties = false;
    return schema;
  }

  function executeDeclarativeForm(form: any, name: string, args: any): any {
    var keys = Object.keys(args || {});
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      var field = form.querySelector ? form.querySelector('[name="' + key + '"]') : null;
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = args[key] === true;
      else field.value = args[key];
      if (field.dispatchEvent && EventCtor) {
        try { field.dispatchEvent(new EventCtor('input', { bubbles: true })); } catch (e) { /* ignore */ }
        try { field.dispatchEvent(new EventCtor('change', { bubbles: true })); } catch (e) { /* ignore */ }
      }
    }
    if (form.hasAttribute && form.hasAttribute('toolautosubmit')) {
      var submitter = form.querySelector ? form.querySelector('[type="submit"]') : null;
      if (submitter && typeof submitter.click === 'function') submitter.click();
      else if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else if (typeof form.submit === 'function') form.submit();
      return { submitted: true, form: name };
    }
    return { submitted: false, awaitingUserSubmit: true, form: name };
  }

  function makeDeclarativeExecute(form: any, name: string): any {
    return function (args: any): any {
      return executeDeclarativeForm(form, name, args);
    };
  }

  function scanDeclarativeTools(): void {
    if (!cfg.declarativeForms) return;
    if (!doc || typeof doc.querySelectorAll !== 'function') return;

    byId.forEach(function (entry: any) {
      if (entry.declarative && entry.element && entry.element.isConnected === false) {
        unregisterEntry(entry);
      }
    });

    var forms = doc.querySelectorAll('form[toolname]');
    for (var i = 0; i < forms.length; i += 1) {
      var form = forms[i];
      var rawName = form.getAttribute ? form.getAttribute('toolname') : null;
      if (!rawName) continue;
      var name = String(rawName).trim();
      if (!NAME_RE.test(name)) {
        debugLog('skipping declarative form with invalid tool name', name);
        continue;
      }
      var current = byName.get(name);
      if (current && current.element === form) continue;
      if (current) {
        debugLog('skipping declarative form because the tool name is taken', name);
        continue;
      }
      var description = form.getAttribute ? form.getAttribute('tooldescription') : null;
      addEntry({
        name: name,
        title: '',
        description: description || 'Declarative WebMCP form tool',
        inputSchema: synthesizeFormSchema(form),
        outputSchema: null,
        annotations: null,
        execute: makeDeclarativeExecute(form, name),
        origin: pageOrigin,
        source: win,
        exposedTo: [],
        declarative: true,
        element: form
      });
      fireToolChange();
    }
  }

  // ---- ModelContext object ------------------------------------------------
  var modelContext: any = null;
  if (EventTargetCtor) {
    try { modelContext = new EventTargetCtor(); } catch (e) { modelContext = null; }
  }
  if (!modelContext) modelContext = {};

  if (typeof modelContext.addEventListener !== 'function') {
    var manualListeners: any = {};
    modelContext.addEventListener = function (type: string, listener: any): void {
      if (typeof listener !== 'function') return;
      if (!manualListeners[type]) manualListeners[type] = [];
      manualListeners[type].push(listener);
    };
    modelContext.removeEventListener = function (type: string, listener: any): void {
      var list = manualListeners[type];
      if (!list) return;
      var index = list.indexOf(listener);
      if (index !== -1) list.splice(index, 1);
    };
    modelContext.dispatchEvent = function (event: any): boolean {
      var list = manualListeners[event && event.type];
      if (!list) return true;
      list.slice().forEach(function (listener: any) {
        try { listener.call(modelContext, event); } catch (e) { /* ignore */ }
      });
      return true;
    };
  }

  ['ontoolchange', 'ontoolactivated', 'ontoolcancel'].forEach(function (propertyName, index) {
    var storageKey = index === 0 ? '_ontoolchange' : index === 1 ? '_ontoolactivated' : '_ontoolcancel';
    try {
      Object.defineProperty(modelContext, propertyName, {
        configurable: true,
        enumerable: true,
        get: function () { return handlers[storageKey]; },
        set: function (value: any) { handlers[storageKey] = typeof value === 'function' ? value : null; }
      });
    } catch (e) { /* ignore */ }
  });

  modelContext.registerTool = function (tool: any, options: any): Promise<void> {
    var opts = options || {};
    try {
      assertToolsPermission();
    } catch (error) {
      return Promise.reject(error);
    }

    // WebIDL dictionary conversion / structural validation.
    try {
      if (!tool || typeof tool !== 'object' || Array.isArray(tool)) {
        throw new TypeError('registerTool requires a tool object.');
      }
      if (typeof tool.name !== 'string') {
        throw new TypeError('WebMCP tool name must be a string.');
      }
      if (!NAME_RE.test(tool.name)) {
        throw makeDOMException(
          'WebMCP tool name must match ^[A-Za-z0-9_.-]{1,128}$.',
          'InvalidStateError'
        );
      }
      if (typeof tool.description !== 'string') {
        throw new TypeError('WebMCP tool description must be a string.');
      }
      if (tool.description.trim().length === 0) {
        throw makeDOMException(
          'WebMCP tool description must be a non-empty string.',
          'InvalidStateError'
        );
      }
      if (typeof tool.execute !== 'function') {
        throw new TypeError('WebMCP tool "' + tool.name + '" must provide an execute function.');
      }
    } catch (error) {
      return Promise.reject(error);
    }

    var signal = opts.signal;
    if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function')) {
      return Promise.reject(new TypeError('registerTool options.signal must be an AbortSignal.'));
    }
    if (signal && signal.aborted) {
      return Promise.reject(abortReason(signal));
    }

    if (byName.has(tool.name)) {
      return Promise.reject(makeDOMException(
        'A WebMCP tool named "' + tool.name + '" is already registered.',
        'InvalidStateError'
      ));
    }

    var inputSchema: any;
    var outputSchema: any;
    var annotations: any;
    var exposedTo: string[];
    try {
      inputSchema = normalizeSchema(tool.inputSchema, 'inputSchema');
      outputSchema = normalizeSchema(tool.outputSchema, 'outputSchema');
      annotations = normalizeAnnotations(tool.annotations);
      exposedTo = normalizeExposedTo(opts.exposedTo);
    } catch (error) {
      return Promise.reject(error);
    }

    var entry = addEntry({
      name: tool.name,
      title: tool.title === undefined || tool.title === null ? '' : String(tool.title),
      description: tool.description,
      inputSchema: inputSchema,
      outputSchema: outputSchema,
      annotations: annotations,
      execute: tool.execute,
      origin: pageOrigin,
      source: win,
      exposedTo: exposedTo
    });

    if (signal) {
      var onAbort = function (): void {
        unregisterEntry(entry);
      };
      try {
        signal.addEventListener('abort', onAbort, { once: true });
      } catch (error) {
        unregisterEntry(entry);
        return Promise.reject(error);
      }
      entry.abortCleanup = function (): void {
        try { signal.removeEventListener('abort', onAbort); } catch (e) { /* ignore */ }
      };
    }

    fireToolChange();
    return Promise.resolve(undefined);
  };

  modelContext.waitForToolsUntil = function (promise: any): undefined {
    assertToolsPermission();
    pendingReadiness += 1;
    var released = false;
    var release = function (): void {
      if (released) return;
      released = true;
      pendingReadiness = Math.max(0, pendingReadiness - 1);
    };
    try {
      Promise.resolve(promise).then(release, release);
    } catch (error) {
      release();
      throw error;
    }
    // Keep the document from waiting forever if a promise never settles. Chrome
    // caps this wait; a polyfill can do the same without exposing a timer.
    if (win && typeof win.setTimeout === 'function') {
      try { win.setTimeout(release, 10000); } catch (e) { /* ignore */ }
    }
    return undefined;
  };

  modelContext.getTools = function (options: any): Promise<any[]> {
    try {
      assertToolsPermission();
    } catch (error) {
      return Promise.reject(error);
    }

    var fromOrigins: string[] = [];
    if (options && options.fromOrigins !== undefined) {
      if (!Array.isArray(options.fromOrigins)) {
        return Promise.reject(new TypeError('getTools options.fromOrigins must be an array.'));
      }
      for (var i = 0; i < options.fromOrigins.length; i += 1) {
        var parsed = parseOrigin(options.fromOrigins[i]);
        if (!parsed || !isSecureOrigin(parsed)) {
          return Promise.reject(makeDOMException(
            'WebMCP fromOrigins entries must be potentially trustworthy origins.',
            'SecurityError'
          ));
        }
        if (fromOrigins.indexOf(parsed) === -1) fromOrigins.push(parsed);
      }
    }

    var tools: any[] = [];
    byId.forEach(function (entry: any) {
      if (!entry.active) return;
      var requested = entry.origin === pageOrigin || fromOrigins.indexOf(entry.origin) !== -1;
      if (!requested) return;
      if (!entryExposedTo(entry, pageOrigin)) return;
      tools.push(makeHandle(entry));
    });
    tools.sort(function (a: any, b: any) {
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    return Promise.resolve(tools);
  };

  function abortReason(signal: any): any {
    if (signal && signal.reason !== undefined) return signal.reason;
    return makeDOMException('The operation was aborted.', 'AbortError');
  }

  modelContext.executeTool = function (toolHandle: any, inputObject: any, options: any): Promise<string> {
    try {
      assertToolsPermission();
    } catch (error) {
      return Promise.reject(error);
    }

    var record = handleRecord(toolHandle);
    if (!record || !record.entry) {
      return Promise.reject(makeDOMException(
        'The WebMCP Tool handle was not obtained from getTools().',
        'NotFoundError'
      ));
    }
    var entry = byId.get(record.id);
    if (!entry || !entry.active || entry !== record.entry) {
      return Promise.reject(makeDOMException(
        'The WebMCP tool is no longer registered (stale handle).',
        'NotFoundError'
      ));
    }
    if (!entryExposedTo(entry, pageOrigin)) {
      return Promise.reject(makeDOMException(
        'The WebMCP tool is not exposed to this document.',
        'NotFoundError'
      ));
    }
    if (entry.origin === 'null') {
      return Promise.reject(makeDOMException(
        'Tools registered by opaque origins cannot be executed.',
        'NotSupportedError'
      ));
    }

    var input = inputObject === undefined ? {} : inputObject;
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return Promise.reject(new TypeError('executeTool inputObject must be an object.'));
    }

    var validation = validateEmbedded(entry.inputSchema, input);
    if (!validation.ok) {
      return Promise.reject(new TypeError(
        'Invalid arguments for WebMCP tool "' + entry.name + '": ' + validation.errors.join('; ')
      ));
    }

    var serializableInput: any;
    try {
      serializableInput = JSON.parse(JSON.stringify(validation.value));
    } catch (error) {
      return Promise.reject(new TypeError('executeTool inputObject must be JSON-serializable.'));
    }

    var outerSignal: any = options ? options.signal : undefined;
    if (outerSignal !== undefined && (!outerSignal || typeof outerSignal.aborted !== 'boolean' ||
        typeof outerSignal.addEventListener !== 'function')) {
      return Promise.reject(new TypeError('executeTool options.signal must be an AbortSignal.'));
    }
    if (outerSignal && outerSignal.aborted) {
      return Promise.reject(abortReason(outerSignal));
    }
    if (!AbortControllerCtor) {
      return Promise.reject(new Error('AbortController is required by the WebMCP runtime.'));
    }

    var controller: any = new AbortControllerCtor();
    var outerAbortListener: any = null;
    var internalAbortListener: any = null;

    var abortPromise: Promise<any> = new Promise(function (_resolve: any, reject: any) {
      internalAbortListener = function (): void {
        reject(abortReason(outerSignal || controller.signal));
      };
      try {
        controller.signal.addEventListener('abort', internalAbortListener, { once: true });
      } catch (e) {
        reject(e);
      }
    });

    var cleanup = function (): void {
      if (outerSignal && outerAbortListener) {
        try { outerSignal.removeEventListener('abort', outerAbortListener); } catch (e) { /* ignore */ }
      }
      if (internalAbortListener && controller.signal) {
        try { controller.signal.removeEventListener('abort', internalAbortListener); } catch (e) { /* ignore */ }
      }
    };

    if (outerSignal) {
      outerAbortListener = function (): void {
        try { controller.abort(abortReason(outerSignal)); } catch (e) { /* ignore */ }
      };
      try {
        outerSignal.addEventListener('abort', outerAbortListener, { once: true });
      } catch (error) {
        cleanup();
        return Promise.reject(error);
      }
    }

    var runPromise: Promise<any> = Promise.resolve().then(function () {
      var result: any;
      try {
        result = entry.execute(serializableInput, { signal: controller.signal });
      } catch (error) {
        fireEvent(modelContext, 'toolactivated', entry.name);
        throw error;
      }
      fireEvent(modelContext, 'toolactivated', entry.name);
      return result;
    }).then(function (value: any) {
      return serializeResult(value, 'WebMCP tool "' + entry.name + '"');
    }, function (error: any) {
      if (controller.signal && controller.signal.aborted) throw abortReason(outerSignal || controller.signal);
      throw makeDOMException(
        'WebMCP tool "' + entry.name + '" rejected the execution.',
        'OperationError'
      );
    });

    return Promise.race([runPromise, abortPromise]).then(function (value: any) {
      cleanup();
      return value;
    }, function (error: any) {
      cleanup();
      if (controller.signal && controller.signal.aborted) {
        fireEvent(modelContext, 'toolcancel', entry.name);
        throw abortReason(outerSignal || controller.signal);
      }
      throw error;
    });
  };

  // Legacy helper, not part of WebMCP. Only installed with the legacy alias.
  if (cfg.legacyAlias !== false) {
    try {
      Object.defineProperty(modelContext, 'callTool', {
        configurable: true,
        enumerable: false,
        writable: false,
        value: function (name: string, args: any, options: any): Promise<string> {
          var entry = byName.get(name);
          if (!entry || !entry.active) {
            return Promise.reject(makeDOMException(
              'The WebMCP tool "' + String(name) + '" is not registered.',
              'NotFoundError'
            ));
          }
          return modelContext.executeTool(makeHandle(entry), args, options);
        }
      });
    } catch (e) { /* ignore */ }
  }

  // ---- install / seed -----------------------------------------------------
  try {
    Object.defineProperty(modelContext, '__webmcpRuntime', {
      value: true,
      configurable: false,
      enumerable: false
    });
    Object.defineProperty(modelContext, '__webmcpVersion', {
      value: '2.0.0',
      configurable: false,
      enumerable: false
    });
  } catch (e) { /* ignore */ }

  // Seed catalog tools. If a tool has no local execute, synthesize a POST to
  // the bridge endpoint so the Tool returned by getTools() is executable.
  var seedTools = Array.isArray(cfg.tools) ? cfg.tools : [];
  for (var s = 0; s < seedTools.length; s += 1) {
    var seed = seedTools[s] || {};
    var seedName = typeof seed.name === 'string' ? seed.name.trim() : '';
    if (!NAME_RE.test(seedName)) {
      seedName = seedName
        .replace(/[^A-Za-z0-9_.-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 128);
    }
    if (!seedName || !NAME_RE.test(seedName)) {
      debugLog('skipping catalog tool with unusable name', seed.name);
      continue;
    }
    if (byName.has(seedName)) {
      debugLog('skipping duplicate catalog tool', seedName);
      continue;
    }

    var seedOrigin = parseOrigin(seed.origin);
    if (!seedOrigin) seedOrigin = pageOrigin;
    if (!isSecureOrigin(seedOrigin)) {
      debugLog('skipping catalog tool with insecure origin', seedName, seedOrigin);
      continue;
    }

    var seedExposed: string[] = [];
    if (Array.isArray(seed.exposedTo)) {
      var exposureValid = true;
      for (var x = 0; x < seed.exposedTo.length; x += 1) {
        var exposureOrigin = parseOrigin(seed.exposedTo[x]);
        if (!exposureOrigin || !isSecureOrigin(exposureOrigin)) {
          exposureValid = false;
          break;
        }
        if (seedExposed.indexOf(exposureOrigin) === -1) seedExposed.push(exposureOrigin);
      }
      if (!exposureValid) {
        debugLog('skipping catalog tool with invalid exposedTo', seedName);
        continue;
      }
    }

    var seedSchema: any = seed.inputSchema;
    try {
      seedSchema = normalizeSchema(seedSchema, 'inputSchema');
    } catch (schemaError) {
      seedSchema = null;
    }
    var seedOutput: any = null;
    try {
      seedOutput = normalizeSchema(seed.outputSchema, 'outputSchema');
    } catch (outputError) {
      seedOutput = null;
    }
    var seedAnnotations: any = null;
    try {
      seedAnnotations = normalizeAnnotations(seed.annotations);
    } catch (annotationError) {
      seedAnnotations = null;
    }
    var seedDescription = typeof seed.description === 'string' && seed.description.trim().length > 0
      ? seed.description
      : 'WebMCP tool ' + seedName;
    var seedExecute = typeof seed.execute === 'function'
      ? seed.execute
      : synthServerExecute(seedName);

    addEntry({
      name: seedName,
      title: seed.title === undefined || seed.title === null ? '' : String(seed.title),
      description: seedDescription,
      inputSchema: seedSchema,
      outputSchema: seedOutput,
      annotations: seedAnnotations,
      execute: seedExecute,
      origin: seedOrigin,
      source: win,
      exposedTo: seedExposed
    });
  }

  // Attach document.modelContext (primary, spec surface).
  try {
    Object.defineProperty(doc, 'modelContext', {
      value: modelContext,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch (error) {
    try { doc.modelContext = modelContext; } catch (assignmentError) { /* ignore */ }
  }
  if (!doc.modelContext) {
    return { installed: false, reason: 'attach-failed' };
  }

  // Legacy alias. Non-enumerable and never over a native implementation.
  if (cfg.legacyAlias !== false && nav && !nav.modelContext) {
    try {
      Object.defineProperty(nav, 'modelContext', {
        value: modelContext,
        configurable: true,
        enumerable: false,
        writable: false
      });
    } catch (error) {
      try { if (!nav.modelContext) nav.modelContext = modelContext; } catch (assignmentError) { /* ignore */ }
    }
  }

  try {
    if (!win.webMCP || win.webMCP === modelContext) {
      Object.defineProperty(win, 'webMCP', {
        value: modelContext,
        configurable: true,
        enumerable: false,
        writable: false
      });
    } else {
      win.webMCP = modelContext;
    }
  } catch (error) {
    try { win.webMCP = modelContext; } catch (assignmentError) { /* ignore */ }
  }
  try { win.__WEBMCP_INITIALIZED__ = true; } catch (e) { /* ignore */ }

  if (cfg.declarativeForms) {
    if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
      doc.addEventListener('DOMContentLoaded', scanDeclarativeTools);
    } else {
      scanDeclarativeTools();
    }
    if (MutationObserverCtor && doc.documentElement) {
      try {
        new MutationObserverCtor(function () { scanDeclarativeTools(); }).observe(
          doc.documentElement,
          { childList: true, subtree: true }
        );
      } catch (e) { /* ignore */ }
    }
  }

  debugLog('installed on document.modelContext (secure origin ' + pageOrigin + ')');
  return { installed: true, modelContext: modelContext };
}

/**
 * Serialize the installer for an inline <script> tag. The wrapper makes a
 * failure non-fatal and escapes `<` so the payload cannot terminate the tag.
 */
export function buildWebMcpRuntime(config: WebMcpRuntimeConfig): string {
  var serialized = installWebMcpRuntime.toString();
  var json: string;
  try {
    var text = JSON.stringify(config);
    json = typeof text === 'string' ? text : '{"tools":[]}';
  } catch (error) {
    json = '{"tools":[]}';
  }
  json = json.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  return '(function () {\n' +
    '  if (typeof window === "undefined") return;\n' +
    '  try {\n' +
    '    (' + serialized + ')(window, ' + json + ');\n' +
    '  } catch (error) {\n' +
    '    if (window.console && typeof window.console.error === "function") {\n' +
    '      window.console.error("[WebMCP] runtime installation failed:", error);\n' +
    '    }\n' +
    '  }\n' +
    '})();';
}

export const WEBMCP_RUNTIME_VERSION = '2.0.0';
