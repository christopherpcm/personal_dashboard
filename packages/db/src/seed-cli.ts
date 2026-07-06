/**
 * CLI: migrate the target database, then seed it (idempotent).
 * Usage: pnpm --filter @flowtick/db seed [--force]
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 */
import { createDb, createSql } from './client';
import { migrateWithLock } from './migrate';
import { seed } from './seed';

const DEFAULT_URL = 'postgres://postgres:postgres@localhost:5433/flowtick';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? DEFAULT_URL;
  const force = process.argv.includes('--force');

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
