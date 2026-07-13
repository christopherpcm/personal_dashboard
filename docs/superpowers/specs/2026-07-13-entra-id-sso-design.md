# Microsoft Entra ID SSO — Design Spec

_2026-07-13_

## Goal

Let every employee sign in to FlowTick with their existing Microsoft (Entra ID)
account — no password to create, no manual invite step — and have their
FlowTick role (`member` / `project_admin` / `global_admin`) derive automatically
from Entra security-group membership.

## Constraints already fixed by the codebase

- **Auth is Cognito-only by [DECISION]** (`plan.md` §0). The API verifies a
  Cognito ID token (`apps/api/src/auth/verifier.ts`); the frontend runs
  `oidc-client-ts` PKCE code flow against a Cognito authority
  (`apps/web/src/auth/OidcAuth.ts`). Neither of these is being replaced.
- The Cognito User Pool does not exist yet — this is a from-scratch setup, not
  a migration.
- Roles: exactly `member`, `project_admin`, `global_admin`
  (`packages/shared/src/permissions.ts`). No separate "owner" role.
- Membership creation today is invite-only: an admin creates an `invites` row
  keyed by email + role; `acceptOpenInvites()` (`packages/db/src/bootstrap.ts`)
  matches it at that user's next login and creates a `memberships` row. This
  runs inside `authMiddleware` (`apps/api/src/middleware/auth.ts`) on every
  authenticated request, right after `upsertUserFromClaims()`.
- There is no "default workspace" concept. A user with zero memberships is
  routed client-side to a "create your workspace" screen
  (`apps/web/src/auth/CreateWorkspaceCard.tsx`).
- `workspaceId` is resolved purely from the `X-Workspace-Id` request header,
  validated against `memberships` (`apps/api/src/middleware/workspace.ts`). No
  server-side "pick my only workspace" logic exists.

## Decisions

1. **Federate Entra ID into Cognito as an OIDC identity provider.** Cognito
   stays the token issuer the app already trusts; zero changes to the trust
   model of `verifier.ts`'s Cognito path. OIDC chosen over SAML — plain JSON
   claims, no XML, simpler attribute mapping in the Cognito console.
2. **Role signal = Entra App Roles, not raw security-group-ID claims.** Define
   three App Roles in the Entra app registration manifest with values that are
   the literal FlowTick role strings: `member`, `project_admin`,
   `global_admin`. Assign your security groups (or individuals) to these App
   Roles in Enterprise Applications → app → "Users and groups". Entra then
   emits a `roles` claim carrying the assigned value(s) directly — no GUID
   translation table, no Cognito Lambda trigger needed (which would add a 4th
   AWS service beyond the stated Cognito+App Runner+ECR footprint).
3. **"Assignment required" = No** on the Entra enterprise app, so any tenant
   employee can sign in even with no explicit role assignment — they land as
   `member` by default. This is what makes onboarding frictionless: being in
   the company tenant is enough to get in; extra groups only grant elevated
   roles.
4. **Auto-provisioning via `AUTO_PROVISION_WORKSPACE_ID` env var.** One
   workspace is created up front (via the existing UI/API, no new code); its
   ID goes into this var. Matches the codebase's existing convention — every
   other optional integration (`COGNITO_*`, `VAPID_*`, `GOOGLE_*`, `MS_*`) is
   gated by an env var documented in `.env.example`. When set, a new
   `autoProvisionMembership()` step (added right after `acceptOpenInvites()`
   in `authMiddleware`) creates a `memberships` row for any authenticated user
   who still has zero memberships, using `claims.role ?? 'member'`.
   - The existing invite mechanism is untouched and keeps working (e.g. for
     future multi-workspace use, or inviting someone outside the Entra
     tenant). Auto-provisioning is purely additive.
   - **Per-workspace, not global-zero-memberships, by design.** The prose
     above says "zero memberships" loosely, but the actual check
     (`autoProvisionMembership` → `findMembership(db, workspaceId, userId)`)
     only tests whether the user already has a membership in *this specific*
     auto-provision workspace — not whether they have zero memberships
     anywhere. For the current single-workspace launch these are equivalent,
     so it's not a live bug. But once a second workspace exists (the invite
     mechanism already supports this), a user who was invited only to
     workspace B would *also* get auto-joined to auto-provision workspace A on
     their first request, since they still have no membership in A. This is
     an intentional simplification for the single-workspace launch; revisit
     the check (e.g. gate on "has zero memberships in any workspace" instead)
     if/when multi-workspace auto-provisioning is needed.
