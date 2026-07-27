/**
 * Regression suite for the 2026-07-28 security audit (docs/security-audit-2026-07-28.md).
 *
 * Finding C-1 (critical): `upsertUserFromClaims` upserts on `users.id` (the
 * Cognito `sub`). A token carrying a NEW sub with an ALREADY-REGISTERED email
 * misses that conflict target and trips `users_email_unique` instead. The
 * catch block was then looking the row up BY EMAIL and returning it — handing
 * the caller the existing user's account. Full takeover, no password involved.
 *
 * The fallback now only applies to the genuine same-sub concurrent-login race;
 * a different sub is refused with 409.
 *
 * Finding M-1: the email claim is the invite-matching key, so an UNVERIFIED
 * address must not be accepted as an identity.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { sign } from 'hono/jwt';
import { DEFAULT_DEV_JWT_SECRET } from '@flowtick/shared';
import { devSubForEmail } from '@flowtick/db';
import {
  isFederatedIdentity,
  isTrustedEmailClaim,
  isVerifiedEmailClaim,
} from '../src/auth/verifier';
import { capAutoProvisionRole, parseMaxRole } from '../src/middleware/auth';
import { api, devLogin, startTestServer } from './helpers';
import type { RunningServer } from '../src/server';

const dbUrl = inject('dbUrl');

/** Mint a dev token with an arbitrary sub — what a second IdP identity looks like. */
async function tokenFor(sub: string, email: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign({ sub, email, iat: now, exp: now + 3600 }, DEFAULT_DEV_JWT_SECRET, 'HS256');
}

describe('isTrustedEmailClaim (audit M-1 + the 2026-07-28 SSO lockout)', () => {
  it('accepts a Cognito-native user whose email IS verified', () => {
    expect(isTrustedEmailClaim({ email_verified: true })).toBe(true);
    expect(isTrustedEmailClaim({ email_verified: 'true' })).toBe(true);
  });

  it('accepts a FEDERATED identity without email_verified', () => {
    // Cognito does not set email_verified for Entra-federated users. Requiring
    // it shipped to production and locked out every SSO user — the upstream IdP
    // is what authenticated them and asserted the address.
    expect(
      isTrustedEmailClaim({ identities: [{ providerName: 'EntraID', userId: 'abc' }] }),
    ).toBe(true);
    expect(isTrustedEmailClaim({ email_verified: false, identities: [{ providerName: 'EntraID' }] })).toBe(
      true,
    );
  });

  it('accepts identities delivered as a JSON string', () => {
    expect(isTrustedEmailClaim({ identities: '[{"providerName":"EntraID"}]' })).toBe(true);
  });

  it('STILL rejects a self-signed-up user with an unverified email (the M-1 threat)', () => {
    expect(isTrustedEmailClaim({ email_verified: false })).toBe(false);
    expect(isTrustedEmailClaim({})).toBe(false);
    expect(isTrustedEmailClaim({ identities: [] })).toBe(false);
    expect(isTrustedEmailClaim({ identities: 'not-json' })).toBe(false);
  });
});

describe('isFederatedIdentity', () => {
  it('detects the Cognito identities claim in both shapes', () => {
    expect(isFederatedIdentity({ identities: [{ providerName: 'X' }] })).toBe(true);
    expect(isFederatedIdentity({ identities: '[{"providerName":"X"}]' })).toBe(true);
  });
  it('is false for a native user', () => {
    expect(isFederatedIdentity({})).toBe(false);
    expect(isFederatedIdentity({ identities: [] })).toBe(false);
  });
});

describe('isVerifiedEmailClaim (audit M-1)', () => {
  it('accepts a boolean true and the string "true"', () => {
    expect(isVerifiedEmailClaim(true)).toBe(true);
    expect(isVerifiedEmailClaim('true')).toBe(true);
  });

  it('fails closed on everything else', () => {
    for (const raw of [false, 'false', undefined, null, 0, 1, '', 'TRUE', {}]) {
      expect(isVerifiedEmailClaim(raw)).toBe(false);
    }
  });
});

