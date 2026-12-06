import { describe, it, expect, vi } from 'vitest';
import {
  installWebMcpRuntime,
  buildWebMcpRuntime,
  WEBMCP_RUNTIME_VERSION,
} from '../server/webmcp/runtime.js';
import { validateArgs, assertValidArgs } from '../server/webmcp/validate.js';

interface FakeEnvironment {
  host: any;
  window: any;
  document: any;
  navigator: any;
  location: any;
  fetch: any;
}

function createHost(overrides: Record<string, any> = {}): FakeEnvironment {
  const fetchMock = vi.fn();
  const document: any = {
    readyState: 'complete',
    querySelectorAll: vi.fn(() => []),
    documentElement: {},
    addEventListener: vi.fn(),
    permissionsPolicy: undefined,
  };
  const navigator: any = {};
  const location: any = {
    origin: 'https://app.example',
    protocol: 'https:',
    host: 'app.example',
    hostname: 'app.example',
  };
  const window: any = { document, navigator, location, fetch: fetchMock };
  const host: any = {
    window,
    document,
    navigator,
    location,
    fetch: fetchMock,
    EventCtor: globalThis.Event,
    EventTargetCtor: globalThis.EventTarget,
    AbortControllerCtor: globalThis.AbortController,
    DOMExceptionCtor: globalThis.DOMException,
    MutationObserverCtor: undefined,
    ...overrides,
  };

  window.window = window;
  window.fetch = host.fetch;
  window.Event = host.EventCtor;
  window.EventTarget = host.EventTargetCtor;
  window.AbortController = host.AbortControllerCtor;
  window.DOMException = host.DOMExceptionCtor;
  window.MutationObserver = host.MutationObserverCtor;

  return { host, window, document, navigator, location, fetch: host.fetch };
}

function setup(hostOverrides: Record<string, any> = {}, configOverrides: Record<string, any> = {}) {
  const environment = createHost(hostOverrides);
  const config = { tools: [], ...configOverrides };
  const result = installWebMcpRuntime(environment.host, config);
  return { ...environment, config, result, mc: result.modelContext };
}

let toolSequence = 0;

