import type { TestProject } from 'vitest/node';
import { migrateWithLock } from '../src/migrate';
import { startTestDb, type TestDb } from '../src/testing';

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrl: string;
  }
}

let db: TestDb | null = null;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  db = await startTestDb('flowtick_db_test');
  if (db) {
    await migrateWithLock(db.url);
  }
  project.provide('dbUrl', db?.url ?? '');
  return async () => {
    await db?.stop();
  };
}
