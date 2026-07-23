/**
 * emailService (plan.md Task 2) — mirrors push.test.ts / pushService semantics:
 * env-gated singleton with a mock `send` seam. Disabled when unconfigured;
 * respects per-category + master toggles; `invite` ignores toggles; a throwing
 * `send` is swallowed (never throws, returns false).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb, createSql, schema, type Db, type Sql } from '@flowtick/db';
import {
  configureEmailService,
  isEmailEnabled,
  resetEmailService,
  sendEmailToAddress,
  sendEmailToUser,
  type EmailMessage,
} from '../src/notify/emailService';

const dbUrl = inject('dbUrl');

describe.skipIf(!dbUrl)('emailService', () => {
  let sql: Sql;
  let db: Db;

  beforeAll(() => {
    sql = createSql(dbUrl);
    db = createDb(sql);
  });

  afterEach(() => resetEmailService());

  afterAll(async () => {
    resetEmailService();
    await sql.end({ timeout: 5 });
  });

  async function makeUser(emailPrefs?: Record<string, unknown>): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.users).values({
      id,
      email: `${id}@example.test`,
      ...(emailPrefs ? { prefs: { email: emailPrefs } } : {}),
    });
    return id;
  }

  const msg = (category: 'reminders' | 'digest' | 'invite') => ({
    subject: 'Task reminder here',
    html: '<p>hi</p>',
    text: 'hi',
    category,
  });

  it('disabled when unconfigured: returns false, send never called', async () => {
    const id = await makeUser();
    expect(isEmailEnabled()).toBe(false);
    expect(await sendEmailToUser(db, id, msg('reminders'))).toBe(false);
  });

  it('respects a category toggle set to off (send not called)', async () => {
    const calls: EmailMessage[] = [];
    configureEmailService({ send: async (m) => void calls.push(m) });
    const id = await makeUser({ enabled: true, digest: false });
    expect(await sendEmailToUser(db, id, msg('digest'))).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('respects the master enabled=false switch', async () => {
    const calls: EmailMessage[] = [];
    configureEmailService({ send: async (m) => void calls.push(m) });
    const id = await makeUser({ enabled: false });
    expect(await sendEmailToUser(db, id, msg('reminders'))).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('category invite sends regardless of prefs', async () => {
    const calls: EmailMessage[] = [];
    configureEmailService({ send: async (m) => void calls.push(m) });
    const id = await makeUser({ enabled: false, digest: false });
    expect(await sendEmailToUser(db, id, msg('invite'))).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('calls send with the rendered subject when enabled + toggle on', async () => {
    const calls: EmailMessage[] = [];
    configureEmailService({ send: async (m) => void calls.push(m) });
    const id = await makeUser({ enabled: true, reminders: true });
    expect(await sendEmailToUser(db, id, msg('reminders'))).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.subject).toBe('Task reminder here');
    expect(calls[0]!.to).toContain('@example.test');
  });

  it('swallows a throwing send (returns false, no throw)', async () => {
    configureEmailService({
      send: async () => {
        throw new Error('SES boom');
      },
    });
    const id = await makeUser({ enabled: true, reminders: true });
    let threw = false;
    let result: boolean | undefined;
    try {
      result = await sendEmailToUser(db, id, msg('reminders'));
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
    expect(result).toBe(false);
  });

  it('sendEmailToAddress respects only the enabled flag', async () => {
    expect(await sendEmailToAddress('nobody@example.test', { subject: 's', html: 'h', text: 't' })).toBe(
      false,
    );
    const calls: EmailMessage[] = [];
    configureEmailService({ send: async (m) => void calls.push(m) });
    expect(await sendEmailToAddress('nobody@example.test', { subject: 's', html: 'h', text: 't' })).toBe(
      true,
    );
    expect(calls[0]!.to).toBe('nobody@example.test');
  });
});
