import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';

/**
 * Buyer evidence on the product page (SPEC §06 P2, §19 review_evidence, §20 GET /products/{id}/review-summary, QA-14):
 * new vs refurbished, durability & repairability, and the review summary framework.
 * Every number carries its source and date. Missing data is "未提供" — never a guess, never 0.
 */

// ── new vs refurbished ───────────────────────────────────────────────────
export const CONDITION_LABEL = { new: '全新', refurbished: '整新品', used: '二手', open_box: '福利品（拆封）' } as const;
export const REFURBISHER_LABEL = { original: '原廠整新', third_party: '第三方整新', seller: '賣家自行檢測', unknown: '來源未說明' } as const;

export interface ConditionRow {
  variant_id: string; variant_label: string;
  condition: keyof typeof CONDITION_LABEL; condition_label: string;
  grade: string | null; refurbisher_label: string | null;
  merchant_name: string; price_minor: string; currency: string;
  /** null = the source did not say (shown as 未知, never as "no warranty") */
  warranty_months: number | null;
  /** Saving against the cheapest *new* offer of the same variant; null when there is no new offer to compare with. */
  saving_minor: string | null; saving_percent: number | null;
  source: string; observed_at: string;
}

export interface ConditionComparison { rows: ConditionRow[]; notes: string[] }

export async function conditionComparison(q: Queryable, productId: string, market: string, now = new Date()): Promise<ConditionComparison> {
  const at = now.toISOString();
  const news = (await q.query<{ variant_id: string; variant_label: string; merchant_name: string; price_minor: string; currency: string; observed_at: string; source: string }>(
    `select distinct on (v.id) v.id as variant_id, v.label as variant_label, o.merchant_name, o.price_minor::text as price_minor, o.currency, o.observed_at, s.provider as source
       from product_variants v join offers o on o.variant_id = v.id join product_sources s on s.id = o.source_id
      where v.product_id = $1 and o.market_id = $2 and o.valid_until > $3
      order by v.id, o.price_minor, o.id`, [productId, market, at])).rows;
  const alts = (await q.query<{ variant_id: string; variant_label: string; condition: ConditionRow['condition']; grade: string | null; refurbisher: keyof typeof REFURBISHER_LABEL;
    merchant_name: string; price_minor: string; currency: string; warranty_months: number | null; observed_at: string; source: string }>(
    `select r.variant_id, v.label as variant_label, r.condition, r.grade, r.refurbisher, r.merchant_name, r.price_minor::text as price_minor, r.currency,
            r.warranty_months, r.observed_at, s.provider as source
       from refurbished_offers r join product_variants v on v.id = r.variant_id join product_sources s on s.id = r.source_id
      where v.product_id = $1 and r.market_id = $2 and r.valid_until > $3
      order by v.label, r.price_minor`, [productId, market, at])).rows;
  if (alts.length === 0) return { rows: [], notes: [] };

  const officialWarranty = new Map((await q.query<{ variant_id: string; months: string }>(
    `select variant_id, value_num::text as months from durability_evidence
      where kind = 'warranty_official' and verified_at is not null and variant_id = any($1::uuid[])`, [[...new Set(alts.map((a) => a.variant_id))]])).rows
    .map((r) => [r.variant_id, Number(r.months)] as const));

  const rows: ConditionRow[] = [];
  const variants = [...new Set(alts.map((a) => a.variant_id))];
  for (const vid of variants) {
    const n = news.find((x) => x.variant_id === vid);
    if (n) rows.push({ variant_id: vid, variant_label: n.variant_label, condition: 'new', condition_label: CONDITION_LABEL.new, grade: null, refurbisher_label: null,
      merchant_name: n.merchant_name, price_minor: n.price_minor, currency: n.currency, warranty_months: officialWarranty.get(vid) ?? null,
      saving_minor: null, saving_percent: null, source: n.source, observed_at: new Date(n.observed_at).toISOString() });
    for (const a of alts.filter((x) => x.variant_id === vid)) {
      const comparable = n && n.currency === a.currency;
      const saving = comparable ? BigInt(n.price_minor) - BigInt(a.price_minor) : null;
      rows.push({
        variant_id: vid, variant_label: a.variant_label, condition: a.condition, condition_label: CONDITION_LABEL[a.condition],
        grade: a.grade, refurbisher_label: REFURBISHER_LABEL[a.refurbisher], merchant_name: a.merchant_name,
        price_minor: a.price_minor, currency: a.currency, warranty_months: a.warranty_months,
        saving_minor: saving === null ? null : saving.toString(),
        saving_percent: saving === null || BigInt(n!.price_minor) === 0n ? null : Number((saving * 1000n) / BigInt(n!.price_minor)) / 10,
        source: a.source, observed_at: new Date(a.observed_at).toISOString(),
      });
    }
  }
  const notes = ['整新、二手與福利品的價格不列入「最低價」，也不參與其他工具的計算。'];
  if (rows.some((r) => r.condition !== 'new' && r.warranty_months === null)) notes.push('部分通路沒有提供保固資訊，標示為「未知」，不代表沒有保固。');
  if (variants.some((v) => !news.some((x) => x.variant_id === v))) notes.push('部分規格目前沒有全新品報價，無法計算價差。');
  return { rows, notes };
}

