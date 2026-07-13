# Entra ID SSO (Cognito federation) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Cognito ID token carry a FlowTick role (from Entra ID App Roles, via Cognito's `custom:role` attribute mapping) and auto-provision workspace membership for any authenticated user who has none yet, so employees can sign in with their Microsoft account and land in the company workspace with zero manual invite step.

**Architecture:** Extend the existing Cognito-token-verification path with an optional `role` claim; add one new pure DB helper (`autoProvisionMembership`) that mirrors the existing `acceptOpenInvites` login side effect; thread one new env var (`AUTO_PROVISION_WORKSPACE_ID`) through the existing `ApiEnv → StartOptions → AppDeps` chain; call the new helper from `authMiddleware` right after invite-matching. On the frontend, add one optional env var (`VITE_COGNITO_IDP_NAME`) so the Cognito redirect skips straight to the Microsoft login screen.

**Tech Stack:** TypeScript, Hono, Drizzle ORM, `aws-jwt-verify`, `oidc-client-ts`, Vitest (embedded Postgres harness).

## Global Constraints

- Roles are exactly `member`, `project_admin`, `global_admin` (`packages/shared/src/permissions.ts` `ROLES`). Any unrecognized claim value must be treated as absent, never thrown/500'd.
- No DB schema migration — this feature needs no new tables/columns.
- Follow the existing env-var-gated dormant-feature pattern (`COGNITO_*`, `VAPID_*`, `GOOGLE_*`): a var being unset must mean the feature no-ops, never crashes.
- `pnpm typecheck`'s exit code is the only thing to trust after any change — see `CLAUDE.md`.
- `apps/web` has no unit test suite (only `typecheck`/`lint`/`build`) — do not introduce one; verify frontend changes via typecheck + the live-browser pattern described in `CLAUDE.md`.
- Full spec: `docs/superpowers/specs/2026-07-13-entra-id-sso-design.md`.

---

### Task 1: `autoProvisionMembership` DB helper

**Files:**
- Modify: `packages/db/src/bootstrap.ts` (add function after `acceptOpenInvites`, which ends at line 63)
- Test: `packages/db/test/auto-provision.test.ts` (new file)

**Interfaces:**
- Consumes: `Db` (`./client`), `Role` (`@flowtick/shared`), `memberships` table (`./schema`), `findMembership` and `ensureInbox` (already in `bootstrap.ts`)
- Produces: `export async function autoProvisionMembership(db: Db, workspaceId: string, userId: string, role: Role): Promise<boolean>` — returns `true` if a membership was created, `false` if the user already had one (no-op, does not change an existing role)

- [ ] **Step 1: Write the failing test**

Create `packages/db/test/auto-provision.test.ts`:

