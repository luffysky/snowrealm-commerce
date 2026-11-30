/**
 * `pnpm db:check` — connect to DATABASE_URL (e.g. Neon), run the migrations, the module registry sync and the
 * synthetic seed under the advisory lock, then verify the runtime-role setup. Prints counts only: never the URL,
 * the password or any row data. Safe to run again (everything is idempotent).
 */
import { syncModuleRegistry } from '../../../modules/core/src/index.ts';
import { assertRuntimeSetup, migrate, openPgDb, seed, withMigrationLock } from '../src/index.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }
const host = (() => { try { return new URL(url).host.replace(/^[^.]+/, '…'); } catch { return '(unparseable)'; } })();
const db = openPgDb(url, { max: 2 });
try {
  let applied: string[] = [];
  await withMigrationLock(db, async () => { applied = await migrate(db); await syncModuleRegistry(db); await seed(db); });
  const setup = await assertRuntimeSetup(db);
  const n = (await db.query<{ migrations: number; tenants: number; products: number }>(
    `select (select count(*) from schema_migrations)::int as migrations, (select count(*) from tenants)::int as tenants, (select count(*) from products)::int as products`)).rows[0]!;
  console.log(`ok: host ${host}, Postgres ${setup.version}, owner role ${setup.owner}`);
  console.log(`migrations: ${n.migrations} applied in total (${applied.length} new this run); tenants ${n.tenants}; products ${n.products} (synthetic)`);
} catch (e) {
  console.error(`failed: ${(e as Error).message.replace(url, '[DATABASE_URL]')}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
