/**
 * Boot (plan.md §13): acquire advisory lock -> run Drizzle migrate() ->
 * start the hono server (API + SSE + healthz + static frontend).
 */
import { migrateWithLock } from '@flowtick/db';
import { configureCalendarSync } from './calendarSync/config';
import { startCalendarSyncJobs } from './calendarSync/jobs';
import { loadEnv } from './env';
import { configureUnsubscribeSecret } from './notify/unsubscribeToken';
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
    autoProvisionWorkspaceId: env.autoProvisionWorkspaceId,
  });

  console.log(`[api] listening on ${server.url} (healthz: ${server.url}/healthz)`);

  // Calendar sync: env-gated OAuth config (dormant unless a provider's
  // client id/secret pair is set), then the advisory-locked 15-min sync cron.
  if (env.calendarSync) {
    configureCalendarSync({
      google: env.calendarSync.google,
      microsoft: env.calendarSync.microsoft,
      msTenant: env.calendarSync.msTenant,
      appUrl: env.calendarSync.appUrl,
    });
  }

  // Email unsubscribe links: HMAC secret (dormant/400s until UNSUBSCRIBE_SECRET is set).
  configureUnsubscribeSecret(env.unsubscribeSecret);

  const stopStatsScheduler = startStatsScheduler(server.deps);
  startNotifyJobs({ sql: server.deps.sql, db: server.deps.db });
  const stopCalendarSyncJobs = startCalendarSyncJobs({
    sql: server.deps.sql,
    db: server.deps.db,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[api] ${signal} received — shutting down`);
    try {
      stopStatsScheduler();
      stopCalendarSyncJobs.stop();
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