```typescript
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, type Db, type Sql } from '../src/client';
import {
  autoProvisionMembership,
  createWorkspace,
  findMembership,
  upsertUserFromClaims,
} from '../src/bootstrap';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('autoProvisionMembership (real Postgres)', () => {
  let sql: Sql;
  let db: Db;

  beforeAll(async () => {
    sql = createSql(dbUrl, { max: 3 });
    db = createDb(sql);
  });

  afterAll(async () => {
    await sql?.end();
  });

  it('creates a membership + inbox with the given role when the user has none', async () => {
    const admin = await upsertUserFromClaims(db, { sub: 'dev-ap-admin', email: 'ap-admin@x.dev' });
    const ws = await createWorkspace(db, 'Auto Provision WS', admin.id);
    const newUser = await upsertUserFromClaims(db, { sub: 'dev-ap-new', email: 'ap-new@x.dev' });

    const created = await autoProvisionMembership(db, ws.id, newUser.id, 'project_admin');
    expect(created).toBe(true);

    const membership = await findMembership(db, ws.id, newUser.id);
    expect(membership?.role).toBe('project_admin');
  });

  it('is a no-op and does not change role when the user already has a membership', async () => {
    const admin = await upsertUserFromClaims(db, {
      sub: 'dev-ap-admin-2',
      email: 'ap-admin-2@x.dev',
    });
    const ws = await createWorkspace(db, 'Auto Provision WS 2', admin.id);
    // admin already has a membership (global_admin, from createWorkspace) in ws.
    const created = await autoProvisionMembership(db, ws.id, admin.id, 'member');
    expect(created).toBe(false);

    const membership = await findMembership(db, ws.id, admin.id);
    expect(membership?.role).toBe('global_admin'); // unchanged, NOT downgraded to 'member'
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @flowtick/db test -- test/auto-provision.test.ts`
Expected: FAIL — `autoProvisionMembership is not a function` (or a TypeScript error that it doesn't exist), since it isn't implemented yet.

- [ ] **Step 3: Write minimal implementation**

In `packages/db/src/bootstrap.ts`, add this function immediately after `acceptOpenInvites` (after the closing `}` on line 63):

```typescript
/**
 * Auto-provision workspace membership for a user who has none yet, using a
 * role sourced from an external IdP claim (Entra ID via Cognito attribute
 * mapping). No-op — and never downgrades an existing role — if the user
 * already belongs to `workspaceId`.
 */
export async function autoProvisionMembership(
  db: Db,
  workspaceId: string,
  userId: string,
  role: Role,
): Promise<boolean> {
  const existing = await findMembership(db, workspaceId, userId);
  if (existing) return false;

  await db.transaction(async (tx) => {
    await tx.insert(memberships).values({ workspaceId, userId, role }).onConflictDoNothing();
    await ensureInbox(tx, workspaceId, userId);
  });
  return true;
}
```

Note: `findMembership` is defined further down in the same file — that's fine, `export async function` declarations are hoisted within the module.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @flowtick/db test -- test/auto-provision.test.ts`
Expected: PASS (2 tests), assuming the embedded/test Postgres is reachable (the test `describe.skipIf(!dbUrl)`s otherwise — that's expected/existing behavior, matching every other `packages/db` test).

- [ ] **Step 5: Commit**

```bash
git add packages/db/src/bootstrap.ts packages/db/test/auto-provision.test.ts
git commit -m "feat(db): add autoProvisionMembership for Entra-sourced role claims"
```

---

### Task 2: Extract and validate the `custom:role` claim in the Cognito verifier

**Files:**
- Modify: `apps/api/src/auth/verifier.ts` (whole file, currently 85 lines)
- Test: `apps/api/test/auth.test.ts` (add a new `describe` block)

**Interfaces:**
- Consumes: `Role`, `ROLES` (`@flowtick/shared`)
- Produces: `export function extractRoleClaim(payload: Record<string, unknown>): Role | undefined`; `TokenClaims` gains an optional `role?: Role` field, populated by `CognitoVerifier.verify()`

- [ ] **Step 1: Write the failing test**

In `apps/api/test/auth.test.ts`, add this import and `describe` block (near the top, after the existing imports):

```typescript
import { extractRoleClaim } from '../src/auth/verifier';
```

```typescript
describe('extractRoleClaim', () => {
  it('extracts a valid role from custom:role', () => {
    expect(extractRoleClaim({ 'custom:role': 'project_admin' })).toBe('project_admin');
  });

  it('extracts each of the three known roles', () => {
    expect(extractRoleClaim({ 'custom:role': 'member' })).toBe('member');
    expect(extractRoleClaim({ 'custom:role': 'global_admin' })).toBe('global_admin');
  });

  it('returns undefined for an unrecognized role value', () => {
    expect(extractRoleClaim({ 'custom:role': 'super-admin' })).toBeUndefined();
  });

  it('returns undefined when custom:role is absent', () => {
    expect(extractRoleClaim({})).toBeUndefined();
  });

  it('returns undefined when custom:role is not a string', () => {
    expect(extractRoleClaim({ 'custom:role': 123 })).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: FAIL — `extractRoleClaim` is not exported from `../src/auth/verifier` (TypeScript/import error).

- [ ] **Step 3: Write minimal implementation**

Replace the full contents of `apps/api/src/auth/verifier.ts` with:

```typescript
/**
 * Token verification (plan.md §0 auth decision + prompt contract).
 *
 * - CognitoVerifier: aws-jwt-verify against the pool JWKS, ID token. Used
 *   whenever COGNITO_USER_POOL_ID is set.
 * - DevVerifier: HS256 via DEV_JWT_SECRET. ONLY when NODE_ENV !== production
 *   (loadEnv hard-fails a production boot without Cognito config).
 */
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { verify as verifyJwt } from 'hono/jwt';
import { ROLES, type Role } from '@flowtick/shared';
import type { ApiEnv } from '../env';

export interface TokenClaims {
  sub: string;
  email: string;
  name?: string;
  /** FlowTick role sourced from an external IdP claim (Entra ID SSO). */
  role?: Role;
}

export interface TokenVerifier {
  /** Resolve verified claims or throw (any throw => 401). */
  verify(token: string): Promise<TokenClaims>;
}

/**
 * Extract a valid FlowTick role from a token payload's `custom:role` claim.
 * That attribute is populated by Cognito's OIDC attribute mapping from
 * Entra ID's `roles` claim (see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md).
 * Returns undefined (never throws) when absent or not one of the three known roles.
 */
export function extractRoleClaim(payload: Record<string, unknown>): Role | undefined {
  const raw = payload['custom:role'];
  return typeof raw === 'string' && (ROLES as readonly string[]).includes(raw)
    ? (raw as Role)
    : undefined;
}

export class CognitoVerifier implements TokenVerifier {
  private readonly verifier;

  constructor(config: { userPoolId: string; clientId: string }) {
    this.verifier = CognitoJwtVerifier.create({
      userPoolId: config.userPoolId,
      tokenUse: 'id', // the ID token carries sub + email (invite matching)
      clientId: config.clientId,
    });
  }

  async verify(token: string): Promise<TokenClaims> {
    const payload = await this.verifier.verify(token);
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    if (!email) {
      throw new Error('ID token is missing the email claim');
    }
    const role = extractRoleClaim(payload as unknown as Record<string, unknown>);
    return {
      sub: payload.sub,
      email,
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
      ...(role ? { role } : {}),
    };
  }
}

export class DevVerifier implements TokenVerifier {
  constructor(private readonly secret: string) {}

  async verify(token: string): Promise<TokenClaims> {
    const payload = await verifyJwt(token, this.secret, 'HS256');
    const sub = typeof payload.sub === 'string' ? payload.sub : undefined;
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    if (!sub || !email) {
      throw new Error('dev token is missing sub/email claims');
    }
    return {
      sub,
      email,
      ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
    };
  }
}

/** Pick the verifier from env. Production without Cognito already hard-failed in loadEnv. */
export function createVerifier(env: ApiEnv): TokenVerifier {
  if (env.cognito) {
    return new CognitoVerifier(env.cognito);
  }
  if (env.isProd) {
    // belt-and-braces: loadEnv() already threw in this configuration
    throw new Error('FATAL: refusing to use the dev token verifier in production');
  }
  console.warn(
    '\n============================================================\n' +
      ' WARNING: DEV token verifier active (HS256, DEV_JWT_SECRET).\n' +
      ' Cognito is NOT configured. Never use this in production.\n' +
      ' POST /v1/dev/login mints tokens for local development.\n' +
      '============================================================\n',
  );
  return new DevVerifier(env.devJwtSecret);
}
```

(Only additions: the `ROLES`/`Role` import, the `role?: Role` field on `TokenClaims`, the new `extractRoleClaim` export, and the two new lines inside `CognitoVerifier.verify()`. Everything else is unchanged from the current file.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: PASS — all `extractRoleClaim` tests plus every pre-existing test in this file (`loadEnv`, `DevVerifier`, dev login route tests) still green.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/auth/verifier.ts apps/api/test/auth.test.ts
git commit -m "feat(api): extract Entra role claim from Cognito ID token"
```

---

### Task 3: `AUTO_PROVISION_WORKSPACE_ID` env var

**Files:**
- Modify: `apps/api/src/env.ts`
- Test: `apps/api/test/auth.test.ts` (add cases to the existing `describe('loadEnv', ...)` block)

**Interfaces:**
- Consumes: `env.AUTO_PROVISION_WORKSPACE_ID` (`NodeJS.ProcessEnv`)
- Produces: `ApiEnv.autoProvisionWorkspaceId: string | null`

- [ ] **Step 1: Write the failing test**

In `apps/api/test/auth.test.ts`, inside the existing `describe('loadEnv', ...)` block, add:

```typescript
  it('AUTO_PROVISION_WORKSPACE_ID is null when unset', () => {
    const env = loadEnv({ ...baseEnv } as NodeJS.ProcessEnv);
    expect(env.autoProvisionWorkspaceId).toBeNull();
  });

  it('AUTO_PROVISION_WORKSPACE_ID is passed through when set', () => {
    const env = loadEnv({
      ...baseEnv,
      AUTO_PROVISION_WORKSPACE_ID: '11111111-1111-1111-1111-111111111111',
    } as NodeJS.ProcessEnv);
    expect(env.autoProvisionWorkspaceId).toBe('11111111-1111-1111-1111-111111111111');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: FAIL — TypeScript error, `autoProvisionWorkspaceId` does not exist on type `ApiEnv`.

- [ ] **Step 3: Write minimal implementation**

In `apps/api/src/env.ts`, add the field to the `ApiEnv` interface (after `webDistDir: string;` on line 36):

```typescript
  webDistDir: string;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId: string | null;
```

And in the `loadEnv` return object (after `webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : defaultWebDist,` on line 93):

```typescript
    webDistDir: env.WEB_DIST_DIR ? path.resolve(env.WEB_DIST_DIR) : defaultWebDist,
    autoProvisionWorkspaceId: env.AUTO_PROVISION_WORKSPACE_ID ?? null,
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: PASS — all `loadEnv` tests (existing + 2 new) green.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/env.ts apps/api/test/auth.test.ts
git commit -m "feat(api): parse AUTO_PROVISION_WORKSPACE_ID env var"
```

---

### Task 4: Wire auto-provisioning end-to-end through `authMiddleware`

**Files:**
- Modify: `apps/api/src/types.ts`
- Modify: `apps/api/src/server.ts`
- Modify: `apps/api/src/index.ts`
- Modify: `apps/api/src/middleware/auth.ts`
- Test: `apps/api/test/auth.test.ts` (new `describe` block)

**Interfaces:**
- Consumes: `autoProvisionMembership` (Task 1, `@flowtick/db`), `TokenClaims.role` (Task 2), `ApiEnv.autoProvisionWorkspaceId` (Task 3)
- Produces: `AppDeps.autoProvisionWorkspaceId: string | null`; `authMiddleware` now creates a membership on first authenticated request when that dep is set and the user has none

- [ ] **Step 1: Write the failing test**

In `apps/api/test/auth.test.ts`, add (this needs `api`, `startTestServer` from `./helpers`, and `TokenClaims` type — already imported at the top of the file; add `RunningServer` import if not already present, it is):

```typescript
describe.skipIf(!dbUrl)('auto-provisioning from an Entra role claim (integration)', () => {
  const servers: RunningServer[] = [];

  afterAll(async () => {
    for (const s of servers) await s.close();
  });

  function stubVerifierFor(claimsByToken: Record<string, TokenClaims>) {
    return {
      verify: async (token: string): Promise<TokenClaims> => {
        const claims = claimsByToken[token];
        if (!claims) throw new Error('unknown test token');
        return claims;
      },
    };
  }

  it('creates a membership with the claimed role on first authenticated request', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin', email: 'entra-admin@flowtick.dev' };
    const newPersonClaims: TokenClaims = {
      sub: 'entra-newperson',
      email: 'entra-newperson@flowtick.dev',
      role: 'project_admin',
    };
    const verifier = stubVerifierFor({
      'admin-token': adminClaims,
      'new-person-token': newPersonClaims,
    });

    // First server: create the workspace as admin (no auto-provision needed for this call).
    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision Integration WS' },
    });
    expect(wsRes.status).toBe(201);
    const workspaceId = wsRes.body.workspace.id as string;

    // Second server: same DB, auto-provisioning enabled for that workspace.
    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
    });
    servers.push(server);

    const meRes = await api(server.url, 'new-person-token', 'GET', '/v1/me');
    expect(meRes.status).toBe(200);
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership).toBeDefined();
    expect(membership?.role).toBe('project_admin');
  });

  it('defaults to member when the token carries no role claim', async () => {
    const adminClaims: TokenClaims = { sub: 'entra-admin-2', email: 'entra-admin-2@flowtick.dev' };
    const noRoleClaims: TokenClaims = { sub: 'entra-norole', email: 'entra-norole@flowtick.dev' };
    const verifier = stubVerifierFor({
      'admin-token-2': adminClaims,
      'no-role-token': noRoleClaims,
    });

    const bootServer = await startTestServer(dbUrl, { verifier });
    servers.push(bootServer);
    const wsRes = await api(bootServer.url, 'admin-token-2', 'POST', '/v1/workspaces', {
      body: { name: 'Auto Provision Default Role WS' },
    });
    const workspaceId = wsRes.body.workspace.id as string;

    const server = await startTestServer(dbUrl, {
      verifier,
      autoProvisionWorkspaceId: workspaceId,
    });
    servers.push(server);

    const meRes = await api(server.url, 'no-role-token', 'GET', '/v1/me');
    const membership = (meRes.body.workspaces as Array<{ id: string; role: string }>).find(
      (w) => w.id === workspaceId,
    );
    expect(membership?.role).toBe('member');
  });

  it('does not auto-provision when AUTO_PROVISION_WORKSPACE_ID is unset', async () => {
    const claims: TokenClaims = { sub: 'entra-noauto', email: 'entra-noauto@flowtick.dev' };
    const verifier = stubVerifierFor({ 'noauto-token': claims });
    const server = await startTestServer(dbUrl, { verifier }); // no autoProvisionWorkspaceId
    servers.push(server);

    const meRes = await api(server.url, 'noauto-token', 'GET', '/v1/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.workspaces).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: FAIL — TypeScript error (`autoProvisionWorkspaceId` not a valid `StartOptions` property yet), or if it compiles past that, the first two new tests fail because no membership gets created.

- [ ] **Step 3: Write minimal implementation**

In `apps/api/src/types.ts`, add to the `AppDeps` interface (after `webDistDir: string;`):

```typescript
  webDistDir: string;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId: string | null;
```

In `apps/api/src/server.ts`, add to the `StartOptions` interface (after `webDistDir: string;`):

```typescript
  webDistDir: string;
  /** Workspace new Entra-authenticated users auto-join when they have no membership yet. */
  autoProvisionWorkspaceId?: string | null;
```

And in the `deps` object construction inside `startApiServer` (find the existing `webDistDir: options.webDistDir,` line inside the `const deps: AppDeps = { ... }` block and add right after it):

```typescript
    webDistDir: options.webDistDir,
    autoProvisionWorkspaceId: options.autoProvisionWorkspaceId ?? null,
```

In `apps/api/src/index.ts`, add to the `startApiServer({...})` call (after `cognito: env.cognito,`):

```typescript
  const server = await startApiServer({
    databaseUrl: env.databaseUrl,
    port: env.port,
    isProd: env.isProd,
    devJwtSecret: env.devJwtSecret,
    webDistDir: env.webDistDir,
    cognito: env.cognito,
    autoProvisionWorkspaceId: env.autoProvisionWorkspaceId,
  });
```

In `apps/api/src/middleware/auth.ts`, replace the full file with:

```typescript
import { createMiddleware } from 'hono/factory';
import { acceptOpenInvites, autoProvisionMembership, upsertUserFromClaims } from '@flowtick/db';
import { ApiError } from '../errors';
import type { AppDeps, AppEnv } from '../types';

/**
 * Bearer-token auth (plan.md §5.1): userId/email come ONLY from the verified
 * token, never the body. Login side effects on ANY authenticated request:
 * upsert the users row from token claims, accept matching open invites, and
 * (when AUTO_PROVISION_WORKSPACE_ID is set) auto-join that workspace using
 * the token's role claim — see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md.
 */
export function authMiddleware(
  deps: Pick<AppDeps, 'verifier' | 'db' | 'autoProvisionWorkspaceId'>,
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header('authorization');
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw new ApiError(401, 'unauthorized', 'Missing Authorization: Bearer <token> header');
    }
    const token = header.slice(7).trim();

    let claims;
    try {
      claims = await deps.verifier.verify(token);
    } catch {
      throw new ApiError(401, 'invalid_token', 'Token verification failed');
    }

    const user = await upsertUserFromClaims(deps.db, claims);
    await acceptOpenInvites(deps.db, user.id, user.email);
    if (deps.autoProvisionWorkspaceId) {
      await autoProvisionMembership(
        deps.db,
        deps.autoProvisionWorkspaceId,
        user.id,
        claims.role ?? 'member',
      );
    }

    c.set('user', user);
    await next();
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @flowtick/api test -- test/auth.test.ts`
Expected: PASS — all 3 new integration tests, plus every pre-existing test in the file.

Then run the full API suite to confirm nothing else broke:

Run: `pnpm --filter @flowtick/api test`
Expected: PASS (exit code 0) — this exercises `app.ts`'s existing `v1.use('*', authMiddleware(deps))` call, which now requires `autoProvisionWorkspaceId` on `deps`; since `deps` is the full `AppDeps` object built in `server.ts`, no call site needs a signature change.

- [ ] **Step 5: Run the full test suite + typecheck**

Run: `pnpm typecheck`
Expected: exit code 0 (per `CLAUDE.md`: "CHECK THE EXIT CODE — grepping output for 'Done' has lied before").

Run: `pnpm test`
Expected: exit code 0, all suites green (shared / db / api).

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/types.ts apps/api/src/server.ts apps/api/src/index.ts apps/api/src/middleware/auth.ts apps/api/test/auth.test.ts
git commit -m "feat(api): auto-provision workspace membership from Entra role claim"
```

---

### Task 5: Document `AUTO_PROVISION_WORKSPACE_ID` in `.env.example`

**Files:**
- Modify: `.env.example`

**Interfaces:**
- Consumes: none (documentation only)
- Produces: none

- [ ] **Step 1: Add the documentation**

In `.env.example`, find the `# --- Auth (Cognito) ---` section (currently lines 14–24) and add this block immediately after the existing `DEV_JWT_SECRET=flowtick-dev-secret` line:

```
# --- Entra ID SSO (federated into Cognito) ------------------------------
# Set once the company's single FlowTick workspace exists (create it via
# the normal UI as the first global_admin, then grab its id from the URL
# or GET /v1/me). Any Entra-authenticated user with no existing membership
# auto-joins this workspace on their first request. Role comes from the
# Cognito ID token's custom:role attribute (mapped from Entra's `roles`
# claim); falls back to 'member' when absent. See
# docs/superpowers/specs/2026-07-13-entra-id-sso-design.md for the full
# Entra ID + Cognito setup runbook.
AUTO_PROVISION_WORKSPACE_ID=
```

- [ ] **Step 2: Verify no other tooling reads `.env.example` structurally**

Run: `grep -rn "env.example" --include="*.ts" --include="*.mjs" apps/ packages/ scripts/`
Expected: no hits that parse this file's exact line layout (it's documentation only, consumed by humans) — confirms the addition is safe.

- [ ] **Step 3: Commit**

```bash
git add .env.example
git commit -m "docs: document AUTO_PROVISION_WORKSPACE_ID in .env.example"
```

---

### Task 6: Skip Cognito's IdP picker on the frontend

**Files:**
- Modify: `apps/web/src/auth/AuthProvider.ts`
- Modify: `apps/web/src/auth/OidcAuth.ts`
- Modify: `.env.example` (frontend section)

**Interfaces:**
- Consumes: `import.meta.env.VITE_COGNITO_IDP_NAME`
- Produces: `export const COGNITO_IDP_NAME: string | undefined` (`AuthProvider.ts`), consumed by `OidcAuth`'s `UserManager` construction

- [ ] **Step 1: Add the env export**

In `apps/web/src/auth/AuthProvider.ts`, add after the existing `COGNITO_AUTHORITY` export (after line 45):

```typescript
export const COGNITO_AUTHORITY: string | undefined = import.meta.env.VITE_COGNITO_AUTHORITY as
  | string
  | undefined;

/** Cognito's configured name for the Entra ID OIDC identity provider, if any.
 *  When set, login redirects straight to Microsoft, skipping Cognito's own
 *  IdP-choice screen (see docs/superpowers/specs/2026-07-13-entra-id-sso-design.md). */
export const COGNITO_IDP_NAME: string | undefined = import.meta.env.VITE_COGNITO_IDP_NAME as
  | string
  | undefined;
```

- [ ] **Step 2: Use it in the OIDC redirect**

In `apps/web/src/auth/OidcAuth.ts`, change the import (line 5) and the `UserManager` construction (lines 21–30):

```typescript
import type { AuthProvider, AuthSession, UserProfile } from './AuthProvider';
import { COGNITO_AUTHORITY, COGNITO_IDP_NAME } from './AuthProvider';
```

```typescript
    this.manager = new UserManager({
      authority: COGNITO_AUTHORITY ?? '',
      client_id: clientId,
      redirect_uri: `${window.location.origin}/auth/callback`,
      post_logout_redirect_uri: window.location.origin,
      response_type: 'code', // + PKCE (oidc-client-ts default for code flow)
      scope: 'openid email profile',
      userStore: new WebStorageStateStore({ store: window.localStorage }),
      automaticSilentRenew: true,
      ...(COGNITO_IDP_NAME ? { extraQueryParams: { identity_provider: COGNITO_IDP_NAME } } : {}),
    });
```

- [ ] **Step 3: Document the env var**

In `.env.example`, find the `# --- Frontend (oidc-client-ts) ---` section (currently the `VITE_COGNITO_AUTHORITY=` / `VITE_COGNITO_CLIENT_ID=` lines) and add:

```
VITE_COGNITO_AUTHORITY=
VITE_COGNITO_CLIENT_ID=
# Name Cognito gave the Entra ID OIDC identity provider (Sign-in experience →
# Federated identity provider sign-in). When set, login skips Cognito's own
# IdP picker and redirects straight to the Microsoft login screen.
VITE_COGNITO_IDP_NAME=
```

- [ ] **Step 4: Typecheck (no unit test suite exists for apps/web)**

Run: `pnpm --filter web typecheck`
Expected: exit code 0.

- [ ] **Step 5: Live verification once Cognito + Entra are both wired**

This can only be exercised end-to-end once `VITE_COGNITO_AUTHORITY`, `VITE_COGNITO_CLIENT_ID`, and `VITE_COGNITO_IDP_NAME` are all set to real values (blocked on the Cognito portal setup). At that point: boot the dev stack, click "Sign in", and confirm the browser lands directly on the Microsoft login page — never a Cognito-hosted login form or IdP-choice screen. Record this check in `RESUME.md` once performed.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/auth/AuthProvider.ts apps/web/src/auth/OidcAuth.ts .env.example
git commit -m "feat(web): skip Cognito's IdP picker when VITE_COGNITO_IDP_NAME is set"
```

---

## Post-implementation

Once Cognito + Entra are both live (per the runbook in the design spec) and the company workspace exists:
1. Set `AUTO_PROVISION_WORKSPACE_ID` in the API's env to that workspace's id.
2. Set `VITE_COGNITO_AUTHORITY`, `VITE_COGNITO_CLIENT_ID`, `VITE_COGNITO_IDP_NAME` in the web env.
3. Do the live sign-in check from Task 6 Step 5.
4. Update `RESUME.md`'s "Remaining work" item 4 to reflect completion.
