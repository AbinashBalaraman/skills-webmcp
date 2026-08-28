// Vercel serverless entry point.
// The Express app is built to dist/server.cjs during the build step and
// re-exported here as a Node handler. process.env.VERCEL (set automatically)
// prevents the standalone listener in server.ts from starting.
const server = require('../dist/server.cjs');
const createApp = server.default || server.createApp || server;

let appPromise = null;

module.exports = async function handler(req, res) {
  if (!appPromise) appPromise = createApp();
  const app = await appPromise;
  app(req, res);
};
