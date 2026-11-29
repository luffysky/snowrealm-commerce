/** Product Radar (Addendum V1.2.1 PR-002..PR-004A): policy gate, mock adapter, idempotent search jobs, unknown ≠ 0, CSV import, seeds, tenant isolation. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createSearchJob, gate, getSearchJob, importOfferCsv, listOffers, listProviders, listSeeds, mockAdapter, parseOfferCsv, requestLink, rollbackImport, CSV_HEADERS,
} from '@sr/product-radar';
import { IDS, migrate, openDb, seed, withTenant, type Db } from '@sr/db';
import { syncModuleRegistry } from '@sr/core';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const adapters = { mock_tw: mockAdapter() };
const asOff = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, OFF, fn);
const HEAD = CSV_HEADERS.join(',');
const csv = (...rows: string[]) => [HEAD, ...rows].join('\n');

describe('product radar', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('the registry lists the researched platforms; only the mock can search; real eligibility is UNKNOWN', async () => {
    const ps = await asOff(db, (q) => listProviders(q));
    expect(ps.map((p) => p.code)).toEqual(expect.arrayContaining(['mock_tw', 'shopee_tw', 'coupang_tw', 'taobao_cn', 'jd_cn', 'pdd_cn', 'amazon_global', 'awin_global']));
    expect(ps.filter((p) => p.enabled).map((p) => p.code)).toEqual(['mock_tw']);
    expect(ps.filter((p) => p.kind !== 'mock').every((p) => p.eligibility === 'UNKNOWN')).toBe(true);
    expect(await asOff(db, (q) => gate(q, 'mock_tw', 'search'))).toEqual({ ok: true });
    expect(await asOff(db, (q) => gate(q, 'mock_tw', 'create_link'))).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(await asOff(db, (q) => gate(q, 'shopee_tw', 'search'))).toMatchObject({ ok: false, code: 'AUTH_REQUIRED' });
    expect(await asOff(db, (q) => gate(q, 'shopee_tw', 'manual_csv'))).toEqual({ ok: true });
    // the runtime cannot enable anything, and the database refuses a mock that creates links
    await expect(asOff(db, (q) => q.query(`update pr_providers set enabled = true`))).rejects.toThrow(/permission denied/);
    await expect(db.query(`update pr_capabilities set status = 'enabled' where provider_code = 'mock_tw' and capability = 'create_link'`)).rejects.toThrow(/cannot create links/);
  });

  it('a search job: mock answers, other providers report why they did not run (partial success); unknowns stay unknown', async () => {
    const r = await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '氮化鎵充電器', providers: ['mock_tw', 'shopee_tw', 'nope'] }, 'job-key-0001', adapters));
    expect(r).toMatchObject({ state: 'partial_success', result_count: 3, reused: false });
    expect(r.provider_errors.map((e) => `${e.provider}:${e.code}`)).toEqual(['nope:UNSUPPORTED', 'shopee_tw:AUTH_REQUIRED']);
    const { items } = await asOff(db, (q) => listOffers(q, { keywords: '氮化鎵' }));
    expect(items).toHaveLength(3);
    expect(items.every((i) => i.synthetic && i.rights === 'synthetic' && i.seed_code === 'PR-SEED-003')).toBe(true);
    const unknown = items.find((i) => i.title.includes('140W'))!;
    expect(unknown).toMatchObject({ price_minor: null, currency: null, commission_rate: null, stock_status: 'unknown' }); // unknown, not 0
    expect((await asOff(db, (q) => getSearchJob(q, r.job_id))).state).toBe('partial_success');
    // all providers unavailable → failed
    expect((await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '鍵盤', providers: ['jd_cn'] }, 'job-key-0002', adapters))).state).toBe('failed');
  });

  it('Idempotency-Key: same key + same query returns the first job; a different query is a conflict', async () => {
    const a = await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '機械鍵盤', providers: ['mock_tw'] }, 'idem-key-123', adapters));
    const b = await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: ' 機械鍵盤 ', providers: ['mock_tw'] }, 'idem-key-123', adapters));
    expect(b).toMatchObject({ job_id: a.job_id, reused: true });
    await expect(asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '支架', providers: ['mock_tw'] }, 'idem-key-123', adapters))).rejects.toMatchObject({ code: 'conflict' });
    await expect(asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '', providers: ['mock_tw'] }, 'idem-key-456', adapters))).rejects.toMatchObject({ code: 'bad_request' });
    expect(Number((await db.query<{ n: number }>(`select count(*)::int as n from pr_offers where provider_item_id like 'mock-kb-%'`)).rows[0]!.n)).toBe(2);
  });

  it('commission filter keeps unknown commission unless asked to drop it; cursor paging works', async () => {
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '螢幕掛燈 筆電支架 鍵盤', providers: ['mock_tw'] }, 'job-key-paging', adapters));
    const all = (await asOff(db, (q) => listOffers(q, {}))).items;
    expect(all).toHaveLength(7);
    const keep = (await asOff(db, (q) => listOffers(q, { minCommissionRate: 0.05 }))).items;
    expect(keep.every((i) => i.commission_rate === null || i.commission_rate >= 0.05)).toBe(true);
    const drop = (await asOff(db, (q) => listOffers(q, { minCommissionRate: 0.05, includeUnknownCommission: false }))).items;
    expect(drop.every((i) => i.commission_rate !== null && i.commission_rate >= 0.05)).toBe(true);
    expect(drop.length).toBeLessThan(keep.length);
    const p1 = await asOff(db, (q) => listOffers(q, { limit: 4 }));
    const p2 = await asOff(db, (q) => listOffers(q, { limit: 4, cursor: p1.next_cursor }));
    expect([...p1.items, ...p2.items].map((i) => i.id).sort()).toEqual(all.map((i) => i.id).sort());
    expect(p2.next_cursor).toBeNull();
  });

  it('mock rows can never become affiliate links; real providers need authorisation first', async () => {
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '飲水機', providers: ['mock_tw'] }, 'job-key-link1', adapters));
    const o = (await asOff(db, (q) => listOffers(q, { keywords: '飲水機' }))).items[0]!;
    await expect(asOff(db, (q) => requestLink(q, o.id))).rejects.toMatchObject({ code: 'rule_violation', message: '合成測試資料不能轉成聯盟連結' });
    await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', csv('item-1,手動整理的筆電支架,UGREEN,,TW,,,,,,')));
    const real = (await asOff(db, (q) => listOffers(q, { provider: 'shopee_tw' }))).items[0]!;
    await expect(asOff(db, (q) => requestLink(q, real.id))).rejects.toMatchObject({ message: '官方轉鏈需要平台授權（尚未取得）' });
    // the discovered offers never reach the public price-comparison table
    expect((await db.query(`select 1 from offers where external_ref like 'mock-%'`).catch(() => ({ rows: [] }))).rows).toEqual([]);
  });

  it('CSV: preview validates every row (formula injection, unknown ≠ 0, https only); commit re-parses; same file twice is refused; rollback removes exactly its rows', async () => {
    const text = csv(
      'sh-1,螢幕掛燈 A,BenQ,ScreenBar,TW,1290,TWD,2026-11-28,in_stock,6%,https://shopee.tw/x',
      'sh-2,筆電支架,UGREEN,,TW,,,,unknown,,',
      'sh-3,=HYPERLINK("http://evil"),,,TW,,,,,,',
      'sh-4,價格沒幣別,,,TW,990,,2026-11-28,,,',
      'sh-5,只有幣別,,,TW,,TWD,,,,',
      'sh-6,http 網址,,,TW,,,,,,http://shopee.tw/x',
      'sh-1,重複,,,TW,,,,,,',
      'sh-7,佣金超過,,,TW,,,,,150%,',
    );
    const pv = parseOfferCsv(text);
    expect(pv.valid.map((r) => r.provider_item_id)).toEqual(['sh-1', 'sh-2']);
    expect(pv.valid[0]).toMatchObject({ price_minor: 129000n, currency: 'TWD', commission_rate: 0.06 });
    expect(pv.valid[1]).toMatchObject({ price_minor: null, currency: null, commission_rate: null, stock_status: 'unknown' });
    expect(pv.rejected.map((r) => r.line)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(pv.rejected[0]!.reason).toContain('公式');
    expect(() => parseOfferCsv('a,b\n1,2')).toThrow(/欄位要依序為/);
    const r = await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', text));
    expect(r).toMatchObject({ imported: 2, duplicates: 0, rejected: 6 });
    await expect(asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', text))).rejects.toMatchObject({ code: 'conflict' });
    const again = await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', csv('sh-1,同一個商品,,,TW,,,,,,', 'sh-9,新的,,,TW,,,,,,')));
    expect(again).toMatchObject({ imported: 1, duplicates: 1 });
    expect((await asOff(db, (q) => listOffers(q, { provider: 'shopee_tw' }))).items.find((i) => i.provider_item_id === 'sh-1')).toMatchObject({ rights: 'user_provided', synthetic: false, origin: 'csv' });
    expect(await asOff(db, (q) => rollbackImport(q, OFF, r.import_id))).toBe(2);
    expect((await asOff(db, (q) => listOffers(q, { provider: 'shopee_tw' }))).items.map((i) => i.provider_item_id)).toEqual(['sh-9']);
    await expect(asOff(db, (q) => rollbackImport(q, OFF, r.import_id))).rejects.toMatchObject({ code: 'conflict' });
    await expect(asOff(db, (q) => importOfferCsv(q, OFF, 'jd_cn', csv('x-1,a,,,CN,,,,,,')))).resolves.toMatchObject({ imported: 1 }); // manual CSV is the member's own data
  });

  it('the database refuses a price without currency or time, and synthetic rows that pretend to be real', async () => {
    const ins = (extra: string) => db.query(`insert into pr_offers (tenant_id, provider_code, provider_item_id, title, market, origin, synthetic, rights ${extra.split('|')[0]}) values ($1,'shopee_tw','db-1','x','TW','csv',false,'user_provided' ${extra.split('|')[1]})`, [OFF.tenantId]);
    await expect(ins(', price_minor|, 100')).rejects.toThrow(/check constraint/);
    await expect(db.query(`insert into pr_offers (tenant_id, provider_code, provider_item_id, title, market, origin, synthetic, rights) values ($1,'mock_tw','db-2','x','TW','mock',true,'licensed')`, [OFF.tenantId])).rejects.toThrow(/check constraint/);
  });

  it('PR-SEED-001..006: six editorial candidates, searchable, no prices or links, re-seeding adds nothing', async () => {
    const seeds = await asOff(db, (q) => listSeeds(q));
    expect(seeds.map((s) => s.seed_code)).toEqual(['PR-SEED-001', 'PR-SEED-002', 'PR-SEED-003', 'PR-SEED-004', 'PR-SEED-005', 'PR-SEED-006']);
    expect(seeds.every((s) => s.source_type === 'EDITORIAL_CANDIDATE' && s.status === 'RESEARCH_PENDING' && s.offers === 0)).toBe(true);
    expect((await asOff(db, (q) => listSeeds(q, 'keyboard'))).map((s) => s.seed_code)).toEqual(['PR-SEED-004']);
    expect((await asOff(db, (q) => listSeeds(q, 'Anker'))).map((s) => s.seed_code)).toEqual(['PR-SEED-003']);
    const urls = seeds.flatMap((s) => s.search_entries.map((e) => e.url)).filter(Boolean) as string[];
    expect(urls.every((u) => u.startsWith('https://') && !/aff|tag=|utm_|sub_id/i.test(u))).toBe(true);
    const db2 = await openDb(); await migrate(db2); await syncModuleRegistry(db2); await seed(db2); await seed(db2);
    expect(Number((await db2.query<{ n: number }>(`select count(*)::int as n from product_research_seeds`)).rows[0]!.n)).toBe(6);
  });

  it('tenant isolation: another workspace sees none of the offers, jobs, imports or seeds', async () => {
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '支架', providers: ['mock_tw'] }, 'job-key-iso01', adapters));
    await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', csv('iso-1,私人資料,,,TW,,,,,,')));
    await withTenant(db, B, async (q) => {
      expect((await listOffers(q)).items).toEqual([]);
      expect(await listSeeds(q)).toEqual([]);
      for (const t of ['pr_search_jobs', 'pr_imports', 'product_research_seeds', 'pr_offers']) expect((await q.query(`select * from ${t}`)).rows).toEqual([]);
      expect((await q.query(`delete from pr_offers returning 1`)).rows).toEqual([]);
    });
    // B's own search is B's own
    await withTenant(db, B, (q) => createSearchJob(q, B, { market: 'TW', keywords: '支架', providers: ['mock_tw'] }, 'job-key-iso01', adapters));
    expect((await withTenant(db, B, (q) => listOffers(q))).items).toHaveLength(2);
  });
});

describe('product radar PR-007: scores, planner, watchlists, Copy Studio hand-off', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });
  const NOW = new Date('2026-11-30T00:00:00Z');
  const base = { price_minor: 129000n, currency: 'TWD', price_observed_at: '2026-11-28T00:00:00Z', stock_status: 'in_stock', commission_rate: 0.06,
    commission_verified: false, source_url: 'https://shopee.tw/x', synthetic: false, rights: 'user_provided', content_angles: 2, manual: {} };

  it('rubric: unknown factors are never zero; under 60% coverage there is no headline score', async () => {
    const { scoreOffer } = await import('@sr/product-radar');
    const a = scoreOffer(base, NOW);
    expect(a.factors.commission).toEqual({ value: null, why: '佣金未經平台驗證；上限、退佣、平台費未知，不估算' });
    expect(a.factors.demand.value).toBeNull();
    expect(a.coverage).toBe(45); // conversion 20 + content 15 + credibility 10
    expect(a.score).toBeNull();
    expect(a.reason).toContain('研究候選');
    const b = scoreOffer({ ...base, manual: { demand: 80, competition: 40 } }, NOW);
    expect(b.coverage).toBe(80);
    // (25*80 + 20*80 + 15*80 + 10*60 + 10*100) / 80
    expect(b.score).toBe(80);
    const c = scoreOffer({ ...base, commission_verified: true, manual: { demand: 80, competition: 40 } }, NOW);
    expect(c.factors.commission.value).toBe(15); // NT$1,290 × 6% ≈ NT$77 per sale → 77/5
    expect(c.coverage).toBe(100);
    expect(scoreOffer({ ...base, currency: 'USD', commission_verified: true }, NOW).factors.commission.value).toBeNull();
    expect(scoreOffer({ ...base, synthetic: true, rights: 'synthetic' }, NOW).factors.credibility.value).toBe(20);
  });

  it('planner turns one sentence into a checkable query; what it cannot read stays unset', async () => {
    const { planQuery } = await import('@sr/product-radar');
    expect(planQuery('幫我找 2000 元以內的機械鍵盤，佣金 3% 以上')).toMatchObject({ keywords: '機械鍵盤', market: 'TW', minCommissionRate: 0.03, maxPrice: 2000 });
    expect(planQuery('淘寶上的氮化鎵充電器')).toMatchObject({ market: 'CN', minCommissionRate: null, maxPrice: null });
    expect(planQuery('1000 元以內').notes.join()).toContain('看不出要找的商品');
  });

  it('budget filter keeps unknown prices unless asked to drop them; results carry the stored score', async () => {
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '氮化鎵充電器', providers: ['mock_tw'] }, 'job-key-budget', adapters));
    const within = (await asOff(db, (q) => listOffers(q, { maxPrice: 1000 }))).items;
    expect(within.map((i) => i.title).sort()).toEqual(['（合成）氮化鎵充電器 140W', '（合成）氮化鎵充電器 65W']);
    expect((await asOff(db, (q) => listOffers(q, { maxPrice: 1000, includeUnknownPrice: false }))).items.map((i) => i.title)).toEqual(['（合成）氮化鎵充電器 65W']);
    expect(within.every((i) => i.coverage !== null && i.score === null)).toBe(true); // synthetic, no demand data → research candidates
  });

  it('manual factor inputs need evidence and only for demand / competition; they lift coverage and are audited', async () => {
    const { setScoreInput, getScores } = await import('@sr/product-radar');
    await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', csv('sc-1,螢幕掛燈 A,BenQ,,TW,1290,TWD,2026-11-28,in_stock,6%,https://shopee.tw/x')));
    const id = (await asOff(db, (q) => listOffers(q, { provider: 'shopee_tw' }))).items[0]!.id;
    await expect(asOff(db, (q) => setScoreInput(q, OFF, id, 'demand', 80, ''))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(asOff(db, (q) => setScoreInput(q, OFF, id, 'commission', 80, '我覺得很好'))).rejects.toMatchObject({ code: 'bad_request' });
    await asOff(db, (q) => setScoreInput(q, OFF, id, 'demand', 80, 'Market Radar 觀測 2026-11'));
    await asOff(db, (q) => setScoreInput(q, OFF, id, 'competition', 40, '同類商品搜尋結果頁 2026-11-29'));
    const s = (await asOff(db, (q) => getScores(q, [id]))).get(id)!;
    expect(s.coverage).toBe(80);
    expect(s.score).not.toBeNull();
    expect((await db.query(`select 1 from audit_events where action like 'product_radar.score_input:%'`)).rows).toHaveLength(2);
  });

  it('watchlists: batch add skips duplicates, tags and notes, sorted by score; tenant-isolated', async () => {
    const { createWatchlist, addToWatchlist, listWatchlists, updateWatchlistItem, removeFromWatchlist } = await import('@sr/product-radar');
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '鍵盤 支架', providers: ['mock_tw'] }, 'job-key-watch', adapters));
    const ids = (await asOff(db, (q) => listOffers(q))).items.map((i) => i.id);
    const wl = await asOff(db, (q) => createWatchlist(q, OFF, '桌搭短影音'));
    await expect(asOff(db, (q) => createWatchlist(q, OFF, '桌搭短影音'))).rejects.toMatchObject({ code: 'conflict' });
    expect(await asOff(db, (q) => addToWatchlist(q, OFF, wl, ids, ['短影音']))).toBe(4);
    expect(await asOff(db, (q) => addToWatchlist(q, OFF, wl, ids.slice(0, 2)))).toBe(0);
    await asOff(db, (q) => updateWatchlistItem(q, OFF, wl, ids[0]!, ['短影音', '學生'], '先比承重'));
    await asOff(db, (q) => removeFromWatchlist(q, OFF, wl, ids[3]!));
    const [list] = await asOff(db, (q) => listWatchlists(q));
    expect(list!.items).toHaveLength(3);
    expect(list!.items.find((i) => i.offer_id === ids[0])).toMatchObject({ tags: ['短影音', '學生'], note: '先比承重' });
    expect(list!.items.every((i) => i.score !== null)).toBe(true);
    await withTenant(db, B, async (q) => {
      expect(await listWatchlists(q)).toEqual([]);
      await expect(addToWatchlist(q, B, wl, ids)).rejects.toMatchObject({ code: 'not_found' });
      for (const t of ['pr_watchlist_items', 'pr_score_inputs', 'pr_opportunity_scores']) expect((await q.query(`select * from ${t}`)).rows).toEqual([]);
    });
  });

  it('hand-off to Copy Studio: sourced fields only, no commission for readers; synthetic drafts can never be approved', async () => {
    const { draftCopyFromOffers } = await import('@sr/product-radar');
    const { getCopyDraft, reviewCopy, approveCopy } = await import('@sr/copy');
    await asOff(db, (q) => createSearchJob(q, OFF, { market: 'TW', keywords: '飲水機', providers: ['mock_tw'] }, 'job-key-copy1', adapters));
    await asOff(db, (q) => importOfferCsv(q, OFF, 'shopee_tw', csv('cp-1,筆電支架 S,UGREEN,LS-1,TW,690,TWD,2026-11-28,in_stock,5%,https://shopee.tw/s')));
    const all = (await asOff(db, (q) => listOffers(q))).items;
    const mock = all.find((i) => i.synthetic)!, real = all.find((i) => !i.synthetic)!;
    const [m, r] = await asOff(db, (q) => draftCopyFromOffers(q, OFF, [mock.id, real.id]));
    const dm = await asOff(db, (q) => getCopyDraft(q, m!));
    const ids = [m!, r!];
    const drafts = await asOff(db, (q) => Promise.all(ids.map((id) => getCopyDraft(q, id))));
    const syn = drafts.find((d) => d.title.startsWith('（合成）'))!, ok = drafts.find((d) => !d.title.startsWith('（合成）'))!;
    expect(dm.kind).toBe('product');
    expect(ok.body).toContain('NT$690');
    expect(ok.body).toContain('2026-11-28 觀測');
    expect(ok.body).toContain('型號：LS-1');
    expect(ok.body).not.toMatch(/佣金率|5%/); // the disclosure mentions 佣金, the rate itself never appears
    expect(ok.body).toContain('本文含聯盟連結');
    const rs = await asOff(db, (q) => reviewCopy(q, syn.id));
    expect(rs.checks.find((c) => c.id === 'synthetic_data')?.level).toBe('block');
    await expect(asOff(db, (q) => approveCopy(q, OFF, syn.id, 1))).rejects.toMatchObject({ code: 'rule_violation' });
    expect((await asOff(db, (q) => reviewCopy(q, ok.id))).checks.find((c) => c.id === 'synthetic_data')).toBeUndefined();
  });
});
