/** QA-06: T07 deals (expiry, withdrawal, stated savings only) and T05 gifts (anonymous, explainable, budget). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, withPublic, type Db } from '@sr/db';
import { listDeals, suggestGifts } from '@sr/tools';
import { freshDb } from './helpers.ts';

const NOW = new Date('2026-11-29T12:00:00+08:00');
let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('T07 deals', () => {
  it('lists only active, current, non-withdrawn deals', async () => {
    const d = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: NOW }));
    const titles = d.map((x) => x.title);
    expect(titles).toContain('黑五限時降價');
    expect(titles.some((t) => t.includes('已結束'))).toBe(false);   // ended 11/12
    expect(titles.some((t) => t.includes('撤回'))).toBe(false);     // withdrawn
    expect(titles).not.toContain('帳篷雙12預熱');                    // starts 12/01
    expect(titles).not.toContain('Cyber Monday 相機節');             // starts 11/30
  });
  it('expires automatically as time passes', async () => {
    const later = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: new Date('2026-12-01T00:00:01+08:00') }));
    expect(later.map((x) => x.title)).not.toContain('OLED 筆電週末特價'); // ended 11/30 23:59:59
    expect(later.map((x) => x.title)).toContain('Cyber Monday 相機節');
  });
  it('upcoming deals are listed separately', async () => {
    const up = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: NOW, upcoming: true }));
    expect(up.map((x) => x.title)).toEqual(['Cyber Monday 相機節', '帳篷雙12預熱']);
  });
  it('savings come only from source-stated numbers', async () => {
    const d = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: NOW, sort: 'saving' }));
    const bf = d.find((x) => x.title === '黑五限時降價')!;
    expect(bf.saving_minor).toBe('400000');              // was 49,900 − 45,900
    const rebate = d.find((x) => x.kind === 'card_rebate')!;
    expect(rebate.saving_minor).toBeNull();               // percent only → no invented amount
    expect(rebate.discount_percent).toBe('8.00');
    expect(BigInt(d[0]!.saving_minor!)).toBeGreaterThanOrEqual(BigInt(d[1]!.saving_minor ?? '0'));
  });
  it('filters by kind and category; coupons carry a code', async () => {
    const c = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: NOW, kind: 'coupon' }));
    expect(c.length).toBeGreaterThan(0);
    expect(c.every((x) => x.kind === 'coupon' && x.coupon_code)).toBe(true);
    const laptops = await withPublic(db, (q) => listDeals(q, { market: 'TW', now: NOW, category: 'laptops' }));
    expect(laptops.every((x) => x.category_slug === 'laptops')).toBe(true);
  });
  it('the schema refuses a coupon without a code', async () => {
    await expect(db.query(`insert into promotions (offer_id, kind, title, currency, starts_at, ends_at, source_id, observed_at)
      select $1, 'coupon', '沒有代碼', 'TWD', now(), now() + interval '1 day', source_id, now() from offers where id = $1`, [IDS.offer(1)])).rejects.toThrow(/check/);
  });
});

describe('T05 gifts', () => {
  it('matches interests and stays within budget, with reasons', async () => {
    const r = await withPublic(db, (q) => suggestGifts(q, { occasion: 'birthday', interests: ['music'], budget_min_minor: 0n, budget_max_minor: 1500000n, market: 'TW', now: NOW }));
    expect(r.relaxed).toBe(false);
    expect(r.ideas[0]!.category_name).toBe('音訊・耳機');
    expect(r.ideas.every((i) => BigInt(i.price_minor) <= 1500000n)).toBe(true);
    expect(r.ideas[0]!.reasons.join()).toContain('符合興趣');
  });
  it('occasion steers categories (housewarming → home/kitchen)', async () => {
    const r = await withPublic(db, (q) => suggestGifts(q, { occasion: 'housewarming', interests: [], budget_min_minor: 0n, budget_max_minor: 1000000n, market: 'TW', now: NOW }));
    expect(['居家生活', '廚房・家電', '寵物用品']).toContain(r.ideas[0]!.category_name);
  });
  it('never suggests bare PC parts unless the interest asks for tech', async () => {
    const r = await withPublic(db, (q) => suggestGifts(q, { occasion: 'birthday', interests: [], budget_min_minor: 0n, budget_max_minor: 1000000n, market: 'TW', now: NOW }));
    expect(r.ideas.some((i) => ['主機板', '電源供應器', '機殼', '散熱器', '記憶體'].includes(i.category_name))).toBe(false);
  });
  it('relaxes the budget only when nothing fits, and says so', async () => {
    const r = await withPublic(db, (q) => suggestGifts(q, { occasion: 'birthday', interests: ['photo'], budget_min_minor: 0n, budget_max_minor: 100000n, market: 'TW', now: NOW }));
    expect(r.relaxed).toBe(true);
  });
  it('rejects nonsensical budgets', async () => {
    await expect(withPublic(db, (q) => suggestGifts(q, { occasion: 'birthday', interests: [], budget_min_minor: 500n, budget_max_minor: 100n, market: 'TW' }))).rejects.toMatchObject({ code: 'bad_request' });
  });
});
