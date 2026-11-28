import 'server-only';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncModuleRegistry } from '@sr/core';
import { migrate, openDb, seed, type Db } from '@sr/db';

const g = globalThis as unknown as { __srDb?: Promise<Db> };

/** One embedded Postgres per server process; migrated + synthetic-seeded on first use. */
export function getDb(): Promise<Db> {
  g.__srDb ??= (async () => {
    if (process.env.DATABASE_URL) {
      // SR-003: Neon adapter is BLOCKED until the runtime role / definer-owner setup is signed off.
      throw new Error('DATABASE_URL is set but the Neon adapter is not enabled yet (BLOCKED, see docs/adr/ADR-001).');
    }
    // Keep the dev database OUTSIDE the project tree: the dev server's file watcher would otherwise
    // see PGlite's writes as source changes and refresh the page in a loop.
    const db = await openDb(process.env.PGLITE_DIR ?? join(tmpdir(), 'snowrealm-commerce-dev', 'pglite'));
    await migrate(db);
    await syncModuleRegistry(db);
    await seed(db);
    return db;
  })();
  g.__srDb.catch(() => { g.__srDb = undefined; }); // don't cache a failed boot
  return g.__srDb;
}

export const OFFICIAL_TENANT_SLUG = 'snowrealm-official';
export const DEFAULT_MARKET = 'TW';
