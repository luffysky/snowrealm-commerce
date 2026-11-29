import type { Db } from './client.ts';
import { IDS } from './seed.ts';

/**
 * Synthetic refurbished offers, durability and review evidence (all invented; no real reviews or merchants).
 * Idempotent: fixed IDs + `on conflict do nothing`, so existing dev databases pick it up on the next boot.
 * The cases cover what the UI must handle: licensed + enough sample, too small a sample, an unlicensed source,
 * an unverified row, unknown warranty.
 */
const id = (n: number) => `b0000014-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const EVIDENCE_IDS = {
  srcRefurb: id(1), srcRepair: id(2), srcReviewsLicensed: id(3), srcReviewsPending: id(4),
} as const;

const OBSERVED = '2026-11-28T08:00:00Z';
const VALID_UNTIL = '2027-01-31T15:59:59Z';

export async function seedEvidence(db: Db): Promise<void> {
  await db.transaction(async (q) => {
    const src = [
      [EVIDENCE_IDS.srcRefurb, 'synthetic-refurb-feed', 'internal-synthetic-only', 'none'],
      [EVIDENCE_IDS.srcRepair, 'synthetic-repair-lab', 'internal-synthetic-only', 'none'],
      [EVIDENCE_IDS.srcReviewsLicensed, 'synthetic-review-panel', 'internal-synthetic-only', 'licensed'],
      [EVIDENCE_IDS.srcReviewsPending, 'synthetic-review-aggregator', 'internal-synthetic-only', 'pending'],
    ] as const;
    for (const [sid, provider, license, review] of src) {
      await q.query(`insert into product_sources (id, provider, license, review_license, fetched_at) values ($1,$2,$3,$4,$5) on conflict (id) do nothing`,
        [sid, provider, license, review, OBSERVED]);
    }

    const refurb: Array<[number, number, string, string, string | null, string, number | null, number]> = [
      // [n, variant, merchant, condition, grade, refurbisher, warranty months (null = unknown), price TWD]
      [1, 1, '合成商城 A・原廠整新', 'refurbished', 'A', 'original', 12, 26900],
      [2, 1, '合成二手市集', 'used', 'B', 'seller', null, 21900],
      [3, 107, '合成整新館', 'refurbished', 'A', 'third_party', 6, 6990],
      [4, 109, '合成商城 B・福利品', 'open_box', null, 'original', 12, 52900],
    ];
    for (const [n, v, merchant, cond, grade, by, warranty, price] of refurb) {
      await q.query(
        `insert into refurbished_offers (id, variant_id, market_id, merchant_name, condition, grade, refurbisher, warranty_months, price_minor, currency, source_id, observed_at, valid_until)
         values ($1,$2,'TW',$3,$4,$5,$6,$7,$8,'TWD',$9,$10,$11) on conflict (id) do nothing`,
        [id(100 + n), IDS.variant(v), merchant, cond, grade, by, warranty, String(BigInt(price) * 100n), EVIDENCE_IDS.srcRefurb, OBSERVED, VALID_UNTIL]);
    }

    const durability: Array<[number, number, string, number | null, string | null, string | null, boolean]> = [
      // [n, variant, kind, num, text, unit, verified]
      [1, 1, 'warranty_official', 24, null, '個月', true],
      [2, 1, 'repairability_score', 7, null, '/10', true],
      [3, 1, 'spare_parts_years', 5, null, '年', true],
      [4, 1, 'battery_replaceable', null, '可更換（需拆底蓋，建議送修）', null, true],
      [5, 3, 'warranty_official', 12, null, '個月', true],
      [6, 107, 'battery_replaceable', null, '不可自行更換', null, true],
      [7, 107, 'repairability_score', 3, null, '/10', false], // not verified yet → must not show
    ];
    for (const [n, v, kind, num, text, unit, verified] of durability) {
      await q.query(
        `insert into durability_evidence (id, variant_id, kind, value_num, value_text, unit, source_id, as_of, verified_at)
         values ($1,$2,$3,$4,$5,$6,$7,'2026-11-01',$8) on conflict (id) do nothing`,
        [id(200 + n), IDS.variant(v), kind, num, text, unit, EVIDENCE_IDS.srcRepair, verified ? OBSERVED : null]);
    }

    const reviews: Array<[number, number, string, number, number | null, Array<{ aspect: string; positive: number; negative: number }>, boolean]> = [
      // [n, variant, source, sample, rating /5, aspects, verified]
      [1, 1, EVIDENCE_IDS.srcReviewsLicensed, 128, 4.3,
        [{ aspect: '續航', positive: 61, negative: 9 }, { aspect: '重量', positive: 48, negative: 4 }, { aspect: '散熱', positive: 12, negative: 15 }, { aspect: '喇叭', positive: 3, negative: 4 }], true],
      [2, 107, EVIDENCE_IDS.srcReviewsLicensed, 18, 4.6, [{ aspect: '降噪', positive: 14, negative: 1 }], true], // sample too small
      [3, 4, EVIDENCE_IDS.srcReviewsPending, 300, 4.1, [{ aspect: '螢幕', positive: 120, negative: 30 }], true], // licence pending
      [4, 102, EVIDENCE_IDS.srcReviewsLicensed, 90, 4.4, [{ aspect: '螢幕', positive: 50, negative: 5 }], false], // not verified
    ];
    for (const [n, v, source, sample, rating, aspects, verified] of reviews) {
      await q.query(
        `insert into review_evidence (id, variant_id, market_id, source_id, sample_count, rating_avg, rating_scale, aspects, summary_ref, period_start, period_end, verified_at)
         values ($1,$2,'TW',$3,$4,$5,5,$6,$7,'2026-08-01','2026-10-31',$8) on conflict (id) do nothing`,
        [id(300 + n), IDS.variant(v), source, sample, rating, JSON.stringify(aspects), `synthetic-panel/2026Q3/${n}`, verified ? OBSERVED : null]);
    }
  });
}
