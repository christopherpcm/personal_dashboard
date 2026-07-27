/**
 * Bootstrap-scope helpers (plan.md §5.3): the only queries that legitimately
 * run WITHOUT a workspace scope. They deal with identity (users), workspace
 * membership resolution, workspace creation, and login-time invite matching.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { INBOX_LIST_NAME, type Role } from '@flowtick/shared';
import type { Db } from './client';
import { invites, lists, memberships, users, workspaces } from './schema';
import { DomainError } from './tasks/errors';

export interface IdentityClaims {
  sub: string;
  email: string;
  name?: string | undefined;
}

/**
 * Postgres 23505 on users_email_unique = the concurrent-first-login race:
 * the browser fires several requests in parallel on load, each hitting
 * authMiddleware -> upsertUserFromClaims for the same brand-new user. Two
 * concurrent inserts can both pass the ON CONFLICT (id) check before either
 * commits, so the loser hits the *other* unique constraint (email) instead
 * of the id conflict target it was meant to handle. Same cause-chain walk as
 * isForeignKeyViolation above.
 */
function isEmailUniqueViolation(err: unknown): boolean {
  for (let cursor = err, depth = 0; cursor && depth < 5; depth += 1) {
    if (
      typeof cursor === 'object' &&
      'code' in cursor &&
      cursor.code === '23505' &&
      'constraint_name' in cursor &&
      cursor.constraint_name === 'users_email_unique'
    ) {
      return true;
    }
    cursor = (cursor as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Thrown when a token's email claim is already bound to a DIFFERENT identity
 * (a different Cognito `sub`). Never swallow this: it means either a
 * misconfigured user pool (email not enforced unique / a second IdP minting a
 * fresh sub for a known address) or an account-takeover attempt.
 */
export function identityConflict(): DomainError {
  return new DomainError(
    409,
    'conflict',
    'This email address is already linked to a different sign-in identity. ' +
      'Contact your workspace administrator.',
  );
}

/** Upsert the users row from verified token claims (login side effect #1). */
export async function upsertUserFromClaims(db: Db, claims: IdentityClaims) {
  const email = claims.email.toLowerCase();
  try {
    const rows = await db
      .insert(users)
      .values({ id: claims.sub, email, displayName: claims.name ?? null })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          email,
          ...(claims.name !== undefined ? { displayName: claims.name } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error('user upsert returned no row');
    return row;
  } catch (err) {
    if (isEmailUniqueViolation(err)) {
      const existing = await findUserByEmail(db, email);
      // SECURITY: only the concurrent-first-login race for the SAME identity may
      // fall back to the existing row. A row owned by a different `sub` means a
      // different person owns this address — returning it would hand the caller
      // that account (authentication bypass). Fail closed instead.
      if (existing && existing.id === claims.sub) return existing;
      if (existing) {
        console.error(
          `[auth] identity conflict: token sub "${claims.sub}" presented email ` +
            `already bound to user "${existing.id}" — refusing to merge`,
        );
        throw identityConflict();
      }
    }
    throw err;
  }
}

/**
 * Accept any open invites matching the verified email claim (login side
 * effect #2): create the membership and stamp accepted_at.
 */
export async function acceptOpenInvites(db: Db, userId: string, email: string): Promise<number> {
  const lowered = email.toLowerCase();
  const open = await db
    .select()
    .from(invites)
    .where(and(eq(invites.email, lowered), isNull(invites.acceptedAt)));
  if (open.length === 0) return 0;

  let accepted = 0;
  for (const invite of open) {
    await db.transaction(async (tx) => {
      await tx
        .insert(memberships)
        .values({ workspaceId: invite.workspaceId, userId, role: invite.role })
        .onConflictDoNothing();
      await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, invite.id));
      // Every member gets an Inbox in each workspace they join.
      await ensureInbox(tx, invite.workspaceId, userId);
    });
    accepted += 1;
  }
  return accepted;
}

/**
 * Auto-provision workspace membership for a user who has none yet, using a
 * role sourced from an external IdP claim (Entra ID via Cognito attribute
 * mapping). No-op — and never downgrades an existing role — if the user
 * already belongs to `workspaceId`.
 *
 * Fail-safe: this runs on every authenticated request (`authMiddleware`), so
 * if `AUTO_PROVISION_WORKSPACE_ID` is misconfigured (typo, or the workspace
 * was deleted after the env var was set), the insert below hits a foreign-key
 * violation. Letting that propagate would 500 every request for every user —
 * so it's caught and treated as a safe no-op instead.
 */
export async function autoProvisionMembership(
  db: Db,
  workspaceId: string,
  userId: string,
  role: Role,
): Promise<boolean> {
  const existing = await findMembership(db, workspaceId, userId);
  if (existing) return false;

  try {
    await db.transaction(async (tx) => {
      await tx.insert(memberships).values({ workspaceId, userId, role }).onConflictDoNothing();
      await ensureInbox(tx, workspaceId, userId);
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      console.warn(
        `[bootstrap] autoProvisionMembership: AUTO_PROVISION_WORKSPACE_ID (${workspaceId}) ` +
          'does not reference an existing workspace (foreign-key violation); treating as a ' +
          'no-op instead of failing the request. Check that AUTO_PROVISION_WORKSPACE_ID is ' +
          'set correctly and the workspace has not been deleted.',
      );
      return false;
    }
    throw err;
  }
  return true;
}

/**
 * Postgres 23503 = foreign_key_violation. Drizzle wraps the underlying
 * `postgres` package's PostgresError in a `DrizzleQueryError`, preserving the
 * original on `.cause` (same pattern as `isPgInvalidTextError` in
 * apps/api/src/errors.ts), so walk the cause chain rather than checking only
 * the outermost error.
 */
function isForeignKeyViolation(err: unknown): boolean {
  for (let cursor = err, depth = 0; cursor && depth < 5; depth += 1) {
    if (typeof cursor === 'object' && 'code' in cursor && cursor.code === '23503') return true;
    cursor = (cursor as { cause?: unknown }).cause;
  }
  return false;
}

/** Identity lookup (global table, not tenant data). */
export async function findUserByEmail(db: Db, email: string) {
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, email.toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}

/** Identity + prefs lookup by id (email notifications read the recipient here). */
export async function findUserById(
  db: Db,
  userId: string,
): Promise<{ email: string; prefs: unknown } | null> {
  const rows = await db
    .select({ email: users.email, prefs: users.prefs })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

/** Resolve the caller's membership for the isolation gate. */
export async function findMembership(db: Db, workspaceId: string, userId: string) {
  const rows = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/** All workspaces the user belongs to, with their role. */
export async function workspacesForUser(db: Db, userId: string) {
  return db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      role: memberships.role,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(memberships.workspaceId, workspaces.id))
    .where(eq(memberships.userId, userId));
}

/**
 * Create a workspace: creator becomes global_admin and gets an Inbox list
 * (plan.md §5.3 / prompt).
 */
export async function createWorkspace(db: Db, name: string, creatorId: string) {
  return db.transaction(async (tx) => {
    const wsRows = await tx.insert(workspaces).values({ name, createdBy: creatorId }).returning();
    const workspace = wsRows[0];
    if (!workspace) throw new Error('workspace insert returned no row');
    await tx.insert(memberships).values({
      workspaceId: workspace.id,
      userId: creatorId,
      role: 'global_admin' satisfies Role,
    });
    await ensureInbox(tx, workspace.id, creatorId);
    return workspace;
  });
}

type TxOrDb = Pick<Db, 'insert'>;

/** Idempotently create the user's Inbox list in a workspace. */
export async function ensureInbox(db: TxOrDb, workspaceId: string, ownerUserId: string) {
  await db
    .insert(lists)
    .values({ workspaceId, ownerUserId, name: INBOX_LIST_NAME, isInbox: true })
    .onConflictDoNothing();
}
