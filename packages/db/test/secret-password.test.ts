/**
 * Runtime DB-password provider (Secrets Manager rotation resilience).
 * Pure unit tests via the `fetchImpl` seam — no real AWS, no Postgres.
 */
import { describe, expect, it, vi } from 'vitest';
import { createSecretPasswordProvider } from '../src/secretPassword';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createSecretPasswordProvider', () => {
  it('serves the cached value within ttl (one fetch for two quick gets)', async () => {
    const fetchImpl = vi.fn(async () => 'pw-1');
    const provider = createSecretPasswordProvider({
      secretArn: 'arn:aws:secretsmanager:us-east-1:1:secret:db',
      region: 'us-east-1',
      ttlMs: 30_000,
      fetchImpl,
    });

    expect(await provider.get()).toBe('pw-1');
    expect(await provider.get()).toBe('pw-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refetches after ttl elapses', async () => {
    let value = 'pw-old';
    const fetchImpl = vi.fn(async () => value);
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      ttlMs: 5,
      fetchImpl,
    });

    expect(await provider.get()).toBe('pw-old');
    value = 'pw-new'; // rotation
    await sleep(15); // let the 5ms ttl expire
    expect(await provider.get()).toBe('pw-new');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight fetch across concurrent gets (no stampede)', async () => {
    const fetchImpl = vi.fn(async () => {
      await sleep(20);
      return 'pw-1';
    });
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      fetchImpl,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => provider.get()),
    );
    expect(results).toEqual(['pw-1', 'pw-1', 'pw-1', 'pw-1', 'pw-1']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns the stale cached value when a refetch fails (warm cache, no throw)', async () => {
    let mode: 'ok' | 'fail' = 'ok';
    const fetchImpl = vi.fn(async () => {
      if (mode === 'fail') throw new Error('SM unreachable');
      return 'pw-cached';
    });
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      ttlMs: 5,
      fetchImpl,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await provider.get()).toBe('pw-cached'); // warms cache
    mode = 'fail';
    await sleep(15); // expire ttl -> next get() refetches (and fails)
    expect(await provider.get()).toBe('pw-cached'); // stale, no throw
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
  });

  it('throws when a fetch fails with a cold cache', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('SM unreachable');
    });
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      fetchImpl,
    });

    await expect(provider.get()).rejects.toThrow('SM unreachable');
  });

  it('prime() forces an initial fetch that warms the cache', async () => {
    const fetchImpl = vi.fn(async () => 'pw-1');
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      fetchImpl,
    });

    await provider.prime();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await provider.get()).toBe('pw-1'); // served from cache
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
