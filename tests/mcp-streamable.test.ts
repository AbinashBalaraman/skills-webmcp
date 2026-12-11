import { once } from 'node:events';
import http from 'node:http';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { McpSessionStore } from '../server/mcp/session-store.js';
import {
  LATEST_PROTOCOL_VERSION,
  createMcpRouter,
  type McpRpcEngine,
  type StreamableHttpOptions,
} from '../server/mcp/streamable-http.js';

interface RecordedCall {
  body: any;
  clientIp?: string;
}

/**
 * Canned engine. Deliberately reports an old protocol version from
 * initialize so tests prove the transport overwrites it with the negotiated
 * version.
 */
class FakeEngine implements McpRpcEngine {
  readonly calls: RecordedCall[] = [];

  async handleRpcRequest(body: any, clientIp?: string): Promise<any> {
    this.calls.push({ body, clientIp });

    switch (body?.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id: body.id ?? null,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'fake-engine', version: '0.0.0' },
            instructions: 'fake instructions',
          },
        };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id: body.id ?? null,
          result: { tools: [{ name: 'echo', description: 'Echo input' }] },
        };
      case 'notifications/initialized':
        return undefined;
      case 'test/error':
        return {
          jsonrpc: '2.0',
          id: body.id ?? null,
          error: { code: -32000, message: 'engine boom' },
        };
      default:
        return {
          jsonrpc: '2.0',
          id: body.id ?? null,
          error: { code: -32601, message: 'Method not found' },
        };
    }
  }
}

type AppOptions = Partial<Omit<StreamableHttpOptions, 'engine' | 'sessions'>>;

function makeApp(options: AppOptions = {}) {
  const engine = new FakeEngine();
  const sessions = new McpSessionStore();
  const app = express();
  app.use('/mcp', createMcpRouter({ engine, sessions, ...options }));
  return { app, engine, sessions };
}

function initializeBody(protocolVersion = '2025-06-18') {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion,
      clientInfo: { name: 'vitest', version: '1.0.0' },
      capabilities: {},
    },
  };
}

async function initialize(app: express.Express, protocolVersion = '2025-06-18') {
  const response = await request(app)
    .post('/mcp')
    .set('Accept', 'application/json')
    .send(initializeBody(protocolVersion))
    .expect(200);

  const sessionId = response.headers['mcp-session-id'];
  expect(typeof sessionId).toBe('string');
  return { response, sessionId: sessionId as string };
}

function toolsListBody(id: number = 2) {
  return { jsonrpc: '2.0', id, method: 'tools/list', params: {} };
}

