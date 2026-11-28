/** QA-06 / QA-14: compare never guesses specs; total cost never treats unknown fees as zero. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, withPublic, type Db } from '@sr/db';
import { compare, totalCost } from '@sr/tools';
import { freshDb } from './helpers.ts';

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('T01 compare', () => {
  it('aligns specs, marks differences and leaves unknowns null', async () => {
    const r = await withPublic(db, (q) => compare(q, { variant_ids: [IDS.variant(1), IDS.variant(4)], market: 'TW' }));
    const weight = r.spec_rows.find((s) => s.key === 'weight_kg')!;
    expect(weight.values).toEqual([1.29, null]);
    expect(weight.source_refs).toEqual(['synthetic-fixture', null]);
    expect(weight.differs).toBe(true);
    const display = r.spec_rows.find((s) => s.key === 'ram_gb')!;
    expect(display.unit).toBe('GB');
    expect(r.warnings.some((w) => w.includes('未知'))).toBe(true);
    expect(r.rule_version).toBeTruthy();
    // expired offer for variant 4 is excluded
    expect(r.offers.filter((o) => o.variant_id === IDS.variant(4)).map((o) => o.offer_id)).toEqual([IDS.offer(6)]);
  });

  it('enforces the free-tier limit and rejects single items', async () => {
    const five = [1, 2, 3, 4, 5].map(IDS.variant);
    await expect(withPublic(db, (q) => compare(q, { variant_ids: five, market: 'TW' }))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(withPublic(db, (q) => compare(q, { variant_ids: [IDS.variant(1), IDS.variant(1)], market: 'TW' }))).rejects.toMatchObject({ code: 'rule_violation' });
  });

  it('unknown ids are 404, not silently dropped', async () => {
    await expect(withPublic(db, (q) => compare(q, { variant_ids: [IDS.variant(1), IDS.variant(99)], market: 'TW' }))).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('total cost', () => {
  it('sums only known components and lists unknown ones', async () => {
    const r = await withPublic(db, (q) => totalCost(q, { offer_ids: [IDS.offer(4), IDS.offer(5), IDS.offer(3)], market: 'TW' }));
    const [a, b, c] = r.lines;
    // mall A: free shipping + tax included → complete
    expect(a).toMatchObject({ known_total_minor: '5290000', is_complete: true, unknown: [] });
    // mall B: 51,990 − 1,000 discount, shipping unknown → incomplete, not "cheaper"
    expect(b).toMatchObject({ known_total_minor: '5099000', is_complete: false });
    expect(b!.unknown.map((u) => u.kind)).toEqual(['shipping']);
    // offer without any components → both shipping and tax unknown
    expect(c!.unknown.map((u) => u.kind).sort()).toEqual(['shipping', 'tax']);
  });

  it('expired offers are excluded with a warning', async () => {
    const r = await withPublic(db, (q) => totalCost(q, { offer_ids: [IDS.offer(7), IDS.offer(6)], market: 'TW' }));
    expect(r.lines.map((l) => l.offer_id)).toEqual([IDS.offer(6)]);
    expect(r.warnings.join()).toContain('過期');
  });

  it('the schema forbids storing an unknown cost as zero', async () => {
    await expect(db.query(
      `insert into offer_cost_components (offer_id, kind, label, amount_minor, currency, unknown_reason) values ($1,'fee','x',0,'TWD','unknown')`,
      [IDS.offer(1)])).rejects.toThrow(/check constraint/);
  });
});
