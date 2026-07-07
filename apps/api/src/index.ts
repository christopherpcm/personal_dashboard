/**
 * Boot (plan.md §13): acquire advisory lock -> run Drizzle migrate() ->
 * start the hono server (API + SSE + healthz + static frontend).
 */
import { migrateWithLock } from '@flowtick/db';
import { loadEnv } from './env';
import { startNotifyJobs } from './jobs/notifyJobs';
import { startStatsScheduler } from './jobs/scheduler';
import { startApiServer } from './server';

async function main(): Promise<void> {
  const env = loadEnv();

  console.log('[api] running migrations (advisory-locked)…');
  await migrateWithLock(env.databaseUrl);
  console.log('[api] migrations up to date');

  const server = await startApiServer({
    databaseUrl: env.databaseUrl,
    port: env.port,
    isProd: env.isProd,
    devJwtSecret: env.devJwtSecret,
    webDistDir: env.webDistDir,
    cognito: env.cognito,
  });

  console.log(`[api] listening on ${server.url} (healthz: ${server.url}/healthz)`);

  const stopStatsScheduler = startStatsScheduler(server.deps);
  startNotifyJobs({ sql: server.deps.sql, db: server.deps.db });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[api] ${signal} received — shutting down`);
    try {
      stopStatsScheduler();
      await server.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[api] fatal boot error:', err);
  process.exit(1);
});
