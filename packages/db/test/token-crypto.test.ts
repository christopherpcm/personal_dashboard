/**
 * Regression suite for the 2026-07-28 security audit (docs/security-audit-2026-07-28.md).
 *
 * Finding M-5: calendar OAuth access/refresh tokens were stored in plaintext.
 * They are long-lived credentials to a user's Google/Microsoft calendar, so any
 * database read — a leaked snapshot, a stale backup, an over-broad support
 * query — handed over durable third-party account access. RDS encryption at
 * rest does not cover that: it protects the disk, not a SELECT.
 */
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  configureTokenEncryption,
  decryptToken,
  encryptToken,
  isEncrypted,
  isTokenEncryptionEnabled,
  resetTokenEncryption,
} from '../src/calendarSync/tokenCrypto';
import { resolveSslOption } from '../src/client';

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');

describe('calendar token encryption (audit M-5)', () => {
  afterEach(() => resetTokenEncryption());

  it('is disabled until a key is configured', () => {
    expect(isTokenEncryptionEnabled()).toBe(false);
    configureTokenEncryption(KEY);
    expect(isTokenEncryptionEnabled()).toBe(true);
  });

  it('round-trips a token', () => {
    configureTokenEncryption(KEY);
    const secret = 'ya29.a0AfB_by-REAL-LOOKING-REFRESH-TOKEN';
    const sealed = encryptToken(secret);
    expect(sealed).not.toBe(secret);
    expect(sealed).not.toContain(secret); // plaintext must not survive anywhere
    expect(isEncrypted(sealed)).toBe(true);
    expect(decryptToken(sealed)).toBe(secret);
  });

  it('produces a different ciphertext each time (random IV)', () => {
    configureTokenEncryption(KEY);
    const a = encryptToken('same-token');
    const b = encryptToken('same-token');
    expect(a).not.toBe(b);
    expect(decryptToken(a)).toBe('same-token');
    expect(decryptToken(b)).toBe('same-token');
  });

  it('passes null through', () => {
    configureTokenEncryption(KEY);
    expect(encryptToken(null)).toBeNull();
    expect(decryptToken(null)).toBeNull();
  });

  it('never double-encrypts an already-sealed value', () => {
    configureTokenEncryption(KEY);
    const once = encryptToken('tok');
    expect(encryptToken(once)).toBe(once);
  });

  it('reads legacy PLAINTEXT rows unchanged (no backfill migration needed)', () => {
    configureTokenEncryption(KEY);
    expect(decryptToken('legacy-plaintext-token')).toBe('legacy-plaintext-token');
  });

  it('stores plaintext when no key is configured (env-gated, like push/email)', () => {
    expect(encryptToken('tok')).toBe('tok');
    expect(decryptToken('tok')).toBe('tok');
  });

  it('rejects a tampered ciphertext (GCM auth tag)', () => {
    configureTokenEncryption(KEY);
    const sealed = encryptToken('sensitive');
    const parts = sealed.slice('enc:v1:'.length).split('.');
    const ct = Buffer.from(parts[2] as string, 'base64url');
    ct[0] = ct[0]! ^ 0xff; // flip a bit in the ciphertext
    const forged = `enc:v1:${parts[0]}.${parts[1]}.${ct.toString('base64url')}`;
    expect(() => decryptToken(forged)).toThrow();
  });

  it('cannot be decrypted with a different key', () => {
    configureTokenEncryption(KEY);
    const sealed = encryptToken('sensitive');
    configureTokenEncryption(OTHER_KEY);
    expect(() => decryptToken(sealed)).toThrow();
  });

  it('throws loudly if an encrypted value is met with no key (never returns ciphertext)', () => {
    configureTokenEncryption(KEY);
    const sealed = encryptToken('sensitive');
    resetTokenEncryption();
    expect(() => decryptToken(sealed)).toThrow(/TOKEN_ENCRYPTION_KEY is not configured/);
  });

  it('rejects a malformed key instead of silently falling back to plaintext', () => {
    expect(() => configureTokenEncryption('too-short')).toThrow(/32 bytes/);
    expect(isTokenEncryptionEnabled()).toBe(false);
  });

  it('rejects a malformed envelope', () => {
    configureTokenEncryption(KEY);
    expect(() => decryptToken('enc:v1:only-one-part')).toThrow(/Malformed/);
  });
});

/**
 * Finding M-9: postgres.js defaults to NO TLS unless the URL says otherwise, so
 * an RDS DATABASE_URL without `?sslmode=` sent the password and every row
 * across the VPC in cleartext. Remote hosts now default to TLS; loopback (dev +
 * the embedded-Postgres test harness, which has no TLS listener) is untouched.
 */
describe('resolveSslOption (audit M-9)', () => {
  it('requires TLS for a remote host', () => {
    expect(resolveSslOption('postgres://u:p@db.abc.us-east-1.rds.amazonaws.com:5432/f', {})).toBe(
      'require',
    );
  });

  it('leaves loopback alone so local dev and tests keep working', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/f',
      'postgres://u:p@127.0.0.1:5433/f',
      'postgres://u:p@[::1]:5432/f',
    ]) {
      expect(resolveSslOption(url, {}), url).toBeUndefined();
    }
  });

  it('defers to an explicit sslmode in the URL', () => {
    expect(
      resolveSslOption('postgres://u:p@db.example.com:5432/f?sslmode=require', {}),
    ).toBeUndefined();
    expect(
      resolveSslOption('postgres://u:p@db.example.com:5432/f?sslmode=disable', {}),
    ).toBeUndefined();
  });

  it('honours PGSSLMODE overrides', () => {
    const remote = 'postgres://u:p@db.example.com:5432/f';
    expect(resolveSslOption(remote, { PGSSLMODE: 'disable' } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveSslOption(remote, { PGSSLMODE: 'verify-full' } as NodeJS.ProcessEnv)).toBe(
      'verify-full',
    );
  });

  it('does not throw on an unparseable connection string', () => {
    expect(resolveSslOption('not-a-url', {})).toBeUndefined();
  });
});
