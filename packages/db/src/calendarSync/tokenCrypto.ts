/**
 * At-rest encryption for third-party OAuth tokens (audit finding M-5,
 * docs/security-audit-2026-07-28.md).
 *
 * `calendar_accounts.access_token` / `refresh_token` are long-lived
 * credentials to a user's Google or Microsoft calendar. Stored as plaintext,
 * ANY read of the database yields durable third-party account access — a
 * leaked snapshot, an over-broad support query, a stale RDS backup, or a SQL
 * injection elsewhere in the app. RDS encryption-at-rest does not help here:
 * it protects the disk, not a `SELECT`.
 *
 * Scheme: AES-256-GCM with a random 12-byte IV per value, key from
 * `TOKEN_ENCRYPTION_KEY` (base64, 32 bytes). Ciphertext is stored as
 *   enc:v1:<iv>.<authTag>.<ciphertext>      (all base64url)
 * The version prefix is what makes this deployable against an existing
 * database: `decryptToken` passes through anything lacking the prefix, so rows
 * written before the key existed keep working and are re-encrypted the next
 * time they are written (token refresh, or reconnect). No backfill migration
 * is required, and no deploy ordering trap.
 *
 * Env-gated like every other optional capability here: no key configured ->
 * values are stored as-is, exactly as before.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const KEY_BYTES = 32;

let key: Buffer | null = null;
let warned = false;

/**
 * Configure the encryption key at boot. Accepts base64 (or base64url) for 32
 * bytes. Throws on a malformed key rather than silently falling back to
 * plaintext — a typo in the env var must not quietly disable encryption.
 */
export function configureTokenEncryption(rawKey: string | null | undefined): void {
  if (!rawKey) {
    key = null;
    return;
  }
  const buf = Buffer.from(rawKey, 'base64');
  if (buf.length !== KEY_BYTES) {
    throw new Error(
      `TOKEN_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes (got ${buf.length}). ` +
        'Generate one with: openssl rand -base64 32',
    );
  }
  key = buf;
  warned = false;
}

/** Reset to "disabled" (test isolation). */
export function resetTokenEncryption(): void {
  key = null;
  warned = false;
}

export function isTokenEncryptionEnabled(): boolean {
  return key !== null;
}

/** True when a stored value is in the encrypted envelope format. */
export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptToken(plain: string): string;
export function encryptToken(plain: string | null): string | null;
export function encryptToken(plain: string | null): string | null {
  if (plain === null) return null;
  if (!key) {
    if (!warned) {
      warned = true;
      console.warn(
        '[db] TOKEN_ENCRYPTION_KEY is not set — calendar OAuth tokens are stored in ' +
          'PLAINTEXT. Set it to encrypt them at rest (openssl rand -base64 32).',
      );
    }
    return plain;
  }
  if (isEncrypted(plain)) return plain; // already sealed; never double-encrypt
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
}

export function decryptToken(stored: string): string;
export function decryptToken(stored: string | null): string | null;
export function decryptToken(stored: string | null): string | null {
  if (stored === null) return null;
  // Legacy plaintext row (written before a key was configured) — pass through.
  if (!isEncrypted(stored)) return stored;
  if (!key) {
    throw new Error(
      'Found an encrypted calendar token but TOKEN_ENCRYPTION_KEY is not configured. ' +
        'Restore the key — without it these tokens cannot be read.',
    );
  }
  const [ivPart, tagPart, ctPart] = stored.slice(PREFIX.length).split('.');
  if (!ivPart || !tagPart || !ctPart) {
    throw new Error('Malformed encrypted token envelope');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  // GCM: final() throws if the ciphertext or tag was tampered with.
  return Buffer.concat([
    decipher.update(Buffer.from(ctPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
