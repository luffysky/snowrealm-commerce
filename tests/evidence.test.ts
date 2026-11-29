/** SPEC §06 P2 / QA-14: new vs refurbished, durability evidence, review summary only from licensed, verified, large-enough samples. */
import { beforeAll, describe, expect, it } from 'vitest';
import { conditionComparison, durabilityEvidence, getProduct, MIN_ASPECT_MENTIONS, MIN_REVIEW_SAMPLE, reviewSummary, searchCatalog } from '@sr/catalog';
import { EVIDENCE_IDS, IDS, migrate, openDb, seed, withPublic, type Db } from '@sr/db';
import { syncModuleRegistry } from '@sr/core';
import { freshDb } from './helpers.ts';

const AIR14 = IDS.product(1), BOOK16 = IDS.product(2), GO13 = IDS.product(3), SLIM14 = IDS.product(8), Q1000 = IDS.product(13), R6 = IDS.product(15);
const pub = <T>(db: Db, fn: Parameters<typeof withPublic<T>>[1]) => withPublic(db, fn);
const setFlag = (db: Db, on: boolean) => db.query(`update markets set flags = flags || jsonb_build_object('reviews_summary', $1::boolean) where id = 'TW'`, [on]);

describe('new vs refurbished', () => {
  let db: Db;
  beforeAll(async () => { db = await freshDb(); });

  it('lists refurbished/used offers next to the cheapest new offer, with saving and warranty', async () => {
    const r = await pub(db, (q) => conditionComparison(q, AIR14, 'TW'));
    const v1 = r.rows.filter((x) => x.variant_id === IDS.variant(1));
    expect(v1.map((x) => x.condition)).toEqual(['new', 'used', 'refurbished']); // new first, then cheapest alternative
    expect(v1[0]).toMatchObject({ condition: 'new', price_minor: '3290000', warranty_months: 24 }); // official warranty from durability evidence
    const refurb = v1.find((x) => x.condition === 'refurbished')!;
    expect(refurb).toMatchObject({ grade: 'A', refurbisher_label: '原廠整新', warranty_months: 12, saving_minor: '600000', saving_percent: 18.2 });
    const used = v1.find((x) => x.condition === 'used')!;
    expect(used.warranty_months).toBeNull(); // unknown, not 0
    expect(r.rows.every((x) => /^\d{4}-\d{2}-\d{2}T/.test(x.observed_at))).toBe(true); // ISO strings, not Date objects
    expect(r.notes.join()).toContain('不代表沒有保固');
    expect(r.notes.join()).toContain('不列入「最低價」');
  });

  it('refurbished prices never become the lowest price in search or on the product page', async () => {
    const card = (await pub(db, (q) => searchCatalog(q, { market: 'TW', q: 'Northwind Air 14' }))).items.find((i) => i.id === AIR14)!;
    expect(card).toBeDefined();
    expect(JSON.stringify(card)).not.toContain('2190000');
    expect(JSON.stringify(card)).not.toContain('2690000');
    const p = await pub(db, (q) => getProduct(q, AIR14, 'TW'));
    const prices = p.variants.flatMap((v) => v.offers.map((o) => o.price_minor));
    expect(prices).not.toContain('2190000');
    expect(prices).not.toContain('2690000');
  });

  it('no refurbished offers → empty, no notes', async () => {
    expect(await pub(db, (q) => conditionComparison(q, GO13, 'TW'))).toEqual({ rows: [], notes: [] });
  });

  it('open-box offers are labelled as such', async () => {
    const r = await pub(db, (q) => conditionComparison(q, R6, 'TW'));
    expect(r.rows.find((x) => x.condition === 'open_box')?.condition_label).toBe('福利品（拆封）');
  });
});

describe('durability evidence', () => {
  let db: Db;
  beforeAll(async () => { db = await freshDb(); });

  it('shows verified evidence with source and date, and 未提供 for what is missing', async () => {
    const [v1] = await pub(db, (q) => durabilityEvidence(q, AIR14));
    expect(v1!.has_any).toBe(true);
    expect(v1!.items.find((i) => i.kind === 'repairability_score')).toMatchObject({ value: '7/10', source: 'synthetic-repair-lab', as_of: '2026-11-01' });
    expect(v1!.items.find((i) => i.kind === 'warranty_official')?.value).toBe('24 個月');
    const v2 = (await pub(db, (q) => durabilityEvidence(q, AIR14)))[1]!; // 32GB variant has no evidence
    expect(v2.has_any).toBe(false);
    expect(v2.items.every((i) => i.value === null && i.source === null)).toBe(true);
  });

  it('unverified evidence is not shown', async () => {
    const [v] = await pub(db, (q) => durabilityEvidence(q, Q1000));
    expect(v!.items.find((i) => i.kind === 'repairability_score')?.value).toBeNull();
    expect(v!.items.find((i) => i.kind === 'battery_replaceable')?.value).toBe('不可自行更換');
  });

  it('the database refuses evidence without a value or with a bad review licence', async () => {
    await expect(db.query(`insert into durability_evidence (variant_id, kind, source_id, as_of) values ($1, 'warranty_official', $2, '2026-11-01')`,
      [IDS.variant(4), EVIDENCE_IDS.srcRepair])).rejects.toThrow(/check constraint/);
    await expect(db.query(`update product_sources set review_license = 'maybe' where id = $1`, [EVIDENCE_IDS.srcRepair])).rejects.toThrow(/check constraint/);
    await expect(db.query(`insert into refurbished_offers (variant_id, market_id, merchant_name, condition, refurbisher, warranty_months, price_minor, currency, source_id, observed_at, valid_until)
      values ($1,'TW','x','refurbished','original',-1,100,'TWD',$2,now(),now() + interval '1 day')`, [IDS.variant(4), EVIDENCE_IDS.srcRefurb])).rejects.toThrow(/check constraint/);
  });
});

