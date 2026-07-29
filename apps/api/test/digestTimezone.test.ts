/**
 * The daily digest must fire at the recipient's local hour, not the server's.
 *
 * THE BUG: runDailyDigest used `now.getHours()` and `setHours(0,0,0,0)` — the
 * SERVER's clock, which is UTC in the container. So digestHour:8 sent at 08:00
 * UTC: 1:30pm in Kolkata, 3am in New York. The "due today" counts were also a
 * UTC day rather than the recipient's, which for IST (+5:30) put evening tasks
 * in the wrong day's email.
 *
 * A team can be spread across any zones, so this is asserted for several.
 */
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hourInZone, startOfDayUtc } from '@flowtick/shared';
import { schema, setUserTimezone } from '@flowtick/db';
import { runDailyDigest } from '../src/jobs/notifyJobs';
import { startTestServer } from './helpers';
import type { RunningServer } from '../src/server';

const dbUrl = inject('dbUrl');

describe('hourInZone', () => {
  it('reports the local hour, not the server hour', () => {
    // 2026-01-15T17:00Z
    const at = new Date('2026-01-15T17:00:00Z');
    expect(hourInZone('UTC', at)).toBe(17);
    expect(hourInZone('America/New_York', at)).toBe(12); // EST
    expect(hourInZone('Asia/Kolkata', at)).toBe(22); // 22:30
    expect(hourInZone('Asia/Tokyo', at)).toBe(2); // next day 02:00
    expect(hourInZone('America/Santiago', at)).toBe(14);
  });

  it('handles the midnight rollover as 0, never 24', () => {
    // 18:30Z is 00:00 IST the next day
    expect(hourInZone('Asia/Kolkata', new Date('2026-01-15T18:30:00Z'))).toBe(0);
  });
});

describe.skipIf(!dbUrl)('runDailyDigest honours users.timezone', () => {
  let server: RunningServer;

  beforeAll(async () => {
    server = await startTestServer(dbUrl);
  });

  afterAll(async () => {
    await server?.close();
  });

  /** A user in `tz` with a digestHour, plus one overdue task so there's content. */
  async function seedUser(id: string, tz: string | null, digestHour = 8): Promise<string> {
    const db = server.deps.db;
    await db
      .insert(schema.users)
      .values({ id, email: `${id}@tz.test`, prefs: { digestHour } })
      .onConflictDoNothing();
    if (tz) await setUserTimezone(db, id, tz);

    const [ws] = await db.insert(schema.workspaces).values({ name: `ws-${id}` }).returning();
    await db.insert(schema.memberships).values({ workspaceId: ws!.id, userId: id, role: 'member' });
    const [list] = await db
      .insert(schema.lists)
      .values({ workspaceId: ws!.id, ownerUserId: id, name: 'L' })
      .returning();
    await db.insert(schema.tasks).values({
      workspaceId: ws!.id,
      listId: list!.id,
      createdBy: id,
      title: 'overdue thing',
      dueAt: new Date('2020-01-01T00:00:00Z'),
    });
    return ws!.id;
  }

  // Raw sql rather than drizzle helpers: drizzle-orm is not a direct dependency
  // of apps/api, so importing `eq` here fails to resolve.
  const digestsFor = async (userId: string): Promise<{ id: string }[]> =>
    server.deps.sql`select id from notifications
                    where user_id = ${userId} and type = 'digest'`;

  it('does NOT send at 08:00 UTC to a user in Kolkata (their 1:30pm)', async () => {
    // The old code sent here. 08:00Z is 13:30 IST — past 8am local, so it would
    // ALSO send under the new rule... so pick a time that separates them:
    // 03:00Z is 08:30 IST (send) but 03:00 UTC (do not send for a UTC user).
    await seedUser('tz-kolkata', 'Asia/Kolkata');
    await seedUser('tz-utc', null); // no timezone -> UTC fallback

    await runDailyDigest(server.deps, new Date('2026-03-10T03:00:00Z'));

    expect((await digestsFor('tz-kolkata')).length).toBe(1); // 08:30 local -> sent
    expect((await digestsFor('tz-utc')).length).toBe(0); // 03:00 UTC -> too early
  });

  it('waits until the local hour for a user in New York', async () => {
    await seedUser('tz-ny', 'America/New_York');

    // 08:00Z == 03:00 EST -> too early
    await runDailyDigest(server.deps, new Date('2026-03-10T08:00:00Z'));
    expect((await digestsFor('tz-ny')).length).toBe(0);

    // 13:00Z == 09:00 EDT -> send
    await runDailyDigest(server.deps, new Date('2026-03-10T13:00:00Z'));
    expect((await digestsFor('tz-ny')).length).toBe(1);
  });

  it('sends to a user in Tokyo on their morning, which is the prior UTC day', async () => {
    await seedUser('tz-tokyo', 'Asia/Tokyo');
    // 2026-03-09T23:00Z == 2026-03-10 08:00 JST
    await runDailyDigest(server.deps, new Date('2026-03-09T23:00:00Z'));
    expect((await digestsFor('tz-tokyo')).length).toBe(1);
  });

  it('respects a custom digestHour in the user’s own zone', async () => {
    await seedUser('tz-chile', 'America/Santiago', 18);
    // 18:00Z == 15:00 in Santiago -> too early for an 18:00 preference
    await runDailyDigest(server.deps, new Date('2026-03-10T18:00:00Z'));
    expect((await digestsFor('tz-chile')).length).toBe(0);
    // 21:00Z == 18:00 Santiago -> send
    await runDailyDigest(server.deps, new Date('2026-03-10T21:00:00Z'));
    expect((await digestsFor('tz-chile')).length).toBe(1);
  });

  it('sends at most once per local day even when the job runs repeatedly', async () => {
    await seedUser('tz-once', 'Asia/Kolkata');
    for (const t of ['03:00', '05:00', '09:00', '15:00']) {
      await runDailyDigest(server.deps, new Date(`2026-03-11T${t}:00Z`));
    }
    expect((await digestsFor('tz-once')).length).toBe(1);
  });

  it('the day window is the USER’s day, not the UTC day', () => {
    // Sanity on the helper the job now uses for taskCounts bounds.
    const now = new Date('2026-03-10T20:00:00Z'); // already 11 Mar in Kolkata
    const istStart = startOfDayUtc('Asia/Kolkata', now, 0);
    expect(istStart.toISOString()).toBe('2026-03-10T18:30:00.000Z'); // 11 Mar 00:00 IST
    const utcStart = startOfDayUtc('UTC', now, 0);
    expect(utcStart.toISOString()).toBe('2026-03-10T00:00:00.000Z');
    expect(istStart.getTime()).not.toBe(utcStart.getTime());
  });
});
