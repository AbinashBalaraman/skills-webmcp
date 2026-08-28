// Vercel serverless entry point (ESM — package.json has "type": "module").
// The Express app is built to dist/server.cjs during the build step.
// process.env.VERCEL (set automatically by Vercel) prevents the standalone
// listener in server.ts from starting.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const server = require('../dist/server.cjs');
const createApp = server.default || server.createApp || server;

let appPromise = null;

export default async function handler(req, res) {
  try {
    if (!appPromise) appPromise = createApp();
    const app = await appPromise;
    return app(req, res);
  } catch (err) {
    console.error('[api] handler failed:', err);
    if (!res.headersSent) res.status(500).json({ error: 'Internal Server Error', detail: String(err?.message || err) });
  }
}
