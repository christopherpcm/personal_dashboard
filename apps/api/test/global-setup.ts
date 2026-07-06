import { migrateWithLock } from '@flowtick/db';
import { startTestDb, type TestDb } from '@flowtick/db/testing';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrl: string;
  }
}

let db: TestDb | null = null;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  db = await startTestDb('flowtick_api_test');
  if (db) {
    await migrateWithLock(db.url);
  }
  project.provide('dbUrl', db?.url ?? '');
  return async () => {
    await db?.stop();
  };
}
