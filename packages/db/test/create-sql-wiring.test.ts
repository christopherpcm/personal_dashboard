/**
 * Wiring test: createSql must hand postgres.js an async `password` function
 * (that calls provider.get()) when a passwordProvider is supplied, and must
 * NOT set `password` otherwise. We mock the postgres.js default export to
 * capture the options — the lightest honest assertion of the seam.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `vi.mock` is hoisted above the file, so the mock fn must be created inside
// `vi.hoisted` (a top-level const would be referenced before initialization).
const { postgresMock } = vi.hoisted(() => ({
  postgresMock: vi.fn<
    (url: string, opts?: Record<string, unknown>) => { __fake: boolean }
  >(() => ({ __fake: true })),
}));
vi.mock('postgres', () => ({ default: postgresMock }));

import { createSql } from '../src/client';
import { createSecretPasswordProvider } from '../src/secretPassword';

describe('createSql passwordProvider wiring', () => {
  beforeEach(() => postgresMock.mockClear());

  it('does not set a password option when no provider is given', () => {
    createSql('postgres://u:p@h/db');
    const opts = postgresMock.mock.calls[0]![1]!;
    expect(opts.password).toBeUndefined();
    expect(opts.max).toBe(10);
  });

  it('passes an async password fn that resolves via provider.get()', async () => {
    const provider = createSecretPasswordProvider({
      secretArn: 'arn',
      region: 'us-east-1',
      fetchImpl: async () => 'rotated-pw',
    });

    createSql('postgres://u:p@h/db', {}, { passwordProvider: provider });

    const opts = postgresMock.mock.calls[0]![1]!;
    expect(typeof opts.password).toBe('function');
    const resolved = await (opts.password as () => Promise<string>)();
    expect(resolved).toBe('rotated-pw');
  });
});
