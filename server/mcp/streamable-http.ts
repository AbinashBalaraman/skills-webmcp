import express from 'express';
import { McpSessionStore, type McpSession } from './session-store.js';

/** Protocol versions this transport understands, newest first. */
export const MCP_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

/** Protocol version negotiated when a client requests an unknown version. */
export const LATEST_PROTOCOL_VERSION = '2025-11-25';

type SupportedProtocolVersion = (typeof MCP_PROTOCOL_VERSIONS)[number];

/**
 * Minimal RPC surface required by the transport. The application supplies the
 * implementation; the transport only deals with HTTP framing, sessions, and
 * protocol-version negotiation.
 */
export interface McpRpcEngine {
  handleRpcRequest(body: any, clientIp?: string): Promise<any>;
}

/** Options for {@link createMcpRouter}. */
export interface StreamableHttpOptions {
  /** Application RPC engine invoked for every JSON-RPC message. */
  engine: McpRpcEngine;
  /** Session store to use. A private store is created when omitted. */
  sessions?: McpSessionStore;
  /**
   * Browser origins allowed to call the endpoint. A function receives the
   * raw Origin value and the request. String entries are exact origins.
   * The default policy always allows `localhost` / `127.0.0.1` on any port;
   * configured string entries are allowed in addition to that default.
   */
  allowedOrigins?: string[] | ((origin: string, req: any) => boolean);
  /** Maximum accepted request body size in bytes. Defaults to 1 MiB. */
  maxBodyBytes?: number;
  /** Idle timeout for sessions created by this router. Defaults to 30 minutes. */
  sessionTtlMs?: number;
  /** Router-relative path for the MCP endpoint. Defaults to `/`. */
  path?: string;
}

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  [key: string]: unknown;
  jsonrpc: '2.0';
  method: string;
  id?: JsonRpcId;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const ALLOWED_METHODS = 'POST, GET, DELETE, OPTIONS';
const ALLOWED_REQUEST_HEADERS =
  'Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID';

const JSON_RPC_INVALID_REQUEST = -32600;
const JSON_RPC_INVALID_PARAMS = -32602;
const JSON_RPC_INTERNAL_ERROR = -32603;
const JSON_RPC_PARSE_ERROR = -32700;

const INITIALIZE_METHOD = 'initialize';