describe.skipIf(!dbUrl)('identity binding (audit C-1)', () => {
  let server: RunningServer;
  let base: string;
  const victimEmail = 'c1-victim@flowtick.dev';
  let victimId: string;
  let victimWs: string;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
    base = server.url;

    // The victim signs in normally and builds up some state.
    const victimToken = await devLogin(base, victimEmail, 'C1 Victim');
    const me = await api(base, victimToken, 'GET', '/v1/me');
    victimId = me.body.user.id;
    victimWs = (
      await api(base, victimToken, 'POST', '/v1/workspaces', { body: { name: 'Victim WS' } })
    ).body.workspace.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it('the victim owns the expected deterministic dev sub', () => {
    expect(victimId).toBe(devSubForEmail(victimEmail));
  });

  it('REFUSES a different sub presenting the victim’s email (no account merge)', async () => {
    const attacker = await tokenFor('attacker-sub-c1', victimEmail);
    const res = await api(base, attacker, 'GET', '/v1/me');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
    // and crucially: it did NOT return the victim's identity
    expect(res.body.user).toBeUndefined();
  });

  it('does not grant the attacker access to the victim’s workspace', async () => {
    const attacker = await tokenFor('attacker-sub-c1', victimEmail);
    const res = await api(base, attacker, 'GET', '/v1/lists', { workspaceId: victimWs });
    // 409 at the identity step — never reaches the workspace gate, never 200
    expect(res.status).toBe(409);
  });

  it('leaves the victim’s own login working afterwards', async () => {
    const victimToken = await devLogin(base, victimEmail, 'C1 Victim');
    const me = await api(base, victimToken, 'GET', '/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(victimId);
    expect(me.body.workspaces.map((w: { id: string }) => w.id)).toContain(victimWs);
  });

  it('still allows the same-sub concurrent-first-login race to resolve', async () => {
    // Ten parallel first requests for a brand-new user: exactly the race the
    // original fallback existed for. All must succeed with one shared identity.
    const email = 'c1-race@flowtick.dev';
    const token = await tokenFor(devSubForEmail(email), email);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => api(base, token, 'GET', '/v1/me')),
    );
    for (const r of results) expect(r.status).toBe(200);
    const ids = new Set(results.map((r) => r.body.user.id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toBe(devSubForEmail(email));
  });

  it('an attacker cannot claim a pending invite by reusing the invitee’s email', async () => {
    const inviteeEmail = 'c1-invitee@flowtick.dev';
    const victimToken = await devLogin(base, victimEmail, 'C1 Victim');
    // invitee signs in first, so a users row exists for that address
    await devLogin(base, inviteeEmail, 'C1 Invitee');
    await api(base, await devLogin(base, inviteeEmail), 'GET', '/v1/me');

    await api(base, victimToken, 'POST', `/v1/workspaces/${victimWs}/invites`, {
      workspaceId: victimWs,
      body: { email: inviteeEmail, role: 'member' },
    });

    // A different identity presenting the invitee's address is refused outright,
    // so the invite is never accepted on its behalf.
    const attacker = await tokenFor('attacker-sub-invite', inviteeEmail);
    const res = await api(base, attacker, 'GET', '/v1/workspaces');
    expect(res.status).toBe(409);
  });
});

/**
 * Red-team finding RT-1: auto-provisioning trusted the token's `custom:role`
 * claim outright. That attribute is Mutable in the pool with the app client's
 * WriteAttributes unset, so it is self-assertable by any principal that can
 * reach Cognito UpdateUserAttributes with an aws.cognito.signin.user.admin
 * access token (the enabled SRP flow issues one). Public sign-up is off and
 * federated hosted-UI tokens lack that scope, so it needs an admin-created
 * native account — but a user-writable attribute must not be the only thing
 * between someone and global_admin on first login.
 */
describe('capAutoProvisionRole (red-team RT-1)', () => {
  it('defaults to member — a self-assertable claim buys nothing', () => {
    expect(capAutoProvisionRole('global_admin')).toBe('member');
    expect(capAutoProvisionRole('project_admin')).toBe('member');
    expect(capAutoProvisionRole('member')).toBe('member');
    expect(capAutoProvisionRole(undefined)).toBe('member');
  });

  it('honours an explicit operator opt-in, still clamping above it', () => {
    expect(capAutoProvisionRole('global_admin', 'project_admin')).toBe('project_admin');
    expect(capAutoProvisionRole('project_admin', 'project_admin')).toBe('project_admin');
    expect(capAutoProvisionRole('member', 'project_admin')).toBe('member');
    expect(capAutoProvisionRole('global_admin', 'global_admin')).toBe('global_admin');
  });

  it('never ELEVATES a lower claim to the cap', () => {
    expect(capAutoProvisionRole('member', 'global_admin')).toBe('member');
  });

  it('parseMaxRole fails closed on junk', () => {
    expect(parseMaxRole(undefined)).toBe('member');
    expect(parseMaxRole('')).toBe('member');
    expect(parseMaxRole('superuser')).toBe('member');
    expect(parseMaxRole('GLOBAL_ADMIN')).toBe('member');
    expect(parseMaxRole('global_admin')).toBe('global_admin');
  });
});
