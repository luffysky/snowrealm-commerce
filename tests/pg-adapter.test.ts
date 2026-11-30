/**
 * The production adapter (`openPgDb`, node-postgres) over the real Postgres wire protocol: PGlite served by
 * pglite-socket. Migrations, seed, RLS isolation, transactions and type parsing must behave exactly like the
 * embedded adapter, so switching to Neon changes nothing for the modules.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { syncModuleRegistry } from '@sr/core';
import { listCopyDrafts } from '@sr/copy';
import { assertRuntimeSetup, IDS, migrate, MIGRATIONS, openPgDb, strictSsl, seed, withMigrationLock, withPublic, withTenant, type Db } from '@sr/db';
import { searchCatalog } from '@sr/catalog';
import { listOffers } from '@sr/product-radar';

const PORT = 55400 + Math.floor(Math.random() * 400);

describe('pg adapter over the wire', () => {
  let server: PGLiteSocketServer;
  let db: ReturnType<typeof openPgDb>;
  beforeAll(async () => {
    const pglite = new PGlite();
    await pglite.waitReady;
    server = new PGLiteSocketServer({ db: pglite, port: PORT, host: '127.0.0.1', maxConnections: 2 }); // pool (1) + the migration-lock connection
    await server.start();
    db = openPgDb(`postgres://postgres@127.0.0.1:${PORT}/postgres`, { max: 1 });
    await withMigrationLock(db, async () => { await migrate(db); await syncModuleRegistry(db); await seed(db); });
  }, 120_000);
  afterAll(async () => { await db?.close(); await server?.stop(); });

  it('migrates every step once and passes the runtime-role check', async () => {
    const ids = (await db.query<{ id: string }>(`select id from schema_migrations order by id`)).rows.map((r) => r.id);
    expect(ids).toEqual(MIGRATIONS.map((m) => m.id).sort());
    expect(ids).toContain('0029_runtime_membership');
    expect(await migrate(db)).toEqual([]); // idempotent
    await expect(assertRuntimeSetup(db as Db)).resolves.toMatchObject({ owner: 'postgres' });
  });

  it('says verify-full explicitly for Neon-style sslmode=require URLs (same behaviour, no warning)', () => {
    expect(strictSsl('postgres://u:p@h/db?sslmode=require&channel_binding=require')).toBe('postgres://u:p@h/db?sslmode=verify-full&channel_binding=require');
    expect(strictSsl('postgres://u@h/db?x=1&sslmode=prefer')).toBe('postgres://u@h/db?x=1&sslmode=verify-full');
    expect(strictSsl('postgres://u@h/db')).toBe('postgres://u@h/db');
  });

  it('parses types like PGlite: int8 → number, date → UTC midnight, numeric → string, arrays', async () => {
    const r = (await db.query<{ a: number; d: Date; n: string; arr: number[]; t: string[] }>(
      `select 3::int8 as a, '2026-01-02'::date as d, 1.25::numeric(6,4) as n, array[1,2]::int8[] as arr, array['x','y'] as t`)).rows[0]!;
    expect(r).toEqual({ a: 3, d: new Date('2026-01-02T00:00:00Z'), n: '1.2500', arr: [1, 2], t: ['x', 'y'] });
  });

  it('transactions commit or roll back as a unit; exec runs several statements', async () => {
    await db.exec(`create temporary table if not exists t_probe (x int); insert into t_probe values (1);`);
    await expect(db.transaction(async (tx) => { await tx.query(`insert into t_probe values (2)`); throw new Error('boom'); })).rejects.toThrow('boom');
    await db.transaction(async (tx) => { await tx.query(`insert into t_probe values (3)`); });
    // temp tables are per connection; the pool has one connection here
    expect((await db.query<{ x: number }>(`select x from t_probe order by x`)).rows.map((r) => r.x)).toEqual([1, 3]);
  });

  it('RLS and the module code work unchanged through the adapter', async () => {
    const pub = await withPublic(db, (q) => searchCatalog(q, { market: 'TW' }));
    expect(pub.items.length).toBeGreaterThan(0);
    const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
    const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
    expect(await withTenant(db, B, (q) => listCopyDrafts(q))).toEqual([]);
    await expect(withTenant(db, B, (q) => q.query(`update tenant_plans set plan = 'business'`))).rejects.toThrow(/permission denied/);
    expect((await withTenant(db, B, (q) => q.query(`select * from product_research_seeds`))).rows).toEqual([]);
    expect((await withTenant(db, OFF, (q) => q.query(`select * from product_research_seeds`))).rows).toHaveLength(6);
    expect((await withTenant(db, OFF, (q) => listOffers(q))).items).toEqual([]);
  });
});
