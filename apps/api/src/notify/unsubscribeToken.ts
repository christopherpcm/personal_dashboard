/**
 * Unsubscribe/manage-notification tokens (plan.md Task 3).
 *
 * A stateless HMAC-SHA256 token binds a `{userId, category}` pair so the public
 * `GET /v1/notify/unsubscribe?token=` route can flip a single email toggle off
 * without a session. Format: `base64url(payload) + "." + base64url(sig)`.
 *
 * The signing secret comes from `UNSUBSCRIBE_SECRET` (env.ts), configured once
 * at boot via `configureUnsubscribeSecret` — mirroring the calendarSync config
 * singleton. When unset, signing returns a stable disabled sentinel and every
 * verify returns null (so the route 400s), rather than crashing.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { EmailPrefs } from '@flowtick/shared';

/** Categories a footer link can unsubscribe from = the per-event toggle keys. */
export type UnsubscribeCategory = Exclude<keyof EmailPrefs, 'enabled'>;

const UNSUBSCRIBE_CATEGORIES: readonly UnsubscribeCategory[] = [
  'reminders',
  'digest',
  'assignments',
  'mentions',
  'projectAdds',
];

/** Returned by signing when no secret is configured (route rejects it). */
export const DISABLED_TOKEN = 'disabled';

/**
 * Token lifetime (audit finding M-6). Tokens used to be eternal: `{u, c}` with
 * no expiry, so one leaked from a forwarded email or a mail-gateway log stayed
 * valid forever and rotating UNSUBSCRIBE_SECRET was the only revocation. 30
 * days comfortably outlives the useful life of an email while bounding that.
 */
export const UNSUBSCRIBE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let secret: string | null = null;

/** Configure the HMAC secret at boot (or from tests). Empty -> disabled. */
export function configureUnsubscribeSecret(value: string | null | undefined): void {
  secret = value && value.length > 0 ? value : null;
}

/** Reset to "disabled" (test isolation). */
export function resetUnsubscribeSecret(): void {
  secret = null;
}

export function isUnsubscribeEnabled(): boolean {
  return secret !== null;
}

function hmac(payload: string, key: string): string {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

/**
 * Sign a token for (userId, category). Returns {@link DISABLED_TOKEN} when no
 * secret is configured — callers still embed it; the route rejects it (400).
 */
export function signUnsubscribeToken(
  userId: string,
  category: UnsubscribeCategory,
  now: number = Date.now(),
): string {
  if (!secret) return DISABLED_TOKEN;
  const payload = Buffer.from(
    JSON.stringify({ u: userId, c: category, e: now + UNSUBSCRIBE_TOKEN_TTL_MS }),
    'utf8',
  ).toString('base64url');
  return `${payload}.${hmac(payload, secret)}`;
}

/** Verify + decode a token. Returns null on any tampering/garbling/disabled. */
export function verifyUnsubscribeToken(
  token: string,
  now: number = Date.now(),
): { userId: string; category: UnsubscribeCategory } | null {
  if (!secret || !token || token === DISABLED_TOKEN) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = hmac(payload, secret);

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as { u?: unknown }).u !== 'string' ||
      typeof (parsed as { c?: unknown }).c !== 'string'
    ) {
      return null;
    }
    const c = (parsed as { c: string }).c;
    if (!UNSUBSCRIBE_CATEGORIES.includes(c as UnsubscribeCategory)) return null;
    // Expiry is INSIDE the signed payload, so it cannot be edited without
    // invalidating the HMAC. A token minted before this field existed has no
    // `e` and is rejected — those are exactly the eternal ones being retired.
    const exp = (parsed as { e?: unknown }).e;
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= now) return null;
    return { userId: (parsed as { u: string }).u, category: c as UnsubscribeCategory };
  } catch {
    return null;
  }
}
