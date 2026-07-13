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
