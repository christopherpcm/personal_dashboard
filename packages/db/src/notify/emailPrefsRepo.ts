/**
 * Email-preferences repo (plan.md Task 3): read/write the per-user email
 * toggles persisted in `users.prefs.email`. Reads normalize through
 * `normalizeEmailPrefs` (defaults every field true); the setter shallow-merges
 * a single key into the email sub-object, preserving unrelated top-level prefs
 * (digestHour, autoSchedule, …).
 */
import { eq } from 'drizzle-orm';
import { normalizeEmailPrefs, type EmailPrefs } from '@flowtick/shared';
import type { Db } from '../client';
import { users } from '../schema';

/** Read the user's normalized email prefs (all-true default when unset). */
export async function getEmailPrefs(db: Db, userId: string): Promise<EmailPrefs> {
  const rows = await db
    .select({ prefs: users.prefs })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return normalizeEmailPrefs(rows[0]?.prefs);
}

/**
 * Flip a single email toggle. Reads the current prefs, normalizes the email
 * sub-object to a complete set, overrides `key`, and writes it back under
 * `email` without disturbing other prefs keys.
 */
export async function setEmailPref(
  db: Db,
  userId: string,
  key: keyof EmailPrefs,
  value: boolean,
): Promise<void> {
  const rows = await db
    .select({ prefs: users.prefs })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const current = rows[0]?.prefs;
  const base = current && typeof current === 'object' ? (current as Record<string, unknown>) : {};
  const email: EmailPrefs = { ...normalizeEmailPrefs(base), [key]: value };
  await db
    .update(users)
    .set({ prefs: { ...base, email }, updatedAt: new Date() })
    .where(eq(users.id, userId));
}