describe('MCP Streamable HTTP transport', () => {
  it('initializes a session, negotiates the protocol, and forces the result version', async () => {
    const { app, engine, sessions } = makeApp();
    const { response, sessionId } = await initialize(app, '2025-06-18');

    expect(response.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(response.body.result.protocolVersion).toBe('2025-06-18');
    expect(response.body.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(response.body.result.serverInfo.name).toBe('fake-engine');
    expect(response.body.result.instructions).toBe('fake instructions');

    const session = sessions.get(sessionId);
    expect(session).toBeDefined();
    expect(session?.protocolVersion).toBe('2025-06-18');
    expect(session?.clientInfo).toEqual({ name: 'vitest', version: '1.0.0' });
    expect(engine.calls).toHaveLength(1);
  });

  it('falls back to the latest protocol version for an unsupported request', async () => {
    const { app, sessions } = makeApp();
    const { response, sessionId } = await initialize(app, '2099-01-01');

    expect(response.headers['mcp-protocol-version']).toBe(LATEST_PROTOCOL_VERSION);
    expect(response.body.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    expect(sessions.get(sessionId)?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('serves tools/list for a valid session and echoes protocol headers', async () => {
    const { app, engine } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .set('MCP-Protocol-Version', '2025-06-18')
      .send(toolsListBody())
      .expect(200);

    expect(response.headers['mcp-session-id']).toBe(sessionId);
    expect(response.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(response.body.result.tools).toEqual([
      { name: 'echo', description: 'Echo input' },
    ]);
    expect(engine.calls.at(-1)?.body.method).toBe('tools/list');
  });

  it('returns 202 with an empty body for notifications', async () => {
    const { app, engine } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      .expect(202);

    expect(response.text).toBe('');
    expect(engine.calls.at(-1)?.body.method).toBe('notifications/initialized');
  });

  it('rejects a request without a session with 400', async () => {
    const { app } = makeApp();
    const response = await request(app).post('/mcp').send(toolsListBody()).expect(400);

    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    });
  });

  it('rejects an unknown session with 404', async () => {
    const { app } = makeApp();
    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', 'does-not-exist')
      .send(toolsListBody())
      .expect(404);

    expect(response.body.error.message).toContain('Session not found');
  });

  it('rejects an unsupported MCP-Protocol-Version header with 400', async () => {
    const { app } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .set('MCP-Protocol-Version', '2099-01-01')
      .send(toolsListBody())
      .expect(400);

    expect(response.body.error.message).toContain('Unsupported MCP-Protocol-Version');
  });

  it('rejects JSON-RPC batches with 400', async () => {
    const { app } = makeApp();
    const response = await request(app)
      .post('/mcp')
      .send([toolsListBody(1), toolsListBody(2)])
      .expect(400);

    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32600,
        message: 'JSON-RPC batching is not supported in MCP 2025-06-18+',
      },
    });
  });

  it('rejects malformed JSON with a JSON-RPC parse error', async () => {
    const { app } = makeApp();
    const response = await request(app)
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .send('{"jsonrpc":"2.0",')
      .expect(400);

    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700 },
    });
  });

  it('requires a session for notifications too (initialize is the only exception)', async () => {
    const { app } = makeApp();
    await request(app)
      .post('/mcp')
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      .expect(400);
  });

  it('deletes a session and rejects reuse afterwards', async () => {
    const { app, sessions } = makeApp();
    const { sessionId } = await initialize(app);

    await request(app)
      .delete('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .expect(200);

    expect(sessions.get(sessionId)).toBeUndefined();

    await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .send(toolsListBody())
      .expect(404);
  });

  it('returns 404 when deleting an unknown session', async () => {
    const { app } = makeApp();
    await request(app)
      .delete('/mcp')
      .set('Mcp-Session-Id', 'already-gone')
      .expect(404);
  });

  it('rejects disallowed browser origins and reflects allowed ones', async () => {
    const { app } = makeApp({ allowedOrigins: ['https://trusted.example'] });

    const rejected = await request(app)
      .post('/mcp')
      .set('Origin', 'https://evil.example')
      .send(initializeBody())
      .expect(403);
    expect(rejected.body.error.message).toContain('Origin');
    expect(rejected.headers['access-control-allow-origin']).toBeUndefined();

    const allowed = await request(app)
      .post('/mcp')
      .set('Origin', 'https://trusted.example')
      .send(initializeBody())
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://trusted.example');

    // localhost on any port remains allowed by the default policy.
    const localhost = await request(app)
      .post('/mcp')
      .set('Origin', 'http://localhost:5173')
      .send(initializeBody())
      .expect(200);
    expect(localhost.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('frames a POST response as SSE when the client accepts text/event-stream', async () => {
    const { app } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .set('Accept', 'application/json, text/event-stream')
      .send(toolsListBody())
      .expect(200);

    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.text).toMatch(/^event: message\ndata: /);
    expect(response.text.endsWith('\n\n')).toBe(true);

    const dataLine = response.text
      .split('\n')
      .find((line) => line.startsWith('data: '));
    expect(dataLine).toBeDefined();
    const payload = JSON.parse(dataLine!.slice('data: '.length));
    expect(payload.result.tools[0].name).toBe('echo');
  });

  it('rejects a POST whose Accept names neither JSON nor SSE with 400', async () => {
    const { app } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .set('Accept', 'text/html')
      .send(toolsListBody())
      .expect(400);

    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    });
  });

  it('rejects GET without an SSE Accept header using 405 and Allow', async () => {
    const { app } = makeApp();
    const response = await request(app).get('/mcp').expect(405);

    expect(response.headers.allow).toBe('POST, GET, DELETE');
    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    });
  });

  it('opens a GET SSE stream with an initial comment', async () => {
    const { app } = makeApp();
    const server = app.listen(0);
    await once(server, 'listening');

    try {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('expected a TCP server address');
      }

      const received = await new Promise<{
        status: number;
        contentType: string | undefined;
        body: string;
      }>((resolve, reject) => {
        const req = http.get(
          {
            port: address.port,
            path: '/mcp',
            headers: { Accept: 'text/event-stream' },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              body += chunk;
              if (body.includes(': connected')) {
                resolve({
                  status: res.statusCode ?? 0,
                  contentType: res.headers['content-type'],
                  body,
                });
                req.destroy();
              }
            });
          },
        );

        req.on('error', (error: NodeJS.ErrnoException) => {
          // Destroying the request after the assertion can surface ECONNRESET.
          if (error.code !== 'ECONNRESET') {
            reject(error);
          }
        });
        req.setTimeout(5_000, () => {
          req.destroy();
          reject(new Error('timed out waiting for SSE comment'));
        });
      });

      expect(received.status).toBe(200);
      expect(received.contentType).toContain('text/event-stream');
      expect(received.body).toContain(': connected');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('answers OPTIONS with 204, Allow, and an echoed CORS origin', async () => {
    const { app } = makeApp({ allowedOrigins: ['https://trusted.example'] });
    const response = await request(app)
      .options('/mcp')
      .set('Origin', 'https://trusted.example')
      .expect(204);

    expect(response.headers.allow).toBe('POST, GET, DELETE, OPTIONS');
    expect(response.headers['access-control-allow-origin']).toBe('https://trusted.example');
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-headers']).toContain('Mcp-Session-Id');
    expect(response.text).toBe('');
  });

  it('rejects non-JSON content types with 400', async () => {
    const { app } = makeApp();
    const response = await request(app)
      .post('/mcp')
      .set('Content-Type', 'text/plain')
      .send('not json')
      .expect(400);

    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    });
  });

  it('rejects bodies over maxBodyBytes with 413', async () => {
    const { app } = makeApp({ maxBodyBytes: 64 });
    const response = await request(app)
      .post('/mcp')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', padding: 'x'.repeat(500) },
      })
      .expect(413);

    expect(response.body.error.code).toBe(-32600);
  });

  it('passes engine JSON-RPC errors through with HTTP 200', async () => {
    const { app } = makeApp();
    const { sessionId } = await initialize(app);

    const response = await request(app)
      .post('/mcp')
      .set('Mcp-Session-Id', sessionId)
      .send({ jsonrpc: '2.0', id: 7, method: 'test/error' })
      .expect(200);

    expect(response.body).toMatchObject({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32000, message: 'engine boom' },
    });
  });
});