describe('review summary', () => {
  let db: Db;
  beforeAll(async () => { db = await freshDb(); });

  it('is closed while the market flag is off (TW ships with reviews_summary=false)', async () => {
    await setFlag(db, false);
    const r = await pub(db, (q) => reviewSummary(q, AIR14, 'TW'));
    expect(r).toMatchObject({ status: 'market_disabled', sample_count: null, rating_avg_5: null, aspects: [] });
  });

  describe('with the market flag on', () => {
    beforeAll(async () => { await setFlag(db, true); });

    it('summarises licensed, verified evidence with sample, period and source; small aspects are hidden', async () => {
      const r = await pub(db, (q) => reviewSummary(q, AIR14, 'TW'));
      expect(r.status).toBe('available');
      expect(r.sample_count).toBe(128);
      expect(r.rating_avg_5).toBe(4.3);
      expect(r.sources).toEqual([{ provider: 'synthetic-review-panel', period_start: '2026-08-01', period_end: '2026-10-31', sample_count: 128, summary_ref: 'synthetic-panel/2026Q3/1' }]);
      expect(r.aspects.map((a) => a.aspect)).toEqual(['續航', '重量', '散熱']);
      expect(r.aspects.every((a) => a.mentions >= MIN_ASPECT_MENTIONS)).toBe(true);
      expect(r.aspects.find((a) => a.aspect === '散熱')?.positive_share).toBe(44);
      expect(r.hidden_aspects).toBe(1); // 喇叭: 7 mentions
      expect(JSON.stringify(r)).not.toMatch(/review_text|body|content/);
    });

    it('too small a sample is not summarised', async () => {
      const r = await pub(db, (q) => reviewSummary(q, Q1000, 'TW'));
      expect(r).toMatchObject({ status: 'insufficient_sample', sample_count: 18, rating_avg_5: null, aspects: [] });
      expect(r.sample_count).toBeLessThan(MIN_REVIEW_SAMPLE);
    });

    it('a pending licence and an unverified row both fail closed', async () => {
      expect((await pub(db, (q) => reviewSummary(q, GO13, 'TW'))).status).toBe('unlicensed');
      expect((await pub(db, (q) => reviewSummary(q, SLIM14, 'TW'))).status).toBe('unlicensed');
    });

    it('revoking the licence or expiring the source takes the summary down immediately', async () => {
      await db.query(`update product_sources set review_license = 'revoked' where id = $1`, [EVIDENCE_IDS.srcReviewsLicensed]);
      expect((await pub(db, (q) => reviewSummary(q, AIR14, 'TW'))).status).toBe('unlicensed');
      await db.query(`update product_sources set review_license = 'licensed', expires_at = '2026-01-01' where id = $1`, [EVIDENCE_IDS.srcReviewsLicensed]);
      expect((await pub(db, (q) => reviewSummary(q, AIR14, 'TW'))).status).toBe('unlicensed');
      await db.query(`update product_sources set expires_at = null where id = $1`, [EVIDENCE_IDS.srcReviewsLicensed]);
      expect((await pub(db, (q) => reviewSummary(q, AIR14, 'TW'))).status).toBe('available');
    });

    it('no evidence at all says so; unknown products are not found', async () => {
      expect((await pub(db, (q) => reviewSummary(q, BOOK16, 'TW'))).status).toBe('no_evidence');
      await expect(pub(db, (q) => reviewSummary(q, '00000000-0000-4000-8000-000000000000', 'TW'))).rejects.toMatchObject({ code: 'not_found' });
    });
  });
});

it('existing databases pick the evidence up on the next boot (seed is idempotent)', async () => {
  const db = await openDb();
  await migrate(db);
  await syncModuleRegistry(db);
  await seed(db);
  await db.query(`delete from review_evidence`); await db.query(`delete from durability_evidence`); await db.query(`delete from refurbished_offers`);
  await seed(db); // second boot: tenants exist → only the idempotent seeds run
  await seed(db);
  const n = (await db.query<{ n: number }>(`select (select count(*) from refurbished_offers) + (select count(*) from durability_evidence) + (select count(*) from review_evidence) as n`)).rows[0]!.n;
  expect(Number(n)).toBe(4 + 7 + 4);
});