function debug(...args: unknown[]): void {
  if (process.env.MCP_DEBUG === '1') {
    console.error('[mcp-streamable]', ...args);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSupportedProtocolVersion(value: string): value is SupportedProtocolVersion {
  return (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(value);
}

function normalizeEndpointPath(path: string | undefined): string {
  if (path === undefined || path.length === 0) {
    return '/';
  }
  const withLeadingSlash = path.startsWith('/') ? path : `/${path}`;
  return withLeadingSlash.length > 1 && withLeadingSlash.endsWith('/')
    ? withLeadingSlash.slice(0, -1)
    : withLeadingSlash;
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isJsonContentType(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return value.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}

function acceptIncludes(req: express.Request, mediaType: string): boolean {
  const accept = firstHeaderValue(req.headers.accept);
  if (accept === undefined) {
    return false;
  }
  return accept
    .split(',')
    .some((part) => part.split(';', 1)[0]?.trim().toLowerCase() === mediaType);
}

type PostAcceptMode = 'json' | 'sse' | 'unacceptable';

/**
 * MCP POSTs must accept both JSON and SSE responses. A missing Accept header
 * falls back to JSON; explicit SSE wins when offered; anything that names
 * neither usable media type is rejected with 400.
 */
function negotiatePostAccept(req: express.Request): PostAcceptMode {
  const accept = firstHeaderValue(req.headers.accept);
  if (accept === undefined || accept.trim().length === 0) {
    return 'json';
  }

  const mediaTypes = accept
    .split(',')
    .map((part) => part.split(';', 1)[0]?.trim().toLowerCase());

  if (mediaTypes.includes('text/event-stream')) {
    return 'sse';
  }
  if (mediaTypes.includes('application/json')) {
    return 'json';
  }
  if (mediaTypes.some((type) => type === '*/*' || type === 'application/*')) {
    return 'json';
  }
  return 'unacceptable';
}

/**
 * Validate `MCP-Protocol-Version` on requests after initialize. The header is
 * required by the spec, but absent headers are accepted for compatibility
 * (the session still carries the negotiated version). Returns `false` after
 * writing a 400 response.
 */
function validateProtocolHeader(req: express.Request, res: express.Response): boolean {
  const protocolHeader = req.get('MCP-Protocol-Version')?.trim();
  if (protocolHeader === undefined || protocolHeader.length === 0) {
    debug('MCP-Protocol-Version absent; accepting for compatibility');
    return true;
  }
  if (!isSupportedProtocolVersion(protocolHeader)) {
    sendJsonRpcError(
      res,
      400,
      JSON_RPC_INVALID_REQUEST,
      `Unsupported MCP-Protocol-Version: ${protocolHeader}`,
    );
    return false;
  }
  return true;
}

function exceedsBodyLimit(req: express.Request, maxBodyBytes: number): boolean {
  const raw = firstHeaderValue(req.headers['content-length']);
  if (raw === undefined) {
    return false;
  }
  const length = Number(raw);
  return Number.isFinite(length) && length > maxBodyBytes;
}

function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim();
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return false;
    }
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

function isOriginAllowed(
  origin: string,
  req: express.Request,
  allowedOrigins: StreamableHttpOptions['allowedOrigins'],
): boolean {
  if (typeof allowedOrigins === 'function') {
    try {
      return allowedOrigins(origin, req) === true;
    } catch (error) {
      debug('allowedOrigins predicate threw', error);
      return false;
    }
  }

  const normalized = normalizeOrigin(origin);
  if (
    allowedOrigins?.some((entry) => normalizeOrigin(entry) === normalized) === true
  ) {
    return true;
  }

  return isLocalhostOrigin(origin);
}

function sendJsonRpcError(
  res: express.Response,
  status: number,
  code: number,
  message: string,
): void {
  res.status(status);
  res.type('application/json');
  res.json({
    jsonrpc: '2.0',
    id: null,
    error: { code, message },
  });
}

function setSessionHeaders(res: express.Response, session: McpSession): void {
  res.setHeader('Mcp-Session-Id', session.id);
  res.setHeader('MCP-Protocol-Version', session.protocolVersion);
}

function setSseHeaders(res: express.Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
}

function sendRpcResponse(
  res: express.Response,
  payload: unknown,
  acceptMode: PostAcceptMode,
): void {
  if (acceptMode === 'sse') {
    res.status(200);
    setSseHeaders(res);
    res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    res.end();
    return;
  }

  res.status(200);
  res.type('application/json');
  res.json(payload);
}

function validateEnvelope(
  input: unknown,
): { ok: true; value: JsonRpcRequest } | { ok: false; message: string } {
  if (!isRecord(input)) {
    return { ok: false, message: 'Invalid Request: body must be a JSON object' };
  }
  if (input.jsonrpc !== '2.0') {
    return { ok: false, message: 'Invalid Request: jsonrpc must be "2.0"' };
  }
  if (typeof input.method !== 'string' || input.method.length === 0) {
    return { ok: false, message: 'Invalid Request: method must be a non-empty string' };
  }
  if ('id' in input) {
    const id = input.id;
    if (id !== null && typeof id !== 'string' && typeof id !== 'number') {
      return { ok: false, message: 'Invalid Request: id must be a string, number, or null' };
    }
  }
  return { ok: true, value: input as JsonRpcRequest };
}

function readClientInfo(params: unknown): McpSession['clientInfo'] | undefined {
  if (!isRecord(params) || !isRecord(params.clientInfo)) {
    return undefined;
  }

  const { name, version } = params.clientInfo;
  const clientInfo: NonNullable<McpSession['clientInfo']> = {};
  if (typeof name === 'string') {
    clientInfo.name = name;
  }
  if (typeof version === 'string') {
    clientInfo.version = version;
  }
  return clientInfo;
}

function isErrorResponse(response: unknown): boolean {
  return isRecord(response) && response.error !== undefined && response.error !== null;
}

/**
 * Force the negotiated protocol version into an initialize result. The engine
 * sees the client's requested version in `params.protocolVersion`; the
 * transport is authoritative about what was actually negotiated, so it
 * overwrites `result.protocolVersion` (and fills in required fields if the
 * engine omitted them).
 */
function applyNegotiatedProtocol(response: unknown, protocolVersion: string): unknown {
  if (!isRecord(response) || isErrorResponse(response)) {
    return response;
  }

  const existingResult = isRecord(response.result) ? response.result : {};
  const capabilities = isRecord(existingResult.capabilities)
    ? existingResult.capabilities
    : {};
  const serverInfo = isRecord(existingResult.serverInfo)
    ? existingResult.serverInfo
    : { name: 'mcp-server', version: '0.0.0' };

  return {
    ...response,
    result: {
      ...existingResult,
      protocolVersion,
      capabilities,
      serverInfo,
    },
  };
}

function normalizeEngineResponse(response: unknown, id: JsonRpcId | undefined): unknown {
  if (response === undefined || response === null) {
    return {
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code: JSON_RPC_INTERNAL_ERROR, message: 'Internal error: engine returned no response' },
    };
  }
  return response;
}

function isNotification(request: JsonRpcRequest): boolean {
  return !('id' in request) || request.id === undefined;
}

/**
 * Create an Express router implementing the MCP 2025-11-25 Streamable HTTP
 * transport.
 *
 * The router is mount-relative: it registers on `/` (or `options.path`) and
 * never bakes in an application-specific prefix such as `/api/mcp`. Mount it
 * with `app.use('/mcp', createMcpRouter({ engine }))`.
 */
export function createMcpRouter(opts: StreamableHttpOptions): express.Router {
  const router = express.Router();
  const engine = opts.engine;
  const sessions =
    opts.sessions ??
    new McpSessionStore(
      opts.sessionTtlMs === undefined ? {} : { ttlMs: opts.sessionTtlMs },
    );
  const maxBodyBytes = Math.max(
    1,
    Math.floor(opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES),
  );
  const endpointPath = normalizeEndpointPath(opts.path);

  // Origin enforcement / CORS. Requests without an Origin (CLI clients,
  // server-to-server) are allowed; browser origins must be on the allowlist.
  router.use((req, res, next) => {
    res.vary('Origin');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');

    const origin = req.get('Origin');
    if (origin !== undefined) {
      if (!isOriginAllowed(origin, req, opts.allowedOrigins)) {
        debug('rejected origin', origin);
        sendJsonRpcError(res, 403, JSON_RPC_INVALID_REQUEST, 'Origin is not allowed');
        return;
      }
      // Echo only an explicitly allowed origin; never use a wildcard.
      res.setHeader('Access-Control-Allow-Origin', origin);
    }

    next();
  });

  const jsonParser = express.json({
    limit: maxBodyBytes,
    strict: false,
    type: (req: express.Request) =>
      isJsonContentType(firstHeaderValue(req.headers['content-type'])),
  });

  router.post(endpointPath, jsonParser, async (req, res) => {
    try {
      if (exceedsBodyLimit(req, maxBodyBytes)) {
        sendJsonRpcError(
          res,
          413,
          JSON_RPC_INVALID_REQUEST,
          `Request body exceeds ${maxBodyBytes} bytes`,
        );
        return;
      }

      if (!isJsonContentType(firstHeaderValue(req.headers['content-type']))) {
        sendJsonRpcError(
          res,
          400,
          JSON_RPC_INVALID_REQUEST,
          'Content-Type must be application/json',
        );
        return;
      }

      const rawBody: unknown = req.body;
      if (Array.isArray(rawBody)) {
        sendJsonRpcError(
          res,
          400,
          JSON_RPC_INVALID_REQUEST,
          'JSON-RPC batching is not supported in MCP 2025-06-18+',
        );
        return;
      }

      const validated = validateEnvelope(rawBody);
      if ('message' in validated) {
        sendJsonRpcError(res, 400, JSON_RPC_INVALID_REQUEST, validated.message);
        return;
      }

      const request = validated.value;
      const clientIp = req.ip ?? req.socket.remoteAddress;
      const initialize = request.method === INITIALIZE_METHOD;

      let negotiatedVersion: SupportedProtocolVersion | undefined;
      let clientInfo: McpSession['clientInfo'];
      let session: McpSession | undefined;

      if (initialize) {
        const params = isRecord(request.params) ? request.params : undefined;
        const requestedVersion = params?.protocolVersion;
        if (typeof requestedVersion !== 'string' || requestedVersion.length === 0) {
          sendJsonRpcError(
            res,
            400,
            JSON_RPC_INVALID_PARAMS,
            'Invalid params: initialize requires params.protocolVersion',
          );
          return;
        }

        negotiatedVersion = isSupportedProtocolVersion(requestedVersion)
          ? requestedVersion
          : LATEST_PROTOCOL_VERSION;
        clientInfo = readClientInfo(params);
        res.setHeader('MCP-Protocol-Version', negotiatedVersion);
      } else {
        const sessionId = req.get('Mcp-Session-Id')?.trim();
        if (sessionId === undefined || sessionId.length === 0) {
          sendJsonRpcError(
            res,
            400,
            JSON_RPC_INVALID_REQUEST,
            'Missing Mcp-Session-Id header',
          );
          return;
        }

        session = sessions.get(sessionId);
        if (session === undefined) {
          sendJsonRpcError(res, 404, JSON_RPC_INVALID_REQUEST, 'Session not found');
          return;
        }
        sessions.touch(sessionId);
        setSessionHeaders(res, session);

        if (!validateProtocolHeader(req, res)) {
          return;
        }
      }

      const acceptMode = negotiatePostAccept(req);
      if (acceptMode === 'unacceptable') {
        sendJsonRpcError(
          res,
          400,
          JSON_RPC_INVALID_REQUEST,
          'Accept must include application/json or text/event-stream',
        );
        return;
      }

      if (isNotification(request)) {
        // Notifications have no response in JSON-RPC. Even a failed engine call
        // must not turn into a JSON body, so errors are swallowed after logging.
        try {
          await engine.handleRpcRequest(request, clientIp);
        } catch (error) {
          debug('engine threw while handling notification', error);
        }

        if (initialize && negotiatedVersion !== undefined) {
          session = sessions.create(negotiatedVersion, clientInfo);
          setSessionHeaders(res, session);
        }

        res.status(202).end();
        return;
      }

      let response: unknown;
      try {
        response = await engine.handleRpcRequest(request, clientIp);
      } catch (error) {
        debug('engine threw while handling request', error);
        response = {
          jsonrpc: '2.0',
          id: request.id ?? null,
          error: { code: JSON_RPC_INTERNAL_ERROR, message: 'Internal error' },
        };
      }

      response = normalizeEngineResponse(response, request.id);

      if (initialize && negotiatedVersion !== undefined) {
        if (!isErrorResponse(response)) {
          session = sessions.create(negotiatedVersion, clientInfo);
          setSessionHeaders(res, session);
        }
        response = applyNegotiatedProtocol(response, negotiatedVersion);
      }

      sendRpcResponse(res, response, acceptMode);
    } catch (error) {
      debug('unhandled POST error', error);
      if (!res.headersSent) {
        sendJsonRpcError(
          res,
          500,
          JSON_RPC_INTERNAL_ERROR,
          'Internal transport error',
        );
        return;
      }
      res.end();
    }
  });

  // Optional standalone server-to-client stream. Applications that need their
  // own GET discovery endpoint can register it before mounting this router.
  router.get(endpointPath, (req, res) => {
    if (!acceptIncludes(req, 'text/event-stream')) {
      res.setHeader('Allow', 'POST, GET, DELETE');
      sendJsonRpcError(
        res,
        405,
        JSON_RPC_INVALID_REQUEST,
        'GET requires Accept: text/event-stream',
      );
      return;
    }

    if (!validateProtocolHeader(req, res)) {
      return;
    }

    const sessionId = req.get('Mcp-Session-Id')?.trim();
    if (sessionId !== undefined && sessionId.length > 0) {
      const existingSession = sessions.get(sessionId);
      if (existingSession === undefined) {
        sendJsonRpcError(res, 404, JSON_RPC_INVALID_REQUEST, 'Session not found');
        return;
      }
      sessions.touch(sessionId);
      setSessionHeaders(res, existingSession);
    }

    res.status(200);
    setSseHeaders(res);
    // Long-lived GET streams must not be killed by Node's request timeout.
    res.socket?.setTimeout(0);

    // Last-Event-ID is intentionally ignored: this transport keeps no event
    // history, so it never replays messages. The connection stays open.
    if (req.get('Last-Event-ID') !== undefined) {
      debug('Last-Event-ID ignored (no replay)');
    }

    res.flushHeaders();
    res.write(': connected\n\n');

    const keepalive = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': ping\n\n');
      }
    }, 25_000);
    keepalive.unref?.();

    let closed = false;
    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      clearInterval(keepalive);
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  router.delete(endpointPath, (req, res) => {
    if (!validateProtocolHeader(req, res)) {
      return;
    }

    const sessionId = req.get('Mcp-Session-Id')?.trim();
    if (sessionId === undefined || sessionId.length === 0) {
      sendJsonRpcError(
        res,
        400,
        JSON_RPC_INVALID_REQUEST,
        'Missing Mcp-Session-Id header',
      );
      return;
    }

    if (!sessions.delete(sessionId)) {
      sendJsonRpcError(res, 404, JSON_RPC_INVALID_REQUEST, 'Session not found');
      return;
    }

    res.status(200).end();
  });

  router.options(endpointPath, (req, res) => {
    res.status(204);
    res.setHeader('Allow', ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_REQUEST_HEADERS);
    res.setHeader('Access-Control-Max-Age', '600');
    res.end();
  });

  router.all(endpointPath, (req, res) => {
    res.setHeader('Allow', ALLOWED_METHODS);
    sendJsonRpcError(
      res,
      405,
      JSON_RPC_INVALID_REQUEST,
      `Method ${req.method} is not allowed`,
    );
  });

  // Body-parser and route errors must never fall through to Express's HTML
  // error page.
  router.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        res.end();
        return;
      }

      const type = isRecord(error) && typeof error.type === 'string' ? error.type : undefined;
      const status =
        isRecord(error) && typeof error.status === 'number' ? error.status : undefined;

      if (type === 'entity.too.large' || status === 413) {
        sendJsonRpcError(
          res,
          413,
          JSON_RPC_INVALID_REQUEST,
          `Request body exceeds ${maxBodyBytes} bytes`,
        );
        return;
      }

      if (type === 'entity.parse.failed' || error instanceof SyntaxError) {
        sendJsonRpcError(res, 400, JSON_RPC_PARSE_ERROR, 'Parse error: invalid JSON');
        return;
      }

      if (status !== undefined && status >= 400 && status < 500) {
        sendJsonRpcError(res, status, JSON_RPC_INVALID_REQUEST, 'Invalid request body');
        return;
      }

      debug('unhandled body-parser error', error);
      sendJsonRpcError(
        res,
        500,
        JSON_RPC_INTERNAL_ERROR,
        'Internal transport error',
      );
    },
  );

  return router;
}
