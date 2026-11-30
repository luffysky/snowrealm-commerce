import 'server-only';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncModuleRegistry } from '@sr/core';
import { assertRuntimeSetup, migrate, openDb, openPgDb, seed, withMigrationLock, type Db } from '@sr/db';

const g = globalThis as unknown as { __srDb?: Promise<Db> };

/** One embedded Postgres per server process; migrated + synthetic-seeded on first use. */
export function getDb(): Promise<Db> {
  g.__srDb ??= (async () => {
    // Neon / Postgres: explicit opt-in, so linking a database in Vercel never switches a live site by itself.
    // Migrations + registry sync + synthetic seed run under an advisory lock; the role setup is checked (fail closed).
    // Never during `next build`: prerendering runs in several workers on the build machine (another region), and a first
    // migrate + seed over the network would time pages out. Static pages are prerendered from the in-memory synthetic seed
    // (the same data); requests at runtime use Neon.
    const building = process.env.NEXT_PHASE === 'phase-production-build';
    if (process.env.DATABASE_URL && process.env.DATABASE_DRIVER === 'neon' && !building) {
      // Migrations go over the DIRECT (unpooled) connection: a session advisory lock through Neon's transaction-mode
      // pooler could stay held on a pooled server connection and block every later boot. Queries use the pool.
      const migrator = openPgDb(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL, { max: 2 });
      try {
        await withMigrationLock(migrator, async () => {
          const applied = await migrate(migrator);
          const empty = (await migrator.query<{ n: number }>(`select count(*)::int as n from tenants`)).rows[0]!.n === 0;
          // registry sync + synthetic seed are idempotent but cost many round trips; run them only when needed
          if (applied.length > 0 || empty || process.env.SR_BOOT_SEED === '1') {
            await syncModuleRegistry(migrator);
            await seed(migrator);
          }
        });
      } finally {
        await migrator.close();
      }
      const pgdb = openPgDb(process.env.DATABASE_URL, { max: Number(process.env.DATABASE_POOL_MAX ?? 3) });
      await assertRuntimeSetup(pgdb);
      return pgdb;
    }
    if (process.env.DATABASE_URL && !building) {
      console.warn('[db] DATABASE_URL is set but DATABASE_DRIVER is not "neon"; still using the embedded database (PGlite).');
    }
    // Keep the dev database OUTSIDE the project tree: the dev server's file watcher would otherwise
    // see PGlite's writes as source changes and refresh the page in a loop.
    // `next build` prerenders with several worker processes at once. PGlite allows only one process
    // per data directory, so concurrent workers sharing it fail at random ("PGlite failed to
    // initialize"). During the build each worker gets its own in-memory copy (same migrations + seed).
    const db = await openDb(building ? undefined : (process.env.PGLITE_DIR ?? join(tmpdir(), 'snowrealm-commerce-dev', 'pglite')));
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
