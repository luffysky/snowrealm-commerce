/** T04 basic shopping advisor (SPEC §06): plain-language need → picks from the DB with reasons and sources; nothing invented. */
import { beforeAll, describe, expect, it } from 'vitest';
import { advise, ADVISOR_MAX_PICKS, parseBudget, understand } from '@sr/tools';
import { withPublic, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

describe('understanding the request', () => {
  it('reads budgets in the ways people write them', () => {
    expect(parseBudget('3萬以內的筆電')).toEqual({ min: null, max: 30_000 });
    expect(parseBudget('預算 25,000 元')).toEqual({ min: null, max: 25_000 });
    expect(parseBudget('3萬5以下')).toEqual({ min: null, max: 35_000 });
    expect(parseBudget('兩萬到三萬')).toEqual({ min: 20_000, max: 30_000 });
    expect(parseBudget('2-3萬')).toEqual({ min: 20_000, max: 30_000 });
    expect(parseBudget('6萬左右')).toEqual({ min: 48_000, max: 66_000 });
    expect(parseBudget('30k')).toEqual({ min: null, max: 30_000 });
    expect(parseBudget('1萬以上')).toEqual({ min: 10_000, max: null });
  });
  it('does not mistake specs for money', () => {
    expect(parseBudget('16 吋 32GB 165Hz 的筆電')).toEqual({ min: null, max: null });
    expect(parseBudget('1440p 遊戲')).toEqual({ min: null, max: null });
  });
  it('finds the category and the use cases', () => {
    const u = understand('想要可以剪片、續航長的筆電');
    expect(u.category).toBe('laptops');
    expect(u.needs.map((n) => n.key).sort()).toEqual(['battery', 'creator']);
    expect(understand('電競筆電').category).toBe('laptops'); // not the gaming-accessories category
    expect(understand('降噪耳機').needs.map((n) => n.key)).toEqual(['anc']);
    expect(understand('隨便推薦').category).toBeNull();
  });
});

describe('advise', () => {
  let db: Db;
  beforeAll(async () => { db = await freshDb(); });
  const ask = (text: string) => withPublic(db, (q) => advise(q, { text, market: 'TW' }));

  it('asks instead of guessing when the category is unclear', async () => {
    const r = await ask('推薦一下好東西');
    expect(r.picks).toEqual([]);
    expect(r.clarify[0]).toContain('哪一類');
  });

  it('picks at most 5 products of the right category, each with reasons and sources, within budget', async () => {
    const r = await ask('4 萬以內、通勤用的輕薄筆電');
    expect(r.understood.category?.slug).toBe('laptops');
    expect(r.understood.budget_max_minor).toBe('4000000');
    expect(r.understood.requirements).toEqual(['重量 1.5 kg 以下']);
    expect(r.picks.length).toBeGreaterThan(0);
    expect(r.picks.length).toBeLessThanOrEqual(ADVISOR_MAX_PICKS);
    expect(new Set(r.picks.map((p) => p.product_id)).size).toBe(r.picks.length); // one per product
    for (const p of r.picks) {
      expect(p.category_name).toBe('筆記型電腦');
      expect(p.sources.length).toBeGreaterThan(0);
      expect(p.sources.every((s) => s.provider && /^\d{4}-\d{2}-\d{2}$/.test(s.as_of))).toBe(true);
      if (!r.relaxed) { expect(p.unmet).toEqual([]); expect(p.over_budget).toBe(false); }
    }
    expect(r.mode).toBe('rules');
    expect(r.cost_minor).toBe('0');
    expect(r.ranking_basis).toContain('不考慮佣金');
  });

  it('a missing spec is "unverified", never a pass', async () => {
    const r = await ask('輕薄筆電');
    const go = r.picks.find((p) => p.name === 'Kestrel Go 13'); // weight not provided by the source
    expect(go).toBeDefined();
    expect(go!.matched).not.toContain('重量 1.5 kg 以下');
    expect(go!.unverified).toContain('重量 1.5 kg 以下');
    const air = r.picks.find((p) => p.name === 'Northwind Air 14');
    expect(air?.matched).toContain('重量 1.5 kg 以下');
    // a verified match ranks above an unverified one
    expect(r.picks.indexOf(air!)).toBeLessThan(r.picks.indexOf(go!));
  });

  it('unknown fees are listed and never added as zero', async () => {
    const r = await ask('筆電');
    for (const p of r.picks) {
      expect(BigInt(p.known_total_minor)).toBeGreaterThanOrEqual(BigInt(p.price_minor));
      if (p.unknown_fees.length) expect(r.notes.join()).toContain('未知');
    }
    expect(r.picks.some((p) => p.unknown_fees.length > 0)).toBe(true);
  });

  it('expired offers are never used', async () => {
    const r = await ask('便宜的筆電');
    const go = r.picks.find((p) => p.name === 'Kestrel Go 13');
    expect(go?.price_minor).toBe('2490000'); // the 23,900 offer expired
  });

  it('when nothing fits it says so and shows the closest options with what does not fit', async () => {
    const r = await ask('5000 元以下的電競筆電');
    expect(r.relaxed).toBe(true);
    expect(r.notes.join()).toContain('沒有完全符合');
    expect(r.picks.length).toBeGreaterThan(0);
    expect(r.picks.every((p) => p.over_budget || p.unmet.length > 0)).toBe(true);
  });

  it('a need that cannot be checked in this category is reported, not silently applied', async () => {
    const r = await ask('降噪的筆電');
    expect(r.understood.unchecked_needs).toEqual(['主動降噪']);
    expect(r.notes.join()).toContain('沒有可以核對的規格');
  });

  it('ranking ignores commission: the result does not change when commission rates change', async () => {
    const before = (await ask('筆電')).picks.map((p) => p.product_id);
    const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'affiliate_links' and column_name ilike '%commission%'`)).rows;
    for (const c of cols) await db.query(`update affiliate_links set ${c.column_name} = null`).catch(() => undefined);
    expect((await ask('筆電')).picks.map((p) => p.product_id)).toEqual(before);
  });

  it('rejects empty and over-long requests', async () => {
    await expect(ask(' ')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(ask('筆'.repeat(301))).rejects.toMatchObject({ code: 'bad_request' });
  });
});
