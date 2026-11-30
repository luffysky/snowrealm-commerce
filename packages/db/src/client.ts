import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from './migrations.ts';

/** Minimal query surface every module uses. Modules never get the owner connection. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Queryable & { exec(sql: string): Promise<void> }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Context derived from a *verified* membership — never from a client-supplied header (SPEC §19). */
export interface TenantContext {
  tenantId: string;
  userId: string;
  roleKey: string;
  permissions: ReadonlySet<string>;
}

function wrap(pg: PGlite): Db {
  return {
    async query<T>(sql: string, params?: unknown[]) {
      const r = await pg.query<T>(sql, params as never[]);
      return { rows: r.rows };
    },
    async exec(sql: string) { await pg.exec(sql); },
    async transaction<T>(fn: Parameters<Db['transaction']>[0]) {
      return pg.transaction(async (tx) =>
        fn({
          query: async <R>(sql: string, params?: unknown[]) => ({ rows: (await tx.query<R>(sql, params as never[])).rows }),
          exec: async (sql: string) => { await tx.exec(sql); },
        }),
      ) as Promise<T>;
    },
    async close() { await pg.close(); },
  };
}

/**
 * Local/dev/test database: embedded Postgres (PGlite) — real SQL, real RLS.
 * `dataDir` undefined → in-memory (tests). Production uses `openPgDb` (./pg.ts) when DATABASE_DRIVER=neon.
 */
export async function openDb(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;
  return wrap(pg);
}

export async function migrate(db: Db): Promise<string[]> {
  await db.exec(`create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())`);
  const { rows } = await db.query<{ id: string }>('select id from schema_migrations');
  const done = new Set(rows.map((r) => r.id));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.transaction(async (tx) => {
      await tx.exec(m.sql);
      await tx.query('insert into schema_migrations(id) values ($1)', [m.id]);
    });
    applied.push(m.id);
  }
  return applied;
}

/** Runs fn as `app_runtime` scoped to one tenant. RLS enforces isolation even if app code forgets a filter. */
export async function withTenant<T>(db: Db, ctx: Pick<TenantContext, 'tenantId' | 'userId'>, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role app_runtime');
    await tx.query(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [ctx.tenantId, ctx.userId]);
    return fn(tx);
  });
}

/** Signed-in user without a tenant yet (e.g. resolving memberships). */
export async function withUser<T>(db: Db, userId: string, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role app_runtime');
    await tx.query(`select set_config('app.user_id', $1, true)`, [userId]);
    return fn(tx);
  });
}

/** Anonymous public traffic: runtime role, no tenant → tenant tables are invisible. */
export async function withPublic<T>(db: Db, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role app_runtime');
    return fn(tx);
  });
}
