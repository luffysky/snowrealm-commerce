import pg from 'pg';
import type { Db, Queryable } from './client.ts';

/**
 * Production database adapter (Neon or any Postgres 15+) behind the same `Db` interface as PGlite, so every module,
 * RLS policy and test runs unchanged. Type parsing is aligned with PGlite: int8 → number (amounts are kept in minor
 * units well below 2^53), int8[] → number[], date → Date at UTC midnight. numeric stays a string in both.
 */
const INT8 = 20, INT8_ARRAY = 1016, INT4_ARRAY = 1007, DATE = 1082;
const types = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (format !== 'binary') {
      if (oid === INT8) return (v: string) => Number(v);
      if (oid === INT8_ARRAY) return pg.types.getTypeParser(INT4_ARRAY as never, 'text');
      if (oid === DATE) return (v: string) => new Date(`${v}T00:00:00Z`);
    }
    return pg.types.getTypeParser(oid as never, format);
  },
} as pg.CustomTypesConfig;

export interface PgOptions { max?: number; idleTimeoutMillis?: number; connectionTimeoutMillis?: number }

/** Opens a pooled connection. Neon URLs carry `sslmode=require`; use the pooled host on serverless. */
export type PgDb = Db & { pool: pg.Pool; connectionString: string };

/**
 * Neon URLs carry sslmode=require; node-postgres already treats it as verify-full and warns on every boot. Say
 * verify-full explicitly (the same behaviour, no warning, and it stays strict when pg changes the alias in v9).
 */
export function strictSsl(url: string): string {
  return url.replace(/([?&])sslmode=(?:prefer|require|verify-ca)(?=&|$)/, '$1sslmode=verify-full');
}

export function openPgDb(rawConnectionString: string, opts: PgOptions = {}): PgDb {
  const connectionString = strictSsl(rawConnectionString);
  const pool = new pg.Pool({ connectionString, types, max: opts.max ?? 3, idleTimeoutMillis: opts.idleTimeoutMillis ?? 10_000,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 10_000 });
  pool.on('error', (e) => console.error('[db] idle client error', e.message)); // never crash the process on a dropped idle connection
  const q = (c: pg.Pool | pg.PoolClient): Queryable & { exec(sql: string): Promise<void> } => ({
    async query<T>(sql: string, params?: unknown[]) { return { rows: (await c.query(sql, params as unknown[])).rows as T[] }; },
    async exec(sql: string) { await c.query(sql); }, // simple protocol: several statements are allowed
  });
  return {
    pool,
    connectionString,
    ...q(pool),
    async transaction<T>(fn: (tx: Queryable & { exec(sql: string): Promise<void> }) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn(q(client));
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    async close() { await pool.end(); },
  };
}

/** Runs fn while holding a cluster-wide advisory lock, so concurrent serverless instances never migrate at once. */
export async function withMigrationLock<T>(db: PgDb, fn: () => Promise<T>): Promise<T> {
  // a dedicated connection outside the pool holds the lock, so fn can use the whole pool (no self-deadlock)
  const c = new pg.Client({ connectionString: db.connectionString, types });
  await c.connect();
  try {
    await c.query('select pg_advisory_lock(727001)');
    return await fn();
  } finally {
    await c.query('select pg_advisory_unlock(727001)').catch(() => undefined);
    await c.end().catch(() => undefined);
  }
}

/**
 * Checks the assumptions the schema relies on, and refuses to serve if they do not hold (fail closed):
 * - the owner bypasses RLS (Neon roles have BYPASSRLS; tables use FORCE RLS and SECURITY DEFINER functions run as owner),
 * - the owner may SET ROLE app_runtime (granted by migration 0029),
 * - app_runtime itself does NOT bypass RLS.
 */
export async function assertRuntimeSetup(db: Db): Promise<{ owner: string; version: string }> {
  const r = (await db.query<{ owner: string; bypass: boolean; superuser: boolean; runtime_bypass: boolean; version: string }>(
    `select current_user as owner, r.rolbypassrls as bypass, r.rolsuper as superuser,
            (select rolbypassrls or rolsuper from pg_roles where rolname = 'app_runtime') as runtime_bypass, current_setting('server_version') as version
       from pg_roles r where r.rolname = current_user`)).rows[0];
  if (!r) throw new Error('[db] cannot read the current role');
  if (!r.bypass && !r.superuser) {
    throw new Error(`[db] role "${r.owner}" does not bypass row-level security. Use the database owner role (Neon roles have BYPASSRLS); refusing to start.`);
  }
  if (r.runtime_bypass) throw new Error('[db] app_runtime must NOT bypass row-level security; refusing to start.');
  try {
    await db.transaction(async (tx) => { await tx.exec('set local role app_runtime'); });
  } catch (e) {
    throw new Error(`[db] role "${r.owner}" cannot SET ROLE app_runtime (${(e as Error).message}); run the migrations first.`);
  }
  return { owner: r.owner, version: r.version };
}