function makeTool(overrides: Record<string, any> = {}) {
  toolSequence += 1;
  return {
    name: `test_tool_${toolSequence}`,
    title: `Test tool ${toolSequence}`,
    description: 'A tool used by the test suite.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
}

function jsonResponse(body: any, options: { ok?: boolean; status?: number } = {}) {
  return {
    ok: options.ok !== false,
    status: options.status === undefined ? 200 : options.status,
    json: async () => body,
  };
}

describe('installWebMcpRuntime', () => {
  it('installs document.modelContext, window.webMCP and the version marker', () => {
    const environment = setup();
    const { result, mc, document, window } = environment;

    expect(result.installed).toBe(true);
    expect(mc).toBeDefined();
    expect(document.modelContext).toBe(mc);
    expect(window.webMCP).toBe(mc);
    expect(WEBMCP_RUNTIME_VERSION).toBe('2.0.0');

    expect(typeof mc.registerTool).toBe('function');
    expect(typeof mc.getTools).toBe('function');
    expect(typeof mc.executeTool).toBe('function');
    expect(typeof mc.waitForToolsUntil).toBe('function');
    expect(typeof mc.addEventListener).toBe('function');
    expect(typeof mc.removeEventListener).toBe('function');
    expect(typeof mc.dispatchEvent).toBe('function');
    expect(mc.__webmcpVersion).toBe('2.0.0');
  });

  it('does not install on an insecure origin', () => {
    const environment = createHost({
      location: {
        origin: 'http://app.example',
        protocol: 'http:',
        host: 'app.example',
        hostname: 'app.example',
      },
    });
    const result = installWebMcpRuntime(environment.host, { tools: [] });

    expect(result).toEqual({ installed: false, reason: 'insecure-context' });
    expect(environment.document.modelContext).toBeUndefined();
  });

  it('allows localhost over http as a secure context', () => {
    const environment = createHost({
      location: {
        origin: 'http://localhost:3000',
        protocol: 'http:',
        host: 'localhost:3000',
        hostname: 'localhost',
      },
    });
    const result = installWebMcpRuntime(environment.host, { tools: [] });
    expect(result.installed).toBe(true);
    expect(environment.document.modelContext).toBeDefined();
  });

  it('never overwrites a native document.modelContext', () => {
    const environment = createHost();
    const native = { native: true };
    environment.document.modelContext = native;

    const result = installWebMcpRuntime(environment.host, { tools: [] });

    expect(result).toEqual({ installed: false, reason: 'native', modelContext: native });
    expect(environment.document.modelContext).toBe(native);
    expect(environment.window.webMCP).toBeUndefined();
  });

  it('is idempotent instead of replacing itself', () => {
    const environment = createHost();
    const first = installWebMcpRuntime(environment.host, { tools: [] });
    const second = installWebMcpRuntime(environment.host, { tools: [] });

    expect(first.installed).toBe(true);
    expect(second.installed).toBe(false);
    expect(second.reason).toBe('already-installed');
    expect(second.modelContext).toBe(first.modelContext);
  });

  it('emits a self-contained script from buildWebMcpRuntime', async () => {
    const code = buildWebMcpRuntime({
      tools: [
        {
          name: 'catalog_tool',
          title: 'Catalog tool',
          description: 'Loaded from the catalog.',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      invokePath: '/custom/invoke',
    });

    expect(code).toContain('/custom/invoke');
    expect(code).toContain('typeof window === "undefined"');

    const environment = createHost();
    environment.window.console = { log: vi.fn(), error: vi.fn() };
    new Function('window', code)(environment.window);

    const modelContext = environment.window.document.modelContext;
    expect(modelContext).toBeDefined();
    const tools = await modelContext.getTools();
    expect(tools.map((tool: any) => tool.name)).toEqual(['catalog_tool']);
  });
});

describe('registerTool / getTools', () => {
  it('registers a tool and returns the exact Tool shape', async () => {
    const { mc, window } = setup();
    const tool = makeTool({
      name: 'get_weather',
      title: 'Get weather',
      description: 'Returns the weather.',
      inputSchema: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
        additionalProperties: false,
      },
      outputSchema: { type: 'object', properties: { temp: { type: 'number' } } },
      annotations: {
        readOnlyHint: true,
        untrustedContentHint: false,
        consequentialHint: false,
        debugging: true,
        // MCP-only fields must be ignored, not copied.
        destructiveHint: true,
        openWorldHint: true,
      },
    });

    await mc.registerTool(tool);
    const tools = await mc.getTools();

    expect(tools).toHaveLength(1);
    const handle = tools[0];
    expect(Object.keys(handle).sort()).toEqual([
      'annotations',
      'description',
      'inputSchema',
      'name',
      'origin',
      'outputSchema',
      'source',
      'title',
    ]);
    expect(handle.name).toBe('get_weather');
    expect(handle.title).toBe('Get weather');
    expect(handle.description).toBe('Returns the weather.');
    expect(handle.inputSchema).toEqual(tool.inputSchema);
    expect(handle.outputSchema).toEqual({ type: 'object', properties: { temp: { type: 'number' } } });
    expect(handle.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: false,
      consequentialHint: false,
      debugging: true,
    });
    expect(handle.origin).toBe('https://app.example');
    expect(handle.source).toBe(window);
  });

  it('returns an empty title and null schemas/annotations when omitted', async () => {
    const { mc } = setup();
    const tool = makeTool({
      title: undefined,
      inputSchema: undefined,
      outputSchema: undefined,
      annotations: undefined,
    });
    await mc.registerTool(tool);

    const [handle] = await mc.getTools();
    expect(handle.title).toBe('');
    expect(handle.inputSchema).toBeNull();
    expect(handle.outputSchema).toBeNull();
    expect(handle.annotations).toBeNull();
  });

  it('sorts getTools ascending by name', async () => {
    const { mc } = setup();
    await mc.registerTool(makeTool({ name: 'zeta_tool' }));
    await mc.registerTool(makeTool({ name: 'alpha_tool' }));
    await mc.registerTool(makeTool({ name: 'middle_tool' }));

    const names = (await mc.getTools()).map((tool: any) => tool.name);
    expect(names).toEqual(['alpha_tool', 'middle_tool', 'zeta_tool']);
  });

  it('rejects duplicate names with InvalidStateError and allows re-use after abort', async () => {
    const { mc } = setup();
    const firstController = new AbortController();
    const first = makeTool({ name: 'unique_tool' });
    await mc.registerTool(first, { signal: firstController.signal });

    await expect(mc.registerTool(makeTool({ name: 'unique_tool' }))).rejects.toMatchObject({
      name: 'InvalidStateError',
    });

    firstController.abort();
    const secondController = new AbortController();
    await mc.registerTool(makeTool({ name: 'unique_tool' }), {
      signal: secondController.signal,
    });
    expect((await mc.getTools()).length).toBe(1);

    secondController.abort();
    await mc.registerTool(makeTool({ name: 'unique_tool' }));
    expect((await mc.getTools()).length).toBe(1);
  });

  it('validates name, description, execute and schema at registration', async () => {
    const { mc } = setup();

    for (const badName of ['', 'spaces are bad', 'a'.repeat(129), 'slash/name']) {
      await expect(mc.registerTool(makeTool({ name: badName }))).rejects.toMatchObject({
        name: 'InvalidStateError',
      });
    }
    await expect(mc.registerTool(makeTool({ name: 42 }))).rejects.toMatchObject({
      name: 'TypeError',
    });

    await expect(mc.registerTool(makeTool({ description: '' }))).rejects.toMatchObject({
      name: 'InvalidStateError',
    });
    await expect(mc.registerTool(makeTool({ description: '   ' }))).rejects.toMatchObject({
      name: 'InvalidStateError',
    });
    await expect(mc.registerTool(makeTool({ description: 42 }))).rejects.toMatchObject({
      name: 'TypeError',
    });
    await expect(mc.registerTool(makeTool({ execute: undefined }))).rejects.toMatchObject({
      name: 'TypeError',
    });
    await expect(mc.registerTool(makeTool({ inputSchema: '' }))).rejects.toMatchObject({
      name: 'TypeError',
    });
    await expect(mc.registerTool(makeTool({ outputSchema: [] }))).rejects.toMatchObject({
      name: 'TypeError',
    });

    expect(await mc.getTools()).toEqual([]);
  });

  it('validates exposedTo origins and permits localhost', async () => {
    const { mc } = setup();

    await expect(
      mc.registerTool(makeTool(), { exposedTo: ['http://evil.example'] })
    ).rejects.toMatchObject({ name: 'SecurityError' });

    await expect(
      mc.registerTool(makeTool(), { exposedTo: ['not a url'] })
    ).rejects.toMatchObject({ name: 'SecurityError' });

    await expect(
      mc.registerTool(makeTool(), { exposedTo: 'https://agent.example' as any })
    ).rejects.toMatchObject({ name: 'TypeError' });

    const tool = makeTool({ name: 'exposed_tool' });
    await mc.registerTool(tool, {
      exposedTo: ['https://agent.example', 'http://localhost:3000'],
    });
    expect((await mc.getTools())[0].name).toBe('exposed_tool');
  });

  it('unregisters on abort and fires toolchange', async () => {
    const { mc } = setup();
    const changes: string[] = [];
    mc.ontoolchange = (event: any) => changes.push(event.type);

    const controller = new AbortController();
    const tool = makeTool({ name: 'abortable_tool' });
    await mc.registerTool(tool, { signal: controller.signal });

    expect((await mc.getTools()).length).toBe(1);
    controller.abort();
    expect((await mc.getTools()).length).toBe(0);
    expect(changes).toEqual(['toolchange', 'toolchange']);
  });

  it('rejects registration with an already-aborted signal', async () => {
    const { mc } = setup();
    const controller = new AbortController();
    controller.abort();
    const changes = vi.fn();
    mc.addEventListener('toolchange', changes);

    await expect(
      mc.registerTool(makeTool({ name: 'never_registered' }), { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(await mc.getTools()).toEqual([]);
    expect(changes).not.toHaveBeenCalled();
  });

  it('filters cross-origin tools through exposedTo and fromOrigins', async () => {
    const configTools: any[] = [
      {
        name: 'local_tool',
        description: 'Local tool',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => 'local',
      },
      {
        name: 'partner_tool',
        description: 'Partner tool',
        inputSchema: { type: 'object', properties: {} },
        origin: 'https://partner.example',
        exposedTo: ['https://app.example'],
      },
      {
        name: 'private_tool',
        description: 'Private cross-origin tool',
        inputSchema: { type: 'object', properties: {} },
        origin: 'https://private.example',
        exposedTo: [],
      },
    ];
    const { mc } = setup({}, { tools: configTools });

    expect((await mc.getTools()).map((tool: any) => tool.name)).toEqual(['local_tool']);
    expect(
      (await mc.getTools({ fromOrigins: ['https://partner.example'] })).map(
        (tool: any) => tool.name
      )
    ).toEqual(['local_tool', 'partner_tool']);
    expect(
      (await mc.getTools({ fromOrigins: ['https://private.example'] })).map(
        (tool: any) => tool.name
      )
    ).toEqual(['local_tool']);
    expect(
      (await mc.getTools({ fromOrigins: ['http://localhost:3000'] })).map(
        (tool: any) => tool.name
      )
    ).toEqual(['local_tool']);

    await expect(
      mc.getTools({ fromOrigins: ['http://evil.example'] })
    ).rejects.toMatchObject({ name: 'SecurityError' });
    await expect(mc.getTools({ fromOrigins: 'https://partner.example' as any })).rejects.toMatchObject({
      name: 'TypeError',
    });

    const partnerTools = await mc.getTools({ fromOrigins: ['https://partner.example'] });
    const partner = partnerTools.find((tool: any) => tool.name === 'partner_tool');
    expect(partner.origin).toBe('https://partner.example');
    expect(partner.source).toBeDefined();
  });

  it('waitForToolsUntil returns undefined and tracks settlement', async () => {
    const { mc } = setup();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });

    expect(mc.waitForToolsUntil(pending)).toBeUndefined();
    release();
    await pending;
    await Promise.resolve();
  });
});

describe('executeTool', () => {
  it('resolves to a JSON string for string, object and array results', async () => {
    const { mc } = setup();
    await mc.registerTool(makeTool({ name: 'returns_string', execute: vi.fn(async () => 'hello') }));
    await mc.registerTool(
      makeTool({ name: 'returns_object', execute: vi.fn(async () => ({ answer: 42 })) })
    );
    await mc.registerTool(
      makeTool({ name: 'returns_array', execute: vi.fn(async () => [1, 'two', true]) })
    );

    const tools = await mc.getTools();
    const byName = Object.fromEntries(tools.map((tool: any) => [tool.name, tool]));

    expect(await mc.executeTool(byName.returns_string)).toBe(JSON.stringify('hello'));
    expect(JSON.parse(await mc.executeTool(byName.returns_object))).toEqual({ answer: 42 });
    expect(JSON.parse(await mc.executeTool(byName.returns_array))).toEqual([1, 'two', true]);
  });

  it('stringifies an author-supplied MCP-style content payload without unwrapping it', async () => {
    const { mc } = setup();
    const payload = {
      content: [{ type: 'text', text: 'author payload' }],
      structuredContent: { value: 1 },
      isError: false,
    };
    await mc.registerTool(
      makeTool({ name: 'content_payload', execute: vi.fn(async () => payload) })
    );
    const [handle] = await mc.getTools();

    const text = await mc.executeTool(handle);
    expect(JSON.parse(text)).toEqual(payload);
  });

  it('passes omitted input as {} and applies schema defaults', async () => {
    const { mc } = setup();
    const execute = vi.fn(async (args: any) => args);
    await mc.registerTool(
      makeTool({
        name: 'with_defaults',
        inputSchema: {
          type: 'object',
          properties: { mode: { type: 'string', enum: ['a', 'b'], default: 'a' } },
        },
        execute,
      })
    );

    const [handle] = await mc.getTools();
    const result = await mc.executeTool(handle);
    expect(execute).toHaveBeenCalledWith({ mode: 'a' }, expect.objectContaining({ signal: expect.anything() }));
    expect(JSON.parse(result)).toEqual({ mode: 'a' });
  });

  it('rejects non-object input and schema violations with clear paths', async () => {
    const { mc } = setup();
    const execute = vi.fn(async (args: any) => args);
    await mc.registerTool(
      makeTool({
        name: 'validated_tool',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            count: { type: 'integer', minimum: 1, maximum: 5 },
            code: { type: 'string', pattern: '^[A-Z]{3}$' },
            profile: {
              type: 'object',
              properties: { name: { type: 'string' } },
              required: ['name'],
              additionalProperties: false,
            },
            tags: { type: 'array', items: { type: 'string' } },
          },
          required: ['text'],
          additionalProperties: false,
        },
        execute,
      })
    );
    const [handle] = await mc.getTools();

    await expect(mc.executeTool(handle, {} as any)).rejects.toThrow(/\$\.text/);
    await expect(mc.executeTool(handle, { text: 'x', count: 'nope' } as any)).rejects.toThrow(
      /\$\.count/
    );
    await expect(mc.executeTool(handle, { text: 'x', count: 9 } as any)).rejects.toThrow(
      /\$\.count/
    );
    await expect(mc.executeTool(handle, { text: 'x', code: 'abc' } as any)).rejects.toThrow(
      /\$\.code/
    );
    await expect(mc.executeTool(handle, { text: 'x', extra: true } as any)).rejects.toThrow(
      /\$\.extra/
    );
    await expect(mc.executeTool(handle, { text: 'x', profile: {} } as any)).rejects.toThrow(
      /\$\.profile\.name/
    );
    await expect(
      mc.executeTool(handle, { text: 'x', tags: ['ok', 2] } as any)
    ).rejects.toThrow(/\$\.tags\[1\]/);
    await expect(mc.executeTool(handle, 'not-an-object' as any)).rejects.toMatchObject({
      name: 'TypeError',
    });

    expect(execute).not.toHaveBeenCalled();
  });

  it('rejects stale handles even after a same-name re-registration', async () => {
    const { mc } = setup();
    const controller = new AbortController();
    await mc.registerTool(makeTool({ name: 'stale_tool', execute: async () => 'old' }), {
      signal: controller.signal,
    });
    const [oldHandle] = await mc.getTools();
    controller.abort();

    await mc.registerTool(makeTool({ name: 'stale_tool', execute: async () => 'new' }));
    const [newHandle] = await mc.getTools();
    expect(newHandle).not.toBe(oldHandle);

    await expect(mc.executeTool(oldHandle)).rejects.toMatchObject({ name: 'NotFoundError' });
    await expect(mc.executeTool({ name: 'stale_tool' } as any)).rejects.toMatchObject({
      name: 'NotFoundError',
    });
    expect(JSON.parse(await mc.executeTool(newHandle))).toBe('new');
  });

  it('fires toolactivated and toolcancel and passes an abortable derived signal', async () => {
    const { mc } = setup();
    const activated = vi.fn();
    const cancelled = vi.fn();
    mc.ontoolactivated = activated;
    mc.ontoolcancel = cancelled;

    let toolSignal: AbortSignal | undefined;
    const execute = vi.fn(
      (_args: any, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          toolSignal = options.signal;
          options.signal.addEventListener('abort', () => reject(options.signal.reason));
        })
    );
    await mc.registerTool(makeTool({ name: 'slow_tool', execute }));
    const [handle] = await mc.getTools();

    const outer = new AbortController();
    const pending = mc.executeTool(handle, {}, { signal: outer.signal });

    await vi.waitFor(() => expect(toolSignal).toBeDefined());
    outer.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(toolSignal?.aborted).toBe(true);
    expect(activated).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it('rejects an already-aborted execution signal without invoking execute', async () => {
    const { mc } = setup();
    const execute = vi.fn(async () => 'never');
    await mc.registerTool(makeTool({ name: 'not_run', execute }));
    const [handle] = await mc.getTools();
    const controller = new AbortController();
    controller.abort();

    await expect(mc.executeTool(handle, {}, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not cancel an in-flight execution when the registration signal aborts', async () => {
    const { mc } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    await mc.registerTool(
      makeTool({
        name: 'still_running',
        execute: async () => {
          await gate;
          return { finished: true };
        },
      }),
      { signal: controller.signal }
    );
    const [handle] = await mc.getTools();

    const pending = mc.executeTool(handle);
    controller.abort();
    release();

    expect(JSON.parse(await pending)).toEqual({ finished: true });
  });

  it('maps execute failures and unserializable results to OperationError', async () => {
    const { mc } = setup();
    const circular: any = {};
    circular.self = circular;

    await mc.registerTool(makeTool({ name: 'throws_tool', execute: async () => { throw new Error('secret'); } }));
    await mc.registerTool(makeTool({ name: 'undefined_tool', execute: async () => undefined }));
    await mc.registerTool(makeTool({ name: 'circular_tool', execute: async () => circular }));

    const tools = await mc.getTools();
    const byName = Object.fromEntries(tools.map((tool: any) => [tool.name, tool]));

    await expect(mc.executeTool(byName.throws_tool)).rejects.toMatchObject({
      name: 'OperationError',
    });
    await expect(mc.executeTool(byName.undefined_tool)).rejects.toMatchObject({
      name: 'OperationError',
    });
    await expect(mc.executeTool(byName.circular_tool)).rejects.toMatchObject({
      name: 'OperationError',
    });
  });
});

describe('server-backed catalog tools', () => {
  it('synthesizes an executor that POSTs {name,args} and returns JSON text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ success: true, result: 42, tool: 'search_skills' }));
    const environment = createHost({ fetch: fetchMock });
    const result = installWebMcpRuntime(environment.host, {
      tools: [
        {
          name: 'search_skills',
          title: 'Search skills',
          description: 'Search the skill catalog.',
          inputSchema: {
            type: 'object',
            properties: { keyword: { type: 'string' } },
            required: ['keyword'],
          },
        },
      ],
      invokePath: '/custom/invoke',
    });
    const modelContext = result.modelContext;

    const [handle] = await modelContext.getTools();
    const text = await modelContext.executeTool(handle, { keyword: 'docker' });

    expect(JSON.parse(text)).toEqual({ success: true, result: 42, tool: 'search_skills' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/custom/invoke');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ name: 'search_skills', args: { keyword: 'docker' } });
    expect(init.signal.aborted).toBe(false);
  });

  it('returns the whole response including content without unwrapping it', async () => {
    const response = {
      content: [{ type: 'text', text: 'bridge payload' }],
      structuredContent: { ok: true },
      isError: false,
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, { ok: false, status: 400 }));
    const environment = createHost({ fetch: fetchMock });
    const result = installWebMcpRuntime(environment.host, {
      tools: [{ name: 'bridge_tool', description: 'Bridge', inputSchema: { type: 'object', properties: {} } }],
    });
    const [handle] = await result.modelContext.getTools();

    const text = await result.modelContext.executeTool(handle, {});
    expect(JSON.parse(text)).toEqual(response);
  });

  it('maps fetch/parse failures to OperationError', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const environment = createHost({ fetch: fetchMock });
    const result = installWebMcpRuntime(environment.host, {
      tools: [{ name: 'broken_tool', description: 'Broken', inputSchema: { type: 'object', properties: {} } }],
    });
    const [handle] = await result.modelContext.getTools();

    await expect(result.modelContext.executeTool(handle, {})).rejects.toMatchObject({
      name: 'OperationError',
    });
  });

  it('validates catalog schemas before invoking the network', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: true }));
    const environment = createHost({ fetch: fetchMock });
    const result = installWebMcpRuntime(environment.host, {
      tools: [
        {
          name: 'needs_keyword',
          description: 'Needs a keyword',
          inputSchema: {
            type: 'object',
            properties: { keyword: { type: 'string' } },
            required: ['keyword'],
          },
        },
      ],
    });
    const [handle] = await result.modelContext.getTools();

    await expect(result.modelContext.executeTool(handle, {})).rejects.toThrow(/\$\.keyword/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('permissions policy', () => {
  it('rejects register/getTools/execute with NotAllowedError when tools is disabled', async () => {
    let toolsAllowed = true;
    const policy = {
      allowsFeature: vi.fn((feature: string) => (feature === 'tools' ? toolsAllowed : true)),
    };
    const { mc } = setup({ permissionsPolicy: policy });

    const tool = makeTool({ name: 'policy_tool' });
    await mc.registerTool(tool);
    const [handle] = await mc.getTools();

    toolsAllowed = false;
    await expect(mc.registerTool(makeTool({ name: 'blocked_tool' }))).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    await expect(mc.getTools()).rejects.toMatchObject({ name: 'NotAllowedError' });
    await expect(mc.executeTool(handle)).rejects.toMatchObject({ name: 'NotAllowedError' });
  });

  it('accepts a document.permissionsPolicy denial', async () => {
    const environment = createHost();
    environment.document.permissionsPolicy = {
      allowsFeature: (feature: string) => feature !== 'tools',
    };
    const result = installWebMcpRuntime(environment.host, { tools: [] });

    await expect(result.modelContext.registerTool(makeTool())).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
  });

  it('rejects registration in a cross-origin iframe without allow="tools"', async () => {
    const blocked = setup({ isCrossOriginIframe: true });
    await expect(blocked.mc.registerTool(makeTool())).rejects.toMatchObject({
      name: 'NotAllowedError',
    });

    const allowed = setup({
      isCrossOriginIframe: true,
      permissionsPolicy: { allowsFeature: () => true },
    });
    await expect(allowed.mc.registerTool(makeTool())).resolves.toBeUndefined();
  });
});

describe('legacy aliases', () => {
  it('defines navigator.modelContext as a non-enumerable, configurable alias', async () => {
    const environment = setup();
    const descriptor = Object.getOwnPropertyDescriptor(environment.navigator, 'modelContext');

    expect(descriptor).toBeDefined();
    expect(descriptor?.enumerable).toBe(false);
    expect(descriptor?.configurable).toBe(true);
    expect(descriptor?.value).toBe(environment.mc);

    const tool = makeTool({ name: 'legacy_tool', execute: async () => ({ legacy: true }) });
    await environment.mc.registerTool(tool);
    const text = await environment.mc.callTool('legacy_tool', {});
    expect(JSON.parse(text)).toEqual({ legacy: true });
    expect(Object.prototype.propertyIsEnumerable.call(environment.mc, 'callTool')).toBe(false);
  });

  it('can disable the alias and callTool', () => {
    const environment = setup({}, { legacyAlias: false });
    expect('modelContext' in environment.navigator).toBe(false);
    expect(environment.mc.callTool).toBeUndefined();
  });

  it('does not shadow a native navigator.modelContext', () => {
    const environment = createHost();
    const nativeAlias = { native: true };
    environment.navigator.modelContext = nativeAlias;
    const result = installWebMcpRuntime(environment.host, { tools: [] });

    expect(result.installed).toBe(true);
    expect(environment.navigator.modelContext).toBe(nativeAlias);
    expect(environment.document.modelContext).not.toBe(nativeAlias);
  });
});

describe('declarative form extension (non-normative, opt-in)', () => {
  function makeDeclarativeForm() {
    const submit = vi.fn();
    const titleField: any = {
      tagName: 'INPUT',
      value: '',
      getAttribute(name: string) {
        if (name === 'name') return 'title';
        if (name === 'type') return 'text';
        if (name === 'toolparamdescription') return 'A title for the document';
        return null;
      },
      hasAttribute(name: string) {
        return name === 'required';
      },
    };
    const submitButton: any = { click: () => submit() };
    const form: any = {
      tagName: 'FORM',
      isConnected: true,
      getAttribute(name: string) {
        if (name === 'toolname') return 'fill_title';
        if (name === 'tooldescription') return 'Fill the document title';
        return null;
      },
      hasAttribute(name: string) {
        return name === 'toolautosubmit';
      },
      querySelectorAll(selector: string) {
        return selector === '[name]' ? [titleField] : [];
      },
      querySelector(selector: string) {
        if (selector === '[name="title"]') return titleField;
        if (selector === '[type="submit"]') return submitButton;
        return null;
      },
      submit,
    };
    return { form, titleField, submit };
  }

  it('does not scan forms by default', async () => {
    const environment = createHost();
    const { form } = makeDeclarativeForm();
    environment.document.querySelectorAll = vi.fn((selector: string) =>
      selector === 'form[toolname]' ? [form] : []
    );
    const result = installWebMcpRuntime(environment.host, { tools: [] });

    expect(await result.modelContext.getTools()).toEqual([]);
  });

  it('synthesizes and executes a form tool when enabled', async () => {
    const environment = createHost();
    const { form, titleField, submit } = makeDeclarativeForm();
    environment.document.querySelectorAll = vi.fn((selector: string) =>
      selector === 'form[toolname]' ? [form] : []
    );
    const result = installWebMcpRuntime(environment.host, {
      tools: [],
      declarativeForms: true,
    });

    const [handle] = await result.modelContext.getTools();
    expect(handle.name).toBe('fill_title');
    expect(handle.inputSchema).toEqual({
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A title for the document' },
      },
      required: ['title'],
      additionalProperties: false,
    });

    const text = await result.modelContext.executeTool(handle, { title: 'Hello' });
    expect(JSON.parse(text)).toEqual({ submitted: true, form: 'fill_title' });
    expect(titleField.value).toBe('Hello');
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('validateArgs', () => {
  it('accepts matching values and applies defaults without mutating input', () => {
    const input = { name: 'Ada', tags: ['one'] };
    const result = validateArgs(
      {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 2 },
          tags: { type: 'array', items: { type: 'string' } },
          limit: { type: 'integer', default: 10 },
        },
        required: ['name'],
      },
      input
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ name: 'Ada', tags: ['one'], limit: 10 });
    }
    expect(input).toEqual({ name: 'Ada', tags: ['one'] });
  });

  it('reports type, required, enum, bounds and pattern errors with paths', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 3, maxLength: 5, pattern: '^[a-z]+$' },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        count: { type: 'integer', minimum: 1, maximum: 10 },
      },
      required: ['name', 'mode'],
      additionalProperties: false,
    };

    const result = validateArgs(schema, {
      name: 'AB',
      mode: 'wrong',
      count: 0,
      extra: true,
    });

    expect(result.ok).toBe(false);
    if (result.ok === false) {
      expect(result.errors.join('\n')).toMatch(/\$\.name/);
      expect(result.errors.join('\n')).toMatch(/\$\.mode/);
      expect(result.errors.join('\n')).toMatch(/\$\.count/);
      expect(result.errors.join('\n')).toMatch(/\$\.extra/);
    }

    const missing = validateArgs(schema, { name: 'abc' });
    expect(missing.ok).toBe(false);
    if (missing.ok === false) {
      expect(missing.errors.join('\n')).toContain('$.mode: missing required property');
    }
  });

  it('validates nested objects, arrays and additionalProperties: false', () => {
    const schema = {
      type: 'object',
      properties: {
        user: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            roles: { type: 'array', items: { type: 'string' }, minItems: 1 },
          },
          required: ['name'],
          additionalProperties: false,
        },
        matrix: {
          type: 'array',
          items: { type: 'array', items: { type: 'number' } },
        },
      },
      required: ['user'],
    };

    const result = validateArgs(schema, {
      user: { name: 7, roles: ['admin', 2], extra: true },
      matrix: [[1, 2], [3, 'four']],
    });

    expect(result.ok).toBe(false);
    if (result.ok === false) {
      const output = result.errors.join('\n');
      expect(output).toMatch(/\$\.user\.name/);
      expect(output).toMatch(/\$\.user\.roles\[1\]/);
      expect(output).toMatch(/\$\.user\.extra/);
      expect(output).toMatch(/\$\.matrix\[1\]\[1\]/);
    }
  });

  it('supports root arrays, boolean schemas and const', () => {
    expect(validateArgs({ type: 'array', items: { type: 'integer' } }, [1, 2]).ok).toBe(true);
    expect(validateArgs({ type: 'array', items: { type: 'integer' } }, [1, '2']).ok).toBe(false);
    expect(validateArgs(true, { anything: true }).ok).toBe(true);
    expect(validateArgs(false, {}).ok).toBe(false);
    expect(validateArgs({ const: 'fixed' }, 'fixed').ok).toBe(true);
    expect(validateArgs({ const: 'fixed' }, 'other').ok).toBe(false);
  });

  it('assertValidArgs throws a TypeError with the validation errors attached', () => {
    expect(() =>
      assertValidArgs(
        { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        {}
      )
    ).toThrow(TypeError);

    try {
      assertValidArgs(
        { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        {}
      );
    } catch (error: any) {
      expect(error.message).toContain('$.name');
      expect(error.errors).toEqual(['$.name: missing required property']);
    }
  });
});
