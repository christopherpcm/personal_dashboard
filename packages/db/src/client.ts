import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Sql = postgres.Sql;

/**
 * Create the raw postgres.js connection pool. This is the ONLY place app code
 * may create connections from (enforced by ESLint no-restricted-imports).
 */
export function createSql(databaseUrl: string, options: postgres.Options<Record<string, never>> = {}): Sql {
  return postgres(databaseUrl, {
    max: 10,
    // Suppress NOTICE chatter (e.g. from IF NOT EXISTS) in logs.
    onnotice: () => undefined,
    ...options,
  });
}

export function createDb(sql: Sql): PostgresJsDatabase<typeof schema> {
  return drizzle(sql, { schema });
}

export type Db = PostgresJsDatabase<typeof schema>;
