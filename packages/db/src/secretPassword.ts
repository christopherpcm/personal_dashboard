/**
 * Runtime DB-password resilience against RDS-managed secret rotation.
 *
 * Prod's `DATABASE_URL` bakes in the RDS password as a static value. RDS uses
 * an AWS-managed auto-rotating secret; when it rotates, the baked-in password
 * stops working and the process authenticates with a dead credential until a
 * redeploy. Instead we source the password from Secrets Manager at runtime and
 * hand postgres.js an async `password` function (called per new connection).
 *
 * A short-TTL cache keeps this cheap: within `ttlMs` we reuse the cached value;
 * after a rotation, broken pooled connections are replaced, the new ones call
 * this provider, and once the cache expires (~30s) the fresh password flows in
 * — no redeploy, near-zero interruption.
 */
import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';

export interface SecretPasswordProvider {
  /**
   * Return the DB password, served from cache while fresh (within `ttlMs`) and
   * refetched otherwise. Concurrent calls during an in-flight fetch share it.
   * On a refetch error with a warm cache, logs and returns the stale value;
   * only throws when there is no cached value at all.
   */
  get(): Promise<string>;
  /** Force an initial fetch (call once at boot to validate reachability + warm the cache). */
  prime(): Promise<void>;
}

export interface CreateSecretPasswordProviderOpts {
  secretArn: string;
  region: string;
  /** Cache lifetime in ms (default 30_000). */
  ttlMs?: number;
  /** Test seam: bypasses AWS. Given the secret ARN, resolves the password. */
  fetchImpl?: (secretArn: string) => Promise<string>;
}

/** Default fetch: read `SecretString` JSON from Secrets Manager and pull `.password`. */
function defaultFetch(region: string): (secretArn: string) => Promise<string> {
  const client = new SecretsManagerClient({ region });
  return async (secretArn: string): Promise<string> => {
    const res = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
    if (!res.SecretString) {
      throw new Error(`Secret ${secretArn} has no SecretString`);
    }
    const parsed = JSON.parse(res.SecretString) as { password?: unknown };
    if (typeof parsed.password !== 'string') {
      throw new Error(`Secret ${secretArn} JSON has no string "password" field`);
    }
    return parsed.password;
  };
}

export function createSecretPasswordProvider(
  opts: CreateSecretPasswordProviderOpts,
): SecretPasswordProvider {
  const ttlMs = opts.ttlMs ?? 30_000;
  const fetchImpl = opts.fetchImpl ?? defaultFetch(opts.region);

  let cached: string | undefined;
  let fetchedAt = 0;
  let inFlight: Promise<string> | null = null;

  async function refetch(): Promise<string> {
    // Share one fetch across concurrent callers — never stampede.
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const value = await fetchImpl(opts.secretArn);
        cached = value;
        fetchedAt = Date.now();
        return value;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  async function get(): Promise<string> {
    if (cached !== undefined && Date.now() - fetchedAt < ttlMs) {
      return cached;
    }
    try {
      return await refetch();
    } catch (err) {
      if (cached !== undefined) {
        // Old password may still work, or a later retry will refetch — prefer
        // the stale value over throwing and killing the connection outright.
        console.warn(
          `[db] Secrets Manager refetch failed; using stale cached password: ${String(err)}`,
        );
        return cached;
      }
      throw err;
    }
  }

  async function prime(): Promise<void> {
    await refetch();
  }

  return { get, prime };
}
