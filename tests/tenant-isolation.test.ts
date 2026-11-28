/**
 * AC-02 / QA-02 / SEC-02: tenant A (official) vs tenant B (creator) vs anonymous.
 * Isolation is enforced by Postgres RLS under the runtime role, not only by app code.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importReport } from '@sr/affiliate';
import { affiliateSummary } from '@sr/analytics';
import { IDS, SAMPLE_REPORT_OFFICIAL_1, withPublic, withTenant, withUser, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const A = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const TENANT_TABLES = ['affiliate_accounts', 'affiliate_links', 'affiliate_imports', 'affiliate_transactions',
  'affiliate_adjustments', 'tenant_recommendations', 'events', 'audit_events', 'outbox'];

let db: Db;
beforeAll(async () => {
  db = await freshDb();
  await withTenant(db, A, (q) => importReport(q, A.tenantId, {
    account_id: IDS.accounts.official, period_start: '2026-11-01', period_end: '2026-11-30', report_csv: SAMPLE_REPORT_OFFICIAL_1,
  }));
});
afterAll(async () => { await db.close(); });

describe('tenant isolation', () => {
  it('runtime role cannot bypass RLS', async () => {
    const { rows } = await db.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
      `select rolbypassrls, rolsuper from pg_roles where rolname = 'app_runtime'`);
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
  });

  it.each(TENANT_TABLES)('anonymous sees no rows in %s', async (table) => {
    const n = await withPublic(db, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n);
    expect(n).toBe(0);
  });

  it.each(TENANT_TABLES)('tenant B never sees tenant A rows in %s', async (table) => {
    const leaked = await withTenant(db, B, async (q) =>
      (await q.query<{ n: number }>(`select count(*)::int as n from ${table} where tenant_id <> $1`, [B.tenantId])).rows[0]!.n);
    expect(leaked).toBe(0);
  });

  it('tenant B cannot read A by id, even when guessing it', async () => {
    const rows = await withTenant(db, B, async (q) => (await q.query('select * from affiliate_accounts where id = $1', [IDS.accounts.official])).rows);
    expect(rows).toEqual([]);
  });

  it('tenant B cannot write rows into tenant A', async () => {
    await expect(withTenant(db, B, (q) => q.query(
      `insert into affiliate_links (tenant_id, account_id, offer_id, destination) values ($1,$2,$3,'https://x.example')`,
      [A.tenantId, IDS.accounts.official, IDS.offer(1)]))).rejects.toThrow(/row-level security/);
  });

  it('composite FK blocks B linking to A’s account under its own tenant_id', async () => {
    await expect(withTenant(db, B, (q) => q.query(
      `insert into affiliate_links (tenant_id, account_id, offer_id, destination) values ($1,$2,$3,'https://x.example')`,
      [B.tenantId, IDS.accounts.official, IDS.offer(1)]))).rejects.toThrow();
  });

  it('tenant B cannot import into A’s account (not found, not forbidden-leak)', async () => {
    await expect(withTenant(db, B, (q) => importReport(q, B.tenantId, {
      account_id: IDS.accounts.official, period_start: '2026-11-01', period_end: '2026-11-30', report_csv: SAMPLE_REPORT_OFFICIAL_1,
    }))).rejects.toThrow(/not found/);
  });

  it('tenant B analytics contain none of A’s commission', async () => {
    const s = await withTenant(db, B, (q) => affiliateSummary(q));
    expect(s.by_currency).toEqual([]);
    expect(s.by_link.every((l) => l.link_id.startsWith('e0000001-0000-4000-8000-00000000002'))).toBe(true);
  });

  it('runtime role has no DDL and cannot delete ledgers', async () => {
    await expect(withTenant(db, A, (q) => q.query('drop table affiliate_transactions'))).rejects.toThrow();
    await expect(withTenant(db, A, (q) => q.query('delete from affiliate_transactions'))).rejects.toThrow(/permission denied/);
    await expect(withTenant(db, A, (q) => q.query('update affiliate_transactions set commission_minor = 0'))).rejects.toThrow(/permission denied/);
  });

  it('users only see themselves; memberships only their own', async () => {
    const r = await withUser(db, IDS.users.creatorB, async (q) => ({
      users: (await q.query<{ id: string }>('select id from users')).rows.map((x) => x.id),
      memberships: (await q.query<{ tenant_id: string }>('select tenant_id from memberships')).rows.map((x) => x.tenant_id),
    }));
    expect(r.users).toEqual([IDS.users.creatorB]);
    expect(r.memberships).toEqual([IDS.tenants.creatorB]);
  });

  it('owner_user_id of tenants is not readable by the runtime role', async () => {
    await expect(withPublic(db, (q) => q.query('select owner_user_id from tenants'))).rejects.toThrow(/permission denied/);
  });
});
