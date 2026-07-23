/**
 * Public unsubscribe endpoint (plan.md Task 3): a valid signed token flips the
 * targeted email toggle off (verified via getEmailPrefs); a tampered/garbage
 * token returns 400 and changes nothing. Runs unauthenticated (email footer
 * link) — the token is the only credential.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { getEmailPrefs, schema } from '@flowtick/db';
import type { RunningServer } from '../src/server';
import {
  configureUnsubscribeSecret,
  resetUnsubscribeSecret,
  signUnsubscribeToken,
} from '../src/notify/unsubscribeToken';
import { startTestServer } from './helpers';

const dbUrl = inject('dbUrl');

async function unsubscribe(base: string, token: string | null): Promise<{ status: number; body: string }> {
  const url = `${base}/v1/notify/unsubscribe${token === null ? '' : `?token=${encodeURIComponent(token)}`}`;
  const res = await fetch(url);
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

  it('valid token flips the targeted pref off', async () => {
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
  });
});
