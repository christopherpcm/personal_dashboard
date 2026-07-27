/**
 * Public unsubscribe endpoint (plan.md Task 3): a valid signed token flips the
 * targeted email toggle off (verified via getEmailPrefs); a tampered/garbage
 * token returns 400 and changes nothing. Runs unauthenticated (email footer
 * link) — the token is the only credential.
 *
 * Audit finding M-6 (docs/security-audit-2026-07-28.md) changed the contract:
 * GET now only renders a confirmation form and POST performs the write, so
 * mail scanners and link prefetchers can no longer silently unsubscribe
 * people. Tokens also carry a signed expiry.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { getEmailPrefs, schema } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import {
  configureUnsubscribeSecret,
  resetUnsubscribeSecret,
  signUnsubscribeToken,
  UNSUBSCRIBE_TOKEN_TTL_MS,
  verifyUnsubscribeToken,
} from '../src/notify/unsubscribeToken';
import { startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

function urlFor(base: string, token: string | null): string {
  return `${base}/v1/notify/unsubscribe${token === null ? '' : `?token=${encodeURIComponent(token)}`}`;
}

/** GET = confirmation page only (never mutates). */
async function visit(base: string, token: string | null): Promise<{ status: number; body: string }> {
  const res = await fetch(urlFor(base, token));
  return { status: res.status, body: await res.text() };
}

/** POST = the actual opt-out, as the confirm button submits it. */
async function unsubscribe(base: string, token: string | null): Promise<{ status: number; body: string }> {
  const res = await fetch(`${base}/v1/notify/unsubscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(token === null ? {} : { token }).toString(),
  });
  return { status: res.status, body: await res.text() };
}

describe.skipIf(!dbUrl)('unsubscribe endpoint (integration)', () => {
  let server: RunningServer;
  let base: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;
    configureUnsubscribeSecret('test-unsubscribe-secret');
  });

  afterAll(async () => {
    resetUnsubscribeSecret();
    await server?.close();
  });

  async function makeUser(): Promise<string> {
    const id = randomUUID();
    await server.deps.db.insert(schema.users).values({ id, email: `${id}@example.test` });
    return id;
  }

  it('GET renders a confirmation form WITHOUT mutating (audit M-6)', async () => {
    const id = await makeUser();
    const token = signUnsubscribeToken(id, 'digest');

    const res = await visit(base, token);
    expect(res.status).toBe(200);
    expect(res.body).toContain('method="POST"');
    expect(res.body).toContain('Confirm unsubscribe');

    // a scanner/prefetch following the link changed nothing
    expect((await getEmailPrefs(server.deps.db, id)).digest).toBe(true);
  });

  it('valid token flips the targeted pref off on POST', async () => {
    const id = await makeUser();
    // sanity: default is all-true
    expect((await getEmailPrefs(server.deps.db, id)).digest).toBe(true);

    const token = signUnsubscribeToken(id, 'digest');
    const res = await unsubscribe(base, token);
    expect(res.status).toBe(200);

    const prefs = await getEmailPrefs(server.deps.db, id);
    expect(prefs.digest).toBe(false);
    // other toggles untouched
    expect(prefs.reminders).toBe(true);
    expect(prefs.enabled).toBe(true);
  });

  it('tampered token -> 400 and no change', async () => {
    const id = await makeUser();
    const token = signUnsubscribeToken(id, 'reminders');
    const tampered = `${token}x`;

    const res = await unsubscribe(base, tampered);
    expect(res.status).toBe(400);

    const prefs = await getEmailPrefs(server.deps.db, id);
    expect(prefs.reminders).toBe(true);
  });

  it('garbage / missing token -> 400', async () => {
    const garbage = await unsubscribe(base, 'not-a-real-token');
    expect(garbage.status).toBe(400);

    const missing = await unsubscribe(base, null);
    expect(missing.status).toBe(400);

    expect((await visit(base, 'not-a-real-token')).status).toBe(400);
    expect((await visit(base, null)).status).toBe(400);
  });

  it('an EXPIRED token is refused and changes nothing (audit M-6)', async () => {
    const id = await makeUser();
    const longAgo = Date.now() - (UNSUBSCRIBE_TOKEN_TTL_MS + 60_000);
    const stale = signUnsubscribeToken(id, 'reminders', longAgo);

    expect(verifyUnsubscribeToken(stale)).toBeNull();
    expect((await visit(base, stale)).status).toBe(400);
    expect((await unsubscribe(base, stale)).status).toBe(400);
    expect((await getEmailPrefs(server.deps.db, id)).reminders).toBe(true);
  });

  it('a token still inside its window verifies', async () => {
    const id = await makeUser();
    const fresh = signUnsubscribeToken(id, 'mentions');
    expect(verifyUnsubscribeToken(fresh)).toEqual({ userId: id, category: 'mentions' });
  });

  it('the expiry is signed — editing it invalidates the token', async () => {
    const id = await makeUser();
    const stale = signUnsubscribeToken(id, 'digest', Date.now() - UNSUBSCRIBE_TOKEN_TTL_MS - 1000);
    const [payload, sig] = stale.split('.');
    // forge a far-future expiry while keeping the original signature
    const decoded = JSON.parse(Buffer.from(payload as string, 'base64url').toString('utf8'));
    decoded.e = Date.now() + 999_999_999;
    const forgedPayload = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url');
    expect(verifyUnsubscribeToken(`${forgedPayload}.${sig}`)).toBeNull();
  });
});
