/**
 * Boot (plan.md §13): acquire advisory lock -> run Drizzle migrate() ->
 * start the hono server (API + SSE + healthz + static frontend).
 */
import {
  configureTokenEncryption,
  createSecretPasswordProvider,
  migrateWithLock,
  type SecretPasswordProvider,
} from '@flowtick/db';
import { configureCalendarSync } from './calendarSync/config';
import { startCalendarSyncJobs } from './calendarSync/jobs';
import { loadEnv } from './env';
import { configureUnsubscribeSecret } from './notify/unsubscribeToken';
import { startNotifyJobs } from './jobs/notifyJobs';
import { startStatsScheduler } from './jobs/scheduler';
import { startApiServer } from './server';

async function main(): Promise<void> {
  const env = loadEnv();

  // At-rest encryption for calendar OAuth tokens (audit M-5). Throws on a
  // malformed key rather than silently storing plaintext. Unset => tokens are
  // stored as-is and a warning is logged on first write.
  configureTokenEncryption(env.tokenEncryptionKey);

  // DB password source: Secrets Manager (rotation-resilient) when DB_SECRET_ARN
  // is set, else the static password baked into DATABASE_URL (current default).
  let passwordProvider: SecretPasswordProvider | undefined;
  if (env.dbSecretArn) {
    const arnTail = env.dbSecretArn.slice(-12);
    console.log(`[db] password source: Secrets Manager (…${arnTail})`);
    passwordProvider = createSecretPasswordProvider({
      secretArn: env.dbSecretArn,
      region: env.dbSecretRegion ?? 'us-east-1',
    });
    // Warm the cache + validate reachability before we try to migrate/connect.
    await passwordProvider.prime();
  } else {
    console.log('[db] password source: DATABASE_URL');
  }

  console.log('[api] running migrations (advisory-locked)…');
  await migrateWithLock(env.databaseUrl, undefined, passwordProvider);
  console.log('[api] migrations up to date');

  const server = await startApiServer({
    databaseUrl: env.databaseUrl,
    port: env.port,
    isProd: env.isProd,
    devJwtSecret: env.devJwtSecret,
    webDistDir: env.webDistDir,
    cognito: env.cognito,
    autoProvisionWorkspaceId: env.autoProvisionWorkspaceId,
    ...(passwordProvider ? { passwordProvider } : {}),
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