describe('McpSessionStore', () => {
  it('expires sessions after the idle TTL', () => {
    let now = 1_000;
    const store = new McpSessionStore({ ttlMs: 100, now: () => now });
    const session = store.create('2025-11-25');

    now += 99;
    expect(store.get(session.id)).toBeDefined();

    now += 1;
    expect(store.get(session.id)).toBeUndefined();
    expect(store.size()).toBe(0);
  });

  it('refreshes the idle timeout on touch', () => {
    let now = 0;
    const store = new McpSessionStore({ ttlMs: 100, now: () => now });
    const session = store.create('2025-06-18');

    now = 80;
    expect(store.touch(session.id)).toBe(true);

    now = 150;
    expect(store.get(session.id)).toBeDefined();

    now = 180;
    expect(store.get(session.id)).toBeUndefined();
    expect(store.touch(session.id)).toBe(false);
  });

  it('evicts the oldest session when at capacity', () => {
    let now = 0;
    const store = new McpSessionStore({ ttlMs: 60_000, maxSessions: 2, now: () => now });

    const oldest = store.create('2025-11-25');
    now = 1;
    const middle = store.create('2025-06-18');
    now = 2;
    const newest = store.create('2025-03-26');

    expect(store.size()).toBe(2);
    expect(store.get(oldest.id)).toBeUndefined();
    expect(store.get(middle.id)).toBeDefined();
    expect(store.get(newest.id)).toBeDefined();
  });

  it('returns false when deleting an unknown or expired session', () => {
    let now = 0;
    const store = new McpSessionStore({ ttlMs: 10, now: () => now });
    const session = store.create('2025-11-25');

    expect(store.delete('missing')).toBe(false);

    now = 10;
    expect(store.delete(session.id)).toBe(false);
    expect(store.size()).toBe(0);
  });
});
