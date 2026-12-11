import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { LoadedConfig } from '../config.js';
import type { Logger } from '../logger.js';

/** Normalize an IP to a comparable loopback string (handles ::ffff:127.0.0.1). */
export function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  const value = ip.replace(/^::ffff:/, '');
  return value === '127.0.0.1' || value === '::1' || value === 'localhost' || value.startsWith('127.');
}

export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header('x-request-id');
  const id = incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'tools=(self), interest-cohort=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}

/**
 * CORS for the public read APIs. Wildcard is only used when explicitly
 * configured (default in development); MCP write traffic is guarded separately
 * by the Streamable HTTP router's Origin check.
 */
export function cors(config: LoadedConfig) {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.header('origin');
    const allowed = config.corsAllowedOrigins;
    if (origin) {
      if (allowed.includes('*')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      } else if (allowed.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Admin-Token, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
    );
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version, X-Request-Id');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/** In-memory token bucket, keyed by client IP. Good enough for a single instance. */
export function rateLimit(config: LoadedConfig) {
  const buckets = new Map<string, Bucket>();
  const refillPerMs = config.rateLimit.perMinute / 60_000;
  const capacity = config.rateLimit.burst;

  return (req: Request, res: Response, next: NextFunction) => {
    if (!config.rateLimit.enabled) return next();
    if (req.path === '/api/health' || req.path === '/health') return next();

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = buckets.get(key) || { tokens: capacity, updatedAt: now };
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
    bucket.updatedAt = now;

    if (buckets.size > 20_000) {
      for (const [k, v] of buckets) {
        if (now - v.updatedAt > 10 * 60_000) buckets.delete(k);
      }
    }

    if (bucket.tokens < 1) {
      const retryAfter = Math.max(1, Math.ceil((1 - bucket.tokens) / refillPerMs / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.setHeader('RateLimit-Limit', String(config.rateLimit.perMinute));
      res.setHeader('RateLimit-Remaining', '0');
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: `Too many requests. Retry after ${retryAfter}s.`,
      });
      return;
    }

    bucket.tokens -= 1;
    buckets.set(key, bucket);
    res.setHeader('RateLimit-Limit', String(config.rateLimit.perMinute));
    res.setHeader('RateLimit-Remaining', String(Math.floor(bucket.tokens)));
    next();
  };
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Admin guard for mutating routes. With ADMIN_TOKEN set, require a bearer token.
 * Without it, writes are allowed only from loopback in development/test and are
 * rejected in production (fail closed).
 */
export function requireAdmin(config: LoadedConfig, log?: Logger) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!config.enableAdminApi) {
      res.status(404).json({ error: 'not_found' });
      return;
    }

    if (config.adminToken) {
      const header = req.header('authorization') || '';
      const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
      const supplied = bearer || req.header('x-admin-token') || '';
      if (supplied && safeEqual(supplied, config.adminToken)) return next();
      log?.warn('admin_auth_failed', { ip: req.ip, path: req.path });
      res.status(401).json({ error: 'unauthorized', message: 'A valid admin token is required.' });
      return;
    }

    if (!config.isProduction && isLoopback(req.ip)) return next();

    log?.warn('admin_auth_unconfigured', { ip: req.ip, path: req.path });
    res.status(403).json({
      error: 'admin_api_locked',
      message:
        'Mutating endpoints are locked. Set ADMIN_TOKEN to enable them, or call from localhost in development.',
    });
  };
}

/** JSON 404 for unknown API routes (never the SPA HTML). */
export function apiNotFound(_req: Request, res: Response) {
  res.status(404).json({ error: 'not_found', message: 'Unknown API route.' });
}

export function apiErrorHandler(log: Logger) {
  return (err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = Number(err?.status || err?.statusCode || 500);
    const requestId = res.locals.requestId;
    const isServerError = status >= 500;
    if (isServerError) {
      log.error('unhandled_request_error', {
        requestId,
        method: req.method,
        path: req.path,
        message: err?.message,
        stack: err?.stack,
      });
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(status).json({
      error: isServerError ? 'internal_error' : err?.code || 'request_error',
      message: isServerError && !err?.expose ? 'Internal server error.' : err?.message || 'Request failed.',
      requestId,
    });
  };
}
