/**
 * Embedded-Postgres test/dev database support (no Docker on this machine).
 * Uses real Postgres binaries (`embedded-postgres` npm package), so
 * LISTEN/NOTIFY and advisory locks behave exactly like production.
 *
 * Fallback contract: if an external TEST_DATABASE_URL is provided it is used
 * as-is; if embedded Postgres cannot start (e.g. unsupported platform) we log
 * a loud message and return null so tests can skip gracefully.
 */
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface TestDb {
  url: string;
  /** True when this helper started an embedded server (vs external URL). */
  embedded: boolean;
  stop: () => Promise<void>;
}

export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      if (address === null || typeof address === 'string') {
        srv.close();
        reject(new Error('could not determine free port'));
        return;
      }
      const { port } = address;
      srv.close(() => resolve(port));
    });
  });
}

const LOUD_SKIP_MESSAGE = `
==============================================================================
  FlowTick tests: embedded Postgres could not be started on this machine and
  no TEST_DATABASE_URL was provided. DB-backed integration tests will be
  SKIPPED. To run them, either fix the embedded-postgres install or point
  TEST_DATABASE_URL at a disposable Postgres 14+ database, e.g.:

    TEST_DATABASE_URL=postgres://user:pass@host:5432/flowtick_test
==============================================================================`;

/**
 * Start a disposable Postgres for tests. Priority:
 *  1. TEST_DATABASE_URL (external, e.g. CI service container) — used as-is.
 *  2. embedded-postgres on a random free port with a temp data dir.
 *  3. null + loud message (callers must skip DB tests).
 */
export async function startTestDb(databaseName = 'flowtick_test'): Promise<TestDb | null> {
  const external = process.env.TEST_DATABASE_URL;
  if (external) {
    return { url: external, embedded: false, stop: async () => undefined };
  }

  try {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const port = await getFreePort();
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'flowtick-pg-'));
    const pg = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: 'postgres',
      password: 'postgres',
      port,
      persistent: false,
      // Windows initdb defaults to the OS locale (e.g. WIN1252), which cannot
      // store emoji (list icons, tag names). Force UTF8 like production.
      initdbFlags: ['--encoding=UTF8', '--no-locale'],
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase(databaseName);
    const url = `postgres://postgres:postgres@127.0.0.1:${port}/${databaseName}`;
    return {
      url,
      embedded: true,
      stop: async () => {
        await pg.stop();
        await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
      },
    };
  } catch (err) {
    console.error(LOUD_SKIP_MESSAGE);
    console.error('  Underlying error:', err);
    return null;
  }
}
