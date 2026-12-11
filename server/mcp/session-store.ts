import { randomUUID } from 'node:crypto';

/**
 * State associated with one MCP Streamable HTTP session.
 *
 * Sessions are identified by the `Mcp-Session-Id` header and are kept in
 * memory. `lastSeenAt` is an idle timeout, not an absolute lifetime.
 */
export interface McpSession {
  id: string;
  protocolVersion: string;
  createdAt: number;
  lastSeenAt: number;
  clientInfo?: { name?: string; version?: string };
}

/** Options for {@link McpSessionStore}. */
export interface McpSessionStoreOptions {
  /** Idle timeout in milliseconds. Defaults to 30 minutes. */
  ttlMs?: number;
  /** Maximum number of live sessions before the oldest is evicted. Defaults to 1000. */
  maxSessions?: number;
  /** Clock injection for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
}

const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 1000;

/**
 * In-memory MCP session store with idle expiry and oldest-first eviction.
 *
 * Expiry is evaluated lazily on every access (`create`, `get`, `touch`,
 * `delete`, `size`) so no background timers are required.
 */
export class McpSessionStore {
  private readonly sessions = new Map<string, McpSession>();
  private readonly ttlMs: number;
  private readonly maxSessions: number;
  private readonly now: () => number;

  constructor(opts: McpSessionStoreOptions = {}) {
    this.ttlMs = Math.max(0, opts.ttlMs ?? DEFAULT_TTL_MS);
    this.maxSessions = Math.max(1, Math.floor(opts.maxSessions ?? DEFAULT_MAX_SESSIONS));
    this.now = opts.now ?? Date.now;
  }

  /**
   * Create a session, sweeping expired entries and evicting the oldest
   * session(s) if the store is at capacity.
   */
  create(
    protocolVersion: string,
    clientInfo?: McpSession['clientInfo'],
  ): McpSession {
    this.sweep();

    while (this.sessions.size >= this.maxSessions) {
      this.evictOldest();
    }

    const timestamp = this.now();
    const session: McpSession = {
      id: randomUUID(),
      protocolVersion,
      createdAt: timestamp,
      lastSeenAt: timestamp,
      ...(clientInfo === undefined ? {} : { clientInfo: { ...clientInfo } }),
    };

    this.sessions.set(session.id, session);
    return session;
  }

  /** Get a live session by id. Does not refresh its idle timeout. */
  get(id: string): McpSession | undefined {
    this.sweep();
    return this.sessions.get(id);
  }

  /** Refresh a session's idle timeout. Returns `false` if it does not exist. */
  touch(id: string): boolean {
    this.sweep();
    const session = this.sessions.get(id);
    if (session === undefined) {
      return false;
    }
    session.lastSeenAt = this.now();
    return true;
  }

  /** Delete a session. Returns `true` if a live session was removed. */
  delete(id: string): boolean {
    this.sweep();
    return this.sessions.delete(id);
  }

  /** Number of live (non-expired) sessions. */
  size(): number {
    this.sweep();
    return this.sessions.size;
  }

  /** Remove all expired sessions and return how many were removed. */
  sweep(): number {
    const timestamp = this.now();
    let removed = 0;

    for (const [id, session] of this.sessions) {
      if (timestamp - session.lastSeenAt >= this.ttlMs) {
        this.sessions.delete(id);
        removed += 1;
      }
    }

    return removed;
  }

  private evictOldest(): void {
    let oldestId: string | undefined;
    let oldestCreatedAt = Number.POSITIVE_INFINITY;

    for (const [id, session] of this.sessions) {
      if (session.createdAt < oldestCreatedAt) {
        oldestCreatedAt = session.createdAt;
        oldestId = id;
      }
    }

    if (oldestId !== undefined) {
      this.sessions.delete(oldestId);
    }
  }
}
