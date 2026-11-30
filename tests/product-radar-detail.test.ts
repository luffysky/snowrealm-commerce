/** Product Radar PR-UI-03/08 (offer detail, comparison: total cost, unknown ≠ 0, uncertainties) and PR-UI-10 (platform provider desk). */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addPolicyVersion, compareOffers, createSearchJob, gate, getOfferDetail, importOfferCsv, listOffers, listProviderAdmin, mockAdapter, providerAudit,
  setCapabilityStatus, setOfferFacts, setProviderEmergency, totalOf, CSV_HEADERS,
} from '@sr/product-radar';
import { IDS, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const STAFF = { officialTenantId: IDS.tenants.official, userId: IDS.users.official };
const csv = (...rows: string[]) => [CSV_HEADERS.join(','), ...rows].join('\n');
const NOW = new Date('2026-11-30T00:00:00Z');

describe('product radar detail and comparison', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  const importTwo = () => withTenant(db, B, (q) => importOfferCsv(q, B, 'shopee_tw', csv(
    'sp-1,桌面掛燈 X,北極光,LX-1,TW,1200,TWD,2026-11-29T00:00:00Z,in_stock,5%,https://shopee.tw/item/1',
    'sp-2,桌面掛燈 X 另一賣家,北極光,LX-1,TW,1100,TWD,2026-11-29T00:00:00Z,unknown,,https://shopee.tw/item/2',
    'sp-3,價格未知的燈,北極光,LX-9,TW,,,,unknown,,',
  )));
  const idOf = async (item: string) => (await withTenant(db, B, (q) => listOffers(q))).items.find((o) => o.provider_item_id === item)!.id;

  it('total cost: exact only with shipping, otherwise "at least" or unknown — never 0', () => {
    expect(totalOf({ price_minor: '120000', shipping_minor: null, currency: 'TWD' })).toEqual({ kind: 'at_least', minor: 120000n, currency: 'TWD' });
    expect(totalOf({ price_minor: '120000', shipping_minor: '6000', currency: 'TWD' })).toEqual({ kind: 'exact', minor: 126000n, currency: 'TWD' });
    expect(totalOf({ price_minor: null, shipping_minor: null, currency: null })).toEqual({ kind: 'unknown' });
  });

  it('detail lists uncertainties and the same model on other rows; the member adds shipping and commission evidence', async () => {
    await importTwo();
    const id = await idOf('sp-1');
    let d = await withTenant(db, B, (q) => getOfferDetail(q, id, NOW));
    expect(d.total).toEqual({ kind: 'at_least', minor: 120000n, currency: 'TWD' });
    expect(d.commission_estimate).toEqual({ minor: 6000n, currency: 'TWD' });
    expect(d.uncertainties.map((u) => u.code)).toEqual(['shipping_unknown', 'commission_unverified']);
    expect(d.others.map((o) => o.provider_item_id)).toEqual(['sp-2']);

    // evidence needs a link; dates need the link; until >= checked
    await expect(withTenant(db, B, (q) => setOfferFacts(q, B, id, { shipping: '', evidenceUrl: '', checkedAt: '2026-11-20', validUntil: '' }))).rejects.toThrow(/證據連結/);
    await expect(withTenant(db, B, (q) => setOfferFacts(q, B, id, { shipping: '', evidenceUrl: 'http://x.example', checkedAt: '', validUntil: '' }))).rejects.toThrow(/https/);
    await expect(withTenant(db, B, (q) => setOfferFacts(q, B, id, { shipping: '', evidenceUrl: 'https://x.example/p', checkedAt: '2026-11-20', validUntil: '2026-11-01' }))).rejects.toThrow(/早於/);
    await expect(withTenant(db, B, (q) => setOfferFacts(q, B, id, { shipping: '-5', evidenceUrl: '', checkedAt: '', validUntil: '' }))).rejects.toThrow();
    await withTenant(db, B, (q) => setOfferFacts(q, B, id, { shipping: '60', evidenceUrl: 'https://affiliate.shopee.tw/offer/1', checkedAt: '2026-11-20', validUntil: '2026-11-25' }));
    d = await withTenant(db, B, (q) => getOfferDetail(q, id, NOW));
    expect(d.total).toEqual({ kind: 'exact', minor: 126000n, currency: 'TWD' });
    expect(d.commission_verified).toBe(false); // evidence never sets "verified"
    expect(d.uncertainties.map((u) => u.code)).toEqual(['commission_evidence_expired']);
    // a price-less offer cannot take shipping; another workspace cannot see the offer
    const noPrice = await idOf('sp-3');
    await expect(withTenant(db, B, (q) => setOfferFacts(q, B, noPrice, { shipping: '60', evidenceUrl: '', checkedAt: '', validUntil: '' }))).rejects.toThrow(/價格未知/);
    await expect(withTenant(db, OFF, (q) => getOfferDetail(q, id))).rejects.toThrow(/not found/);
    const audit = (await db.query<{ n: number }>(`select count(*)::int as n from audit_events where action = 'product_radar.offer_facts'`)).rows[0]!.n;
    expect(audit).toBe(1);
  });

  it('comparison is like-for-like only: the same product or the same research category; unrelated offers are refused', async () => {
    await importTwo();
    const [a, b, c] = [await idOf('sp-1'), await idOf('sp-2'), await idOf('sp-3')];
    await expect(withTenant(db, B, (q) => compareOffers(q, [a]))).rejects.toThrow(/2–6/);
    await expect(withTenant(db, B, (q) => compareOffers(q, [a, c]))).rejects.toThrow(/同一件商品/); // different model, no shared category
    let cmp = await withTenant(db, B, (q) => compareOffers(q, [a, b], NOW));
    expect(cmp.group).toEqual({ kind: 'model', label: '北極光 LX-1' });
    expect(cmp.rows.map((r) => r.total.kind)).toEqual(['at_least', 'at_least']);
    expect(cmp.rows.some((r) => r.lowest_total)).toBe(false); // shipping unknown: no "lowest"
    expect(cmp.notes.join(' ')).toMatch(/不到兩筆/);
    await withTenant(db, B, async (q) => { await setOfferFacts(q, B, a, { shipping: '0', evidenceUrl: '', checkedAt: '', validUntil: '' });
      await setOfferFacts(q, B, b, { shipping: '150', evidenceUrl: '', checkedAt: '', validUntil: '' }); });
    cmp = await withTenant(db, B, (q) => compareOffers(q, [b, a], NOW));
    expect(cmp.rows.map((r) => r.id)).toEqual([b, a]); // never re-sorted (not by price, not by commission)
    expect(cmp.rows.filter((r) => r.lowest_total).map((r) => r.id)).toEqual([a]); // 1200 + 0 < 1100 + 150

    // same research category (the official workspace's research seeds), different models: spec dimensions to check
    await withTenant(db, OFF, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '螢幕掛燈', providers: ['mock_tw'] }, 'detail-key-01', { mock_tw: mockAdapter() }));
    const offIds = (await withTenant(db, OFF, (q) => listOffers(q))).items;
    const [m1, m2] = ['mock-light-1', 'mock-light-2'].map((k) => offIds.find((o) => o.provider_item_id === k)!.id);
    const d = await withTenant(db, OFF, (q) => getOfferDetail(q, m1!, NOW));
    expect(d.peers.map((x) => x.provider_item_id)).toEqual(expect.arrayContaining(['mock-light-2', 'mock-light-3']));
    cmp = await withTenant(db, OFF, (q) => compareOffers(q, [m1!, m2!], NOW));
    expect(cmp.group).toMatchObject({ kind: 'category' });
    expect(cmp.group.kind === 'category' && cmp.group.spec_dimensions.length).toBeGreaterThan(0);
    expect(cmp.rows[0]!.uncertainties[0]!.code).toBe('synthetic');
    expect(cmp.notes.join(' ')).toMatch(/合成/);
    // the creator's own lamps (no category, different model) cannot be compared with each other
    await expect(withTenant(db, B, (q) => compareOffers(q, [a, c]))).rejects.toThrow(/不相關/);
    // another workspace's offer cannot be compared
    await expect(withTenant(db, OFF, (q) => compareOffers(q, [a, b]))).rejects.toThrow(/不屬於/);
  });
});

