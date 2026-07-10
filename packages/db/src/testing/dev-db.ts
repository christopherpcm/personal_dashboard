/**
 * Long-running embedded Postgres for local development (started by the root
 * `pnpm dev` script). Persistent data dir at <repo>/.embedded-postgres/dev,
 * fixed port 5433 so DATABASE_URL stays stable.
 */
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const PORT = Number(process.env.FLOWTICK_DEV_DB_PORT ?? 5433);
const DB_NAME = 'flowtick';

/** True if something is already accepting connections on the dev-db port. */
function isPortListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const finish = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}

/**
 * After an unclean shutdown Postgres can leave a stale `postmaster.pid` behind,
 * which makes `pg.start()` refuse to boot ("lock file already exists"). If no
 * server is actually listening on the port, the pid file is stale — delete it
 * so `pnpm dev` recovers on its own. Windows-safe (no signals / /proc probing).
 */
async function removeStalePidFile(dataDir: string): Promise<void> {
  const pidFile = path.join(dataDir, 'postmaster.pid');
  if (!existsSync(pidFile)) return;
  if (await isPortListening(PORT)) return; // a live server owns it — leave it alone
  console.log(`[dev-db] removing stale ${pidFile} (nothing listening on ${PORT})`);
  await rm(pidFile, { force: true });
}

async function main(): Promise<void> {
  // this file: packages/db/src/testing/dev-db.ts -> repo root is 4 levels up
  const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
  const dataDir = path.join(repoRoot, '.embedded-postgres', 'dev');
  await mkdir(path.dirname(dataDir), { recursive: true });

  const initialised = existsSync(path.join(dataDir, 'PG_VERSION'));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true,
    // Windows initdb defaults to the OS locale (e.g. WIN1252), which cannot
    // store emoji (list icons, tag names). Force UTF8 like production.
    // Only takes effect on a fresh data dir — delete .embedded-postgres/dev
    // to re-initialise an old WIN1252 dev database.
    initdbFlags: ['--encoding=UTF8', '--no-locale'],
  });

  if (!initialised) {
    console.log(`[dev-db] initialising data dir ${dataDir}`);
    await pg.initialise();
  }
  await removeStalePidFile(dataDir);
  await pg.start();
  if (!initialised) {
    await pg.createDatabase(DB_NAME);
  }
  console.log(`[dev-db] ready: postgres://postgres:postgres@localhost:${PORT}/${DB_NAME}`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[dev-db] ${signal} received, stopping…`);
    try {
      await pg.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // keep the process alive
  setInterval(() => undefined, 60_000);
}

main().catch((err) => {
  console.error('[dev-db] failed to start embedded Postgres:', err);
  console.error(
    '[dev-db] fallback: set DATABASE_URL to an external Postgres and re-run `pnpm dev`.',
  );
  process.exit(1);
});
