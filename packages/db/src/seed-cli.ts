/**
 * CLI: migrate the target database, then seed it (idempotent).
 * Usage: pnpm --filter @flowtick/db seed [--force]
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 */
import { createDb, createSql } from './client';
import { migrateWithLock } from './migrate';
import { seed } from './seed';

const DEFAULT_URL = 'postgres://postgres:postgres@localhost:5433/flowtick';

/**
 * Refuse to seed anything that looks like production.
 *
 * This CLI reads DATABASE_URL and writes demo users (alice@/bob@flowtick.dev),
 * a demo project and demo tasks. Anyone with a prod DATABASE_URL exported in
 * their shell — which anyone who deploys has had — was one `pnpm seed` away from
 * injecting fake data into real data. The only thing preventing it was that the
 * RDS instance happens to be unreachable from a laptop, which is luck, not a
 * safeguard.
 *
 * Allowed: loopback hosts, or an explicit --i-know-this-is-not-production.
 */
function assertNotProduction(url: string): void {
  if (process.argv.includes('--i-know-this-is-not-production')) return;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to seed: NODE_ENV=production');
  }
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    throw new Error(`refusing to seed: could not parse DATABASE_URL to check the host`);
  }
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '' ||
    host.endsWith('.localhost');
  if (!isLocal) {
    throw new Error(
      `refusing to seed a non-local database (host "${host}"). Demo data must never ` +
        'land in a shared or production database. Re-run with ' +
        '--i-know-this-is-not-production if you are certain.',
    );
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? DEFAULT_URL;
  const force = process.argv.includes('--force');

  assertNotProduction(url);

  console.log(`[seed] migrating ${url.replace(/\/\/.*@/, '//***@')}`);
  await migrateWithLock(url);

  const sql = createSql(url, { max: 2 });
  try {
    const db = createDb(sql);
    const result = await seed(db, { force });
    if (result.seeded) {
      console.log(`[seed] seeded demo workspace ${result.workspaceId}`);
      console.log('[seed] users: alice@flowtick.dev (global_admin), bob@flowtick.dev (member)');
    } else {
      console.log('[seed] database already seeded — skipping (use --force to reseed)');
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[seed] failed:', err);
  process.exitCode = 1;
});
