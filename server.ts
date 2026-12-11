/**
 * Entrypoint. The application itself lives in ./server/app.ts; this file only
 * starts it. Serverless adapters should import { createApp } instead.
 */
import { start } from './server/index.js';

export { createApp } from './server/app.js';
export { loadConfig } from './server/config.js';

// Serverless platforms (Vercel) import this module for createApp and run their
// own handler. Everywhere else, start the standalone HTTP server.
if (process.env.VERCEL !== '1') {
  start().catch((error) => {
    // eslint-disable-next-line no-console
    console.error('[fatal] failed to start:', error);
    process.exit(1);
  });
}