describe('product radar platform desk', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('emergency stop closes every capability at once, needs a reason, and is audited; lifting restores', async () => {
    await expect(setProviderEmergency(db, STAFF, 'mock_tw', true, '短')).rejects.toThrow(/原因/);
    await setProviderEmergency(db, STAFF, 'mock_tw', true, '模擬資料錯誤，先停用');
    expect(await withTenant(db, B, (q) => gate(q, 'mock_tw', 'search'))).toMatchObject({ ok: false, code: 'DISABLED' });
    expect(await withTenant(db, B, (q) => gate(q, 'mock_tw', 'manual_csv'))).toMatchObject({ ok: false, code: 'DISABLED' });
    await expect(setProviderEmergency(db, STAFF, 'mock_tw', true, '再停一次看看')).rejects.toThrow(/已經/);
    await setProviderEmergency(db, STAFF, 'mock_tw', false, '資料已修正，恢復');
    expect(await withTenant(db, B, (q) => gate(q, 'mock_tw', 'search'))).toEqual({ ok: true });
    const log = await providerAudit(db, IDS.tenants.official);
    expect(log.map((r) => r.action)).toEqual(['product_radar.provider_emergency_lift', 'product_radar.provider_emergency_disable']);
    // the runtime role still cannot touch the registry directly
    await expect(withTenant(db, OFF, (q) => q.query(`update pr_providers set emergency_disabled = true`))).rejects.toThrow(/permission denied/);
  });

  it('capabilities fail closed: a real provider needs VERIFIED eligibility and evidence; a mock can never create links', async () => {
    await expect(setCapabilityStatus(db, STAFF, 'shopee_tw', 'search', 'enabled', 'https://shopee.tw/m/affiliateprogram')).rejects.toThrow(/VERIFIED/);
    await expect(setCapabilityStatus(db, STAFF, 'mock_tw', 'create_link', 'enabled', null)).rejects.toThrow(/模擬平台/);
    await setCapabilityStatus(db, STAFF, 'shopee_tw', 'manual_csv', 'unsupported', null);
    expect(await withTenant(db, B, (q) => gate(q, 'shopee_tw', 'manual_csv'))).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    const p = (await listProviderAdmin(db)).find((x) => x.code === 'shopee_tw')!;
    expect(p.capabilities.find((c) => c.capability === 'manual_csv')).toMatchObject({ status: 'unsupported' });
  });

  it('policy versions are append-only; allowing AI use needs evidence', async () => {
    const base = { channel_rules: '只能在自有網站導購，不可投放關鍵字廣告。', ai_use: 'UNKNOWN' as const, cross_tenant_reuse: false, cache_ttl_hours: 12, evidence_url: null, effective_at: '2026-12-01', note: '' };
    await expect(addPolicyVersion(db, STAFF, 'shopee_tw', { ...base, version: 'v0' })).rejects.toThrow(/不能覆寫/);
    await expect(addPolicyVersion(db, STAFF, 'shopee_tw', { ...base, version: 'v1', ai_use: 'ALLOWED' })).rejects.toThrow(/證據/);
    await addPolicyVersion(db, STAFF, 'shopee_tw', { ...base, version: 'v1' });
    const p = (await listProviderAdmin(db)).find((x) => x.code === 'shopee_tw')!;
    expect(p.policy_version).toBe('v1');
    expect(p.policies.map((v) => v.version).sort()).toEqual(['v0', 'v1']);
    expect(p.policies.find((v) => v.version === 'v0')!.channel_rules).toMatch(/不可公開/); // the old version is unchanged
  });
});