5. **Skip Cognito's own IdP picker.** `OidcAuth.ts`'s redirect to Cognito's
   `/oauth2/authorize` gets an `identity_provider=<name>` hint added, so users
   land straight on the Microsoft login screen — they never see a Cognito
   login form or an IdP-choice screen.

## Known risk

Entra's `roles` claim is a JSON array. Cognito's basic OIDC attribute mapping
maps it as-is into the custom attribute; behavior is only verified sane when
exactly one role is assigned per person. **Rule: assign each person to exactly
one of the three App Roles.** If dual-role assignment is ever needed, revisit
with a Cognito Pre-Token-Generation Lambda to flatten/prioritize — out of scope
for now.

## Known constraint: Entra ID Free tier (discovered 2026-07-13)

This tenant is on **Entra ID Free**, which does not support assigning security
groups to app roles (Enterprise Applications → Users and groups shows: "Groups
are not available for assignment due to your Active Directory plan level. You
can assign individual users to the application.") — that capability requires
Premium P1/P2 licensing.

**Workaround (current plan):** assign each person to their App Role
individually (Add assignment → Users → pick the person → Select a role). The
`FlowTick-Members`/`FlowTick-ProjectAdmins`/`FlowTick-GlobalAdmins` security
groups can still exist for organizational reference, just not for direct role
assignment. This means role changes require an admin to edit the individual's
assignment in the Enterprise Application each time (no group-add/remove
shortcut) until/unless P1 is purchased later.

## Code changes

1. `apps/api/src/auth/verifier.ts` — `TokenClaims` gains an optional `role?:
   Role`; `CognitoVerifier.verify()` reads it from the ID token's
   `custom:role` claim (validated against the `ROLES` union; ignored if it
   doesn't match one of the three values).
2. `packages/db/src/bootstrap.ts` — new `autoProvisionMembership(db, user,
   role, workspaceId)`, mirroring `acceptOpenInvites`'s shape (creates
   `memberships` row + `ensureInbox`). Only runs when
   `env.autoProvisionWorkspaceId` is set and the user has zero memberships
   after invite-matching.
3. `apps/api/src/middleware/auth.ts` — call the new function after
   `acceptOpenInvites`.
4. `apps/api/src/env.ts` — parse `AUTO_PROVISION_WORKSPACE_ID` (optional
   string, UUID-shaped).
5. `.env.example` — document `AUTO_PROVISION_WORKSPACE_ID` alongside the
   Entra/Cognito setup notes, following the existing dormant-feature style.
6. `apps/web/src/auth/OidcAuth.ts` — add `extraQueryParams: { identity_provider:
   <env value> }` to the redirect config; new `VITE_COGNITO_IDP_NAME` env var.

No schema migration required.

## Setup runbook (portal work — you execute; not code)

### A. Entra ID (Azure AD)

1. Entra admin center → App registrations → New registration → name it
   `FlowTick`. Redirect URI: leave blank for now (added after Cognito exists,
   it's the Cognito domain's `/oauth2/idpresponse`).
2. Certificates & secrets → New client secret → copy the value (needed by
   Cognito).
3. App manifest → add `appRoles`:
   ```json
   "appRoles": [
     { "id": "<new-guid-1>", "allowedMemberTypes": ["User"], "displayName": "Member", "value": "member", "description": "Standard FlowTick member", "isEnabled": true },
     { "id": "<new-guid-2>", "allowedMemberTypes": ["User"], "displayName": "Project Admin", "value": "project_admin", "description": "FlowTick project admin", "isEnabled": true },
     { "id": "<new-guid-3>", "allowedMemberTypes": ["User"], "displayName": "Global Admin", "value": "global_admin", "description": "FlowTick global admin", "isEnabled": true }
   ]
   ```
   (Generate 3 fresh GUIDs for the `id` fields — any UUID generator works.)
4. Token configuration → Add optional claim → ID token → make sure `roles` is
   emitted (App Roles claims are included automatically once assigned; this
   step just confirms it under "Optional claims" if prompted).
5. Enterprise Applications → find `FlowTick` → Properties → "Assignment
   required?" = **No**.
6. Enterprise Applications → `FlowTick` → Users and groups → Add assignment →
   pick your security group(s) → select the matching App Role
   (Member / Project Admin / Global Admin) for each group. Create the groups
   first (Entra ID → Groups → New group) if they don't exist yet, e.g.
   `FlowTick-GlobalAdmins`, `FlowTick-ProjectAdmins`, `FlowTick-Members`.
7. Endpoints (from the app registration's "Endpoints" blade) → note the OIDC
   metadata document URL, e.g.
   `https://login.microsoftonline.com/<tenant-id>/v2.0/.well-known/openid-configuration`.
8. Record for the Cognito step: **Application (client) ID**, **client
   secret**, **tenant ID**, **OIDC metadata URL**.

### B. AWS Cognito

1. Create a Cognito **User Pool** (if not already existing per `deploy/`
   docs). Standard settings; email as the username attribute is fine since
   Entra will supply it.
2. Sign-in experience → Federated identity provider sign-in → Add identity
   provider → **OIDC**. Fill in the client ID/secret/issuer URL from Entra
   step A.8 (issuer = `https://login.microsoftonline.com/<tenant-id>/v2.0`).
   Scopes: `openid profile email`.
3. Attribute mapping (on that IdP) → map:
   - `email` → `email`
   - `name` → `name`
   - `roles` → a **custom attribute** `custom:role` (create this custom
     attribute on the User Pool first if it doesn't exist: string, mutable,
     max length 32).
4. App client → enable this OIDC provider as an allowed sign-in method; make
   sure `custom:role` is in the app client's **readable attributes** so it
   ends up in the ID token issued to FlowTick.
   - **Security-critical: `custom:role` must be readable but NOT writable on
     this app client.** Leave it out of the app client's *writable*
     attributes list entirely. FlowTick's API trusts whatever role value is
     in the verified Cognito ID token by design (that's the whole point of
     federating the Entra claim through it) — it does not re-derive the role
     from Entra on every request. If `custom:role` were writable, any
     signed-in user could call Cognito's `UpdateUserAttributes` API directly
     to set their own `custom:role` to `global_admin`, then obtain a fresh ID
     token via a normal token refresh — a full privilege escalation to
     `global_admin` that bypasses Entra's App Role assignment entirely. This
     is a Cognito console/app-client configuration requirement, not something
     the application code can enforce or verify — double-check it explicitly
     when setting up the app client.
5. Domain → set up the Cognito Hosted UI domain (needed for the OAuth
   redirect flow either way).
6. Add the redirect URI back on the Entra app registration (step A.1): the
   Cognito domain's `/oauth2/idpresponse`.
7. Give me: `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_REGION`
   (for the API's `.env`), plus `VITE_COGNITO_AUTHORITY`,
   `VITE_COGNITO_CLIENT_ID` (for the web app's `.env`), and the OIDC provider
   name you gave it in step B.2 (for `VITE_COGNITO_IDP_NAME`, used for the
   "skip Cognito's picker" redirect hint).

### C. FlowTick workspace

1. Once Cognito is live and someone (probably you, as `global_admin`) has
   logged in and created the company's one workspace via the normal UI flow,
   grab that workspace's ID (visible in the URL, or via `GET /v1/me`).
2. Set `AUTO_PROVISION_WORKSPACE_ID` to that ID in the API's env.

## Testing plan

- Unit: `autoProvisionMembership` — zero memberships + var set → membership
  created with claim role; falls back to `member` when claim absent/invalid;
  no-op when the user already has a membership (don't duplicate/downgrade).
- Integration (existing embedded-PG harness): simulate a Cognito ID token
  carrying `custom:role: "project_admin"`, assert workspace membership +
  role after first authenticated request.
- Manual/live: sign in as a test Entra user in each of the 3 groups, confirm
  landing role in Settings → Members; sign in as a tenant user in no group,
  confirm `member` landing; confirm the login redirect never shows a Cognito
  or password screen, only the Microsoft login page.
