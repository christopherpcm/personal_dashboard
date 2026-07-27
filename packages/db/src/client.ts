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
/**
 * Decide the TLS posture for a connection string (audit finding M-9).
 *
 * postgres.js defaults to NO TLS unless the URL says otherwise, so an RDS
 * `DATABASE_URL` without `?sslmode=` sent the password and every row across
 * the VPC in cleartext. Remote hosts are therefore upgraded to TLS by default.
 *
 * `require` (encrypt, don't verify the chain) rather than `verify-full` is the
 * deliberate default: RDS presents an Amazon-CA certificate that Node does not
 * trust out of the box, so verify-full without shipping the RDS CA bundle
 * would break every deployment. Set `PGSSLMODE=verify-full` together with
 * NODE_EXTRA_CA_CERTS=<rds-ca-bundle.pem> to get full verification.
 *
 * Loopback is left alone: local dev and the embedded-Postgres test harness
 * have no TLS listener, and forcing it there would break every suite.
 */
export function resolveSslOption(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): postgres.Options<Record<string, never>>['ssl'] | undefined {
  // An explicit sslmode in the URL always wins — postgres.js parses it itself.
  if (/[?&]sslmode=/i.test(databaseUrl)) return undefined;

  const mode = env.PGSSLMODE;
  if (mode === 'disable') return undefined;
  if (mode === 'verify-full' || mode === 'verify-ca') return 'verify-full';

  let host: string;
  try {
    // URL.hostname keeps the brackets on IPv6 literals ("[::1]"), so strip them
    // or a v6 loopback dev URL gets wrongly upgraded to TLS.
    host = new URL(databaseUrl).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return undefined; // unparseable (e.g. a socket path) — leave as-is
  }
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '' ||
    host.endsWith('.localhost');
  return isLocal ? undefined : 'require';
}

export function createSql(
  databaseUrl: string,
  options: postgres.Options<Record<string, never>> = {},
  extras: CreateSqlExtras = {},
): Sql {
  const ssl = resolveSslOption(databaseUrl);
  return postgres(databaseUrl, {
    max: 10,
    // Suppress NOTICE chatter (e.g. from IF NOT EXISTS) in logs.
    onnotice: () => undefined,
    ...(ssl ? { ssl } : {}),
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
