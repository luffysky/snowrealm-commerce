/**
 * First vertical slice (SPEC §30): 匿名首頁 → 商品 → 聯盟點擊 → 合成報表匯入 → Admin 成效.
 * Covers AC-05 / QA-04: original attribution, click vs report separation, idempotent re-import,
 * refunds reversed, unknown attribution kept as unknown.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importReport, recordClick } from '@sr/affiliate';
import { affiliateSummary } from '@sr/analytics';
import { getProduct, listProducts, publicLinksForOffers, requireOpenMarket } from '@sr/catalog';
import { IDS, SAMPLE_REPORT_OFFICIAL_1, SAMPLE_REPORT_OFFICIAL_2, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const A = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const imp = (csv: string) => withTenant(db, A, (q) => importReport(q, A.tenantId, {
  account_id: IDS.accounts.official, period_start: '2026-11-01', period_end: '2026-11-30', report_csv: csv,
}));

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('anonymous discovery', () => {
  it('lists published products with their cheapest valid offer', async () => {
    const page = await withPublic(db, (q) => listProducts(q, { market: 'TW', limit: 100 }));
    expect(page.items.length).toBe(45);
    const go = page.items.find((p) => p.model === 'GO13')!;
    // the cheaper offer (23,900) is expired → must not be shown as best price
    expect(go.best_offer?.price_minor).toBe('2490000');
  });

  it('paginates with an opaque cursor and visits every product exactly once', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await withPublic(db, (q) => listProducts(q, { market: 'TW', limit: 4, cursor }));
      seen.push(...page.items.map((i) => i.id));
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    expect(seen.length).toBe(45);
    expect(new Set(seen).size).toBe(45);
  });

  it('product detail hides expired offers and carries source times', async () => {
    const d = await withPublic(db, (q) => getProduct(q, IDS.product(3), 'TW'));
    expect(d.expired_offer_count).toBe(1);
    expect(d.variants[0]!.offers.map((o) => o.id)).toEqual([IDS.offer(6)]);
    expect(d.variants[0]!.offers[0]!.observed_at).toBeTruthy();
  });

  it('markets that are not approved fail closed', async () => {
    await expect(withPublic(db, (q) => requireOpenMarket(q, 'CN'))).rejects.toThrow(/disabled until approved/);
    await expect(withPublic(db, (q) => requireOpenMarket(q, 'JP'))).rejects.toThrow();
  });
});

describe('click → import → admin metrics', () => {
  it('anonymous click resolves the original link and is counted for its owner only', async () => {
    const links = await withPublic(db, (q) => publicLinksForOffers(q, 'snowrealm-official', [IDS.offer(1), IDS.offer(4)]));
    expect(links.get(IDS.offer(1))).toBe(IDS.link(1));
    const dest = await withPublic(db, (q) => recordClick(q, { link_id: IDS.link(1), placement: 'pdp', market: 'TW', session_pseudonym: 's1' }));
    expect(dest).toContain('aff=OFF-0001');
    // creator B's link keeps creator B's own affiliate ID — never swapped for the official one
    const destB = await withPublic(db, (q) => recordClick(q, { link_id: IDS.link(21), placement: 'creator', market: 'TW', session_pseudonym: 's2' }));
    expect(destB).toContain('aff=CRB-0001');
    await withPublic(db, (q) => recordClick(q, { link_id: IDS.link(4), placement: 'pdp', market: 'TW', session_pseudonym: 's3' }));
    // same event id twice → one event
    const eid = '0f0f0f0f-0000-4000-8000-000000000001';
    await withPublic(db, (q) => recordClick(q, { link_id: IDS.link(4), placement: 'pdp', market: 'TW', session_pseudonym: 's3', event_id: eid }));
    await withPublic(db, (q) => recordClick(q, { link_id: IDS.link(4), placement: 'pdp', market: 'TW', session_pseudonym: 's3', event_id: eid }));
  });

  it('unknown or inactive links do not redirect', async () => {
    const d = await withPublic(db, (q) => recordClick(q, { link_id: '0f0f0f0f-0000-4000-8000-0000000000ff', placement: 'pdp', market: 'TW', session_pseudonym: null }));
    expect(d).toBeNull();
  });

  it('imports report #1: matched + unknown + refund', async () => {
    const r = await imp(SAMPLE_REPORT_OFFICIAL_1);
    expect(r).toMatchObject({ duplicate_file: false, row_count: 6, inserted: 5, unknown: 2, adjusted: 1, duplicates: 0 });
  });

  it('re-importing the same file counts nothing', async () => {
    const r = await imp(SAMPLE_REPORT_OFFICIAL_1);
    expect(r.duplicate_file).toBe(true);
    expect(r.inserted).toBe(0);
  });

  it('report #2: repeated row not double counted, status change applied, new row added', async () => {
    const r = await imp(SAMPLE_REPORT_OFFICIAL_2);
    expect(r).toMatchObject({ inserted: 1, updated: 1, duplicates: 1 });
  });

  it('admin metrics keep clicks, conversions and commission separate', async () => {
    const s = await withTenant(db, A, (q) => affiliateSummary(q));
    expect(s.clicks).toBe(3); // official links only; creator B click is not here
    expect(s.impressions).toBeNull();
    const twd = s.by_currency.find((c) => c.currency === 'TWD')!;
    expect(twd.matched_conversions).toBe(4);   // TX-1001, 1002, 1003, 1006
    expect(twd.unknown_conversions).toBe(2);   // TX-1004 (no sub_id), TX-1005 (foreign sub_id)
    // confirmed: 987 + 1587 + 569.70 + 89 + 464 + 89.70 = 3786.40 TWD
    expect(twd.confirmed_commission_minor).toBe('378640');
    expect(twd.adjustments_minor).toBe('-158700'); // TX-1002 refunded
    expect(twd.net_confirmed_commission_minor).toBe('219940');
    expect(twd.pending_commission_minor).toBe('0');
    // matched net = 987 + 0 (1587-1587) + 569.70 + 89.70 = 1646.40 → EPC = 164640 / 3 clicks
    expect(twd.matched_net_confirmed_minor).toBe('164640');
    expect(twd.epc_minor).toBe('54880');
    expect(twd.unknown_net_confirmed_minor).toBe('55300');
  });

  it('a malformed report imports nothing (all-or-nothing, 422)', async () => {
    const bad = SAMPLE_REPORT_OFFICIAL_2.replace('2990,89.70', '2990,89.705') + '\ntransaction,TX-9,,sale,not-a-date,,1,1,TWD,confirmed,';
    await expect(imp(bad)).rejects.toMatchObject({ code: 'rule_violation' });
    const s = await withTenant(db, A, (q) => affiliateSummary(q));
    expect(s.by_currency[0]!.confirmed_commission_minor).toBe('378640');
  });

  it('an adjustment for a transaction that does not exist rolls the whole import back', async () => {
    const csv = SAMPLE_REPORT_OFFICIAL_1.split('\n')[0] + '\ntransaction,TX-7001,,sale,2026-11-28T00:00:00Z,,100,1,TWD,confirmed,\nadjustment,ADJ-9,TX-NOPE,,2026-11-28T00:00:00Z,,,-1,TWD,,x';
    await expect(imp(csv)).rejects.toThrow(/unknown transaction/);
    const n = await withTenant(db, A, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from affiliate_transactions where external_event_id = 'TX-7001'`)).rows[0]!.n);
    expect(n).toBe(0);
  });

  it('import emits an outbox event and an audit record atomically', async () => {
    const r = await withTenant(db, A, async (q) => ({
      outbox: (await q.query<{ n: number }>(`select count(*)::int as n from outbox where type = 'affiliate.report_imported.v1'`)).rows[0]!.n,
      audit: (await q.query<{ n: number }>(`select count(*)::int as n from audit_events where action = 'affiliate.import'`)).rows[0]!.n,
    }));
    expect(r).toEqual({ outbox: 2, audit: 2 });
  });
});
