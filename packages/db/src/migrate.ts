import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { resolveSslOption } from './client';
import type { SecretPasswordProvider } from './secretPassword';

/** Fixed advisory-lock key for boot-time migrations ("FLOWTICK" -> arbitrary constant). */
export const MIGRATION_LOCK_KEY = 727_442_137;

/** Default location of the generated SQL migrations (packages/db/drizzle). */
export function defaultMigrationsFolder(): string {
  return process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../drizzle', import.meta.url));
}

/**
 * Run Drizzle's programmatic migrate() guarded by a Postgres advisory lock,
 * so overlapping instances during a rolling deploy never run DDL concurrently
 * (plan.md §2 "Migrations"). Blocks until the lock is available, migrates,
 * unlocks. Safe to call on every boot.
 */
export async function migrateWithLock(
  databaseUrl: string,
  migrationsFolder = defaultMigrationsFolder(),
  passwordProvider?: SecretPasswordProvider,
): Promise<void> {
  // Dedicated single connection: advisory locks are session-scoped, so the
  // lock/unlock pair MUST happen on the same connection the whole time. When a
  // passwordProvider is supplied, the boot-time migration connection is also
  // rotation-resilient (sources the password at connect time).
  // TLS resolved the same way as the runtime pool (audit M-9) — this is the
  // FIRST connection the process makes, so it must not be the one that leaks
  // the password in cleartext.
  const ssl = resolveSslOption(databaseUrl);
  const sql = postgres(databaseUrl, {
    max: 1,
    onnotice: () => undefined,
    ...(ssl ? { ssl } : {}),
    ...(passwordProvider ? { password: () => passwordProvider.get() } : {}),
  });
  try {
    await sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
    try {
      const db = drizzle(sql);
      await migrate(db, { migrationsFolder });
    } finally {
      await sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  } finally {
    await sql.end();
  }
}
