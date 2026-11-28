import { syncModuleRegistry } from '@sr/core';
import { migrate, openDb, seed, type Db } from '@sr/db';

/** Fresh in-memory Postgres with migrations + synthetic seed. */
export async function freshDb(): Promise<Db> {
  const db = await openDb();
  await migrate(db);
  await syncModuleRegistry(db);
  await seed(db);
  return db;
}