// ── durability & repairability ───────────────────────────────────────────
export const DURABILITY_KINDS = {
  warranty_official: '原廠保固',
  repairability_score: '可維修性評分',
  spare_parts_years: '零件供應年限',
  battery_replaceable: '電池更換',
} as const;
type DurabilityKind = keyof typeof DURABILITY_KINDS;

export interface DurabilityItem { kind: DurabilityKind; label: string; value: string | null; source: string | null; as_of: string | null }
export interface DurabilityEvidence { variant_label: string; items: DurabilityItem[]; has_any: boolean }

/** One list per variant. Unverified evidence is not shown; a kind with no evidence is listed as 未提供. */
export async function durabilityEvidence(q: Queryable, productId: string): Promise<DurabilityEvidence[]> {
  const variants = (await q.query<{ id: string; label: string }>(`select id, label from product_variants where product_id = $1 order by sku`, [productId])).rows;
  const rows = (await q.query<{ variant_id: string; kind: DurabilityKind; value_num: string | null; value_text: string | null; unit: string | null; source: string; as_of: string }>(
    `select d.variant_id, d.kind, d.value_num::text as value_num, d.value_text, d.unit, s.provider as source, d.as_of::text as as_of
       from durability_evidence d join product_sources s on s.id = d.source_id join product_variants v on v.id = d.variant_id
      where v.product_id = $1 and d.verified_at is not null order by d.as_of desc`, [productId])).rows;
  return variants.map((v) => {
    const items = (Object.keys(DURABILITY_KINDS) as DurabilityKind[]).map((kind) => {
      const r = rows.find((x) => x.variant_id === v.id && x.kind === kind);
      const value = r ? (r.value_text ?? `${Number(r.value_num)}${r.unit ? ` ${r.unit}` : ''}`.replace(' /', '/')) : null;
      return { kind, label: DURABILITY_KINDS[kind], value, source: r?.source ?? null, as_of: r?.as_of ?? null };
    });
    return { variant_label: v.label, items, has_any: items.some((i) => i.value !== null) };
  });
}

// ── review summary (framework) ───────────────────────────────────────────
/** Below this many reviews no rating or aspect is shown (small samples mislead). */
export const MIN_REVIEW_SAMPLE = 30;
/** An aspect needs this many mentions before its share is shown (small-group suppression). */
export const MIN_ASPECT_MENTIONS = 10;

export type ReviewSummaryStatus = 'available' | 'market_disabled' | 'no_evidence' | 'unlicensed' | 'insufficient_sample';

export interface ReviewSummary {
  status: ReviewSummaryStatus;
  message: string;
  sample_count: number | null;
  /** Normalised to a 5-point scale, sample-weighted across licensed sources. */
  rating_avg_5: number | null;
  aspects: Array<{ aspect: string; mentions: number; positive_share: number }>;
  hidden_aspects: number;
  sources: Array<{ provider: string; period_start: string; period_end: string; sample_count: number; summary_ref: string | null }>;
  min_sample: number;
}

