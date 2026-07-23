import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import type { SecretPasswordProvider } from './secretPassword';

export type Sql = postgres.Sql;

/** Extra (non-postgres.js) knobs for {@link createSql}. */
export interface CreateSqlExtras {
  /**
   * When supplied, the DB password is sourced at runtime from this provider
   * (Secrets Manager, rotation-resilient) instead of the URL's password. The
   * provider's async `get()` is handed to postgres.js as its `password` fn, so
   * every new connection picks up the current (possibly rotated) password.
   */
  passwordProvider?: SecretPasswordProvider;
}

/**
 * Create the raw postgres.js connection pool. This is the ONLY place app code
 * may create connections from (enforced by ESLint no-restricted-imports).
 *
 * Backward compatible: called with just a URL (and optionally postgres.js
 * options) it behaves byte-for-byte as before. Pass `{ passwordProvider }` in
 * the third argument to override the password with a runtime provider.
 */
export function createSql(
  databaseUrl: string,
  options: postgres.Options<Record<string, never>> = {},
  extras: CreateSqlExtras = {},
): Sql {
  return postgres(databaseUrl, {
    max: 10,
    // Suppress NOTICE chatter (e.g. from IF NOT EXISTS) in logs.
    onnotice: () => undefined,
    ...options,
    ...(extras.passwordProvider
      ? { password: () => extras.passwordProvider!.get() }
      : {}),
  });
}

export function createDb(sql: Sql): PostgresJsDatabase<typeof schema> {
  return drizzle(sql, { schema });
}

export type Db = PostgresJsDatabase<typeof schema>;
