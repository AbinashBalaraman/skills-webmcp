import type { Server } from 'node:http';
import { createApp } from './app.js';
import { loadConfig, describeConfig } from './config.js';
import { BackgroundSyncEngine } from './background-sync-engine.js';
import { skillsRegistry } from './skills-registry.js';
import { createLogger } from './logger.js';

export { createApp } from './app.js';
export { loadConfig } from './config.js';

/**
 * Start the HTTP server, hydrate the catalog, and wire graceful shutdown.
 * Exported so tests and alternative entrypoints (serverless adapters) can use it.
 */
export async function start(env: NodeJS.ProcessEnv = process.env): Promise<Server> {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel, { service: 'skills-webmcp' });
  logger.info('starting', describeConfig(config));

  const syncEngine = BackgroundSyncEngine.getInstance(skillsRegistry);
  if (syncEngine.hasFreshCache()) {
    logger.info('catalog_cache_fresh', { skills: skillsRegistry.getSkills().length });
    skillsRegistry.warmUp();
  } else {
    syncEngine
      .runFullAuditAndSync()
      .then((result) => {
        logger.info('startup_sync_complete', result as any);
        skillsRegistry.warmUp();
      })
      .catch((error) => logger.warn('startup_sync_failed', { message: error?.message }));
  }

  const app = await createApp({ config, logger, syncEngine, withFrontend: true });
  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('listening', { port: config.port, url: config.appUrl || `http://localhost:${config.port}` });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('shutdown_started', { signal });
    syncEngine.stopScheduledSync();
    const force = setTimeout(() => {
      logger.warn('shutdown_forced', { signal });
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close((error) => {
      if (error) {
        logger.error('shutdown_error', { message: error.message });
        process.exit(1);
      }
      logger.info('shutdown_complete');
      process.exit(0);
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return server;
}