const MESSAGES: Record<ReviewSummaryStatus, string> = {
  available: '以下為授權來源的評論統計，不是本站實測。',
  market_disabled: '這個市場尚未開放評論摘要（需要逐一確認評論來源授權）。',
  no_evidence: '目前沒有這項商品的評論資料。',
  unlicensed: '現有的評論資料來源尚未取得授權，不能顯示。',
  insufficient_sample: `評論數不足 ${MIN_REVIEW_SAMPLE} 則，暫不摘要，避免以少數意見誤導。`,
};

export async function reviewSummary(q: Queryable, productId: string, market: string, now = new Date()): Promise<ReviewSummary> {
  const exists = (await q.query(`select 1 from products where id = $1 and status = 'published'`, [productId])).rows.length;
  if (!exists) throw new ProblemError('not_found', 'product not found');
  const empty = (status: ReviewSummaryStatus): ReviewSummary => ({
    status, message: MESSAGES[status], sample_count: null, rating_avg_5: null, aspects: [], hidden_aspects: 0, sources: [], min_sample: MIN_REVIEW_SAMPLE });

  const m = (await q.query<{ status: string; flags: Record<string, boolean> }>(`select status, flags from markets where id = $1`, [market])).rows[0];
  if (!m) throw new ProblemError('not_found', `unknown market ${market}`);
  if ((m.status !== 'active' && m.status !== 'pilot') || m.flags?.reviews_summary !== true) return empty('market_disabled');

  const rows = (await q.query<{ provider: string; review_license: string; expired: boolean; sample_count: number; rating_avg: string | null; rating_scale: number | null;
    aspects: Array<{ aspect: string; positive: number; negative: number }>; period_start: string; period_end: string; summary_ref: string | null; verified: boolean }>(
    `select s.provider, s.review_license, coalesce(s.expires_at <= $3, false) as expired, r.sample_count, r.rating_avg::text as rating_avg, r.rating_scale,
            r.aspects, r.period_start::text as period_start, r.period_end::text as period_end, r.summary_ref, r.verified_at is not null as verified
       from review_evidence r join product_sources s on s.id = r.source_id join product_variants v on v.id = r.variant_id
      where v.product_id = $1 and r.market_id = $2`, [productId, market, now.toISOString()])).rows;
  if (rows.length === 0) return empty('no_evidence');
  const usable = rows.filter((r) => r.review_license === 'licensed' && !r.expired && r.verified);
  if (usable.length === 0) return empty('unlicensed');
  const sample = usable.reduce((n, r) => n + r.sample_count, 0);
  if (sample < MIN_REVIEW_SAMPLE) return { ...empty('insufficient_sample'), sample_count: sample };

  const rated = usable.filter((r) => r.rating_avg !== null && r.rating_scale && r.sample_count > 0);
  const ratedN = rated.reduce((n, r) => n + r.sample_count, 0);
  const rating = ratedN >= MIN_REVIEW_SAMPLE
    ? Math.round((rated.reduce((s, r) => s + (Number(r.rating_avg) / r.rating_scale!) * 5 * r.sample_count, 0) / ratedN) * 10) / 10
    : null;

  const byAspect = new Map<string, { pos: number; neg: number }>();
  for (const r of usable) for (const a of r.aspects ?? []) {
    const cur = byAspect.get(a.aspect) ?? { pos: 0, neg: 0 };
    cur.pos += Math.max(0, a.positive | 0); cur.neg += Math.max(0, a.negative | 0);
    byAspect.set(a.aspect, cur);
  }
  const all = [...byAspect.entries()].map(([aspect, c]) => ({ aspect, mentions: c.pos + c.neg, positive_share: c.pos + c.neg ? Math.round((c.pos / (c.pos + c.neg)) * 100) : 0 }));
  const shown = all.filter((a) => a.mentions >= MIN_ASPECT_MENTIONS).sort((a, b) => b.mentions - a.mentions || a.aspect.localeCompare(b.aspect, 'zh-Hant'));

  return {
    status: 'available', message: MESSAGES.available, sample_count: sample, rating_avg_5: rating,
    aspects: shown, hidden_aspects: all.length - shown.length,
    sources: usable.map((r) => ({ provider: r.provider, period_start: r.period_start, period_end: r.period_end, sample_count: r.sample_count, summary_ref: r.summary_ref })),
    min_sample: MIN_REVIEW_SAMPLE,
  };
}
