import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';

export const RULE_VERSION = 'compare-2026.11.0';

/** The eight shopping tools (SPEC §06). Each registers independently; status is honest. */
export const TOOLS = [
  { id: 'T01', key: 'compare', name: '規格比較', status: 'live', href: '/compare' },
  { id: 'T02', key: 'budget', name: '預算計算', status: 'live', href: '/tools/budget' },
  { id: 'T03', key: 'pc-builder', name: 'PC Builder', status: 'live', href: '/tools/pc-builder' },
  { id: 'T04', key: 'advisor', name: 'AI 購物顧問', status: 'live', href: '/tools/advisor' },
  { id: 'T05', key: 'gifts', name: '送禮推薦', status: 'live', href: '/tools/gifts' },
  { id: 'T06', key: 'rankings', name: '商品排行', status: 'live', href: '/#rankings' },
  { id: 'T07', key: 'deals', name: '優惠探索', status: 'live', href: '/deals' },
  { id: 'T08', key: 'wishlist', name: '願望清單', status: 'planned', href: null },
] as const;

/** Anonymous / Free tier comparison limit (SPEC §12: Free 同時比較商品 4). */
export const FREE_COMPARE_LIMIT = 4;

export interface CompareResult {
  products: Array<{ variant_id: string; product_id: string; name: string; label: string; category: string }>;
  spec_rows: Array<{ key: string; label: string; unit: string | null; values: unknown[]; source_refs: Array<string | null>; differs: boolean }>;
  offers: Array<{ variant_id: string; offer_id: string; merchant_name: string; amount_minor: string; currency: string; observed_at: string }>;
  warnings: string[];
  rule_version: string;
}

export async function compare(q: Queryable, input: { variant_ids: string[]; market: string }, limit = FREE_COMPARE_LIMIT): Promise<CompareResult> {
  const ids = [...new Set(input.variant_ids)];
  if (ids.length < 2) throw new ProblemError('rule_violation', 'compare needs at least two distinct variants');
  if (ids.length > limit) throw new ProblemError('rule_violation', `this plan compares at most ${limit} items at once`);

  const products = (await q.query<CompareResult['products'][number] & { category_id: string }>(
    `select v.id as variant_id, p.id as product_id, p.name, v.label, c.slug as category, c.id as category_id
       from product_variants v join products p on p.id = v.product_id join categories c on c.id = p.category_id
      where v.id = any($1::uuid[]) and p.status = 'published'`, [ids])).rows;
  const found = new Set(products.map((p) => p.variant_id));
  const missing = ids.filter((i) => !found.has(i));
  if (missing.length) throw new ProblemError('not_found', `unknown variants: ${missing.join(', ')}`);
  const ordered = ids.map((i) => products.find((p) => p.variant_id === i)!);

  const warnings: string[] = [];
  const cats = [...new Set(ordered.map((p) => p.category_id))];
  if (cats.length > 1) warnings.push('商品屬於不同類別：不適用的規格欄位會顯示為「未知」，請謹慎解讀。');

  const defs = (await q.query<{ id: string; key: string; label: string; unit: string | null }>(
    `select id, key, label, canonical_unit as unit from spec_definitions where category_id = any($1::uuid[]) order by sort`, [cats])).rows;
  const vals = (await q.query<{ variant_id: string; spec_id: string; value: unknown; source: string }>(
    `select ps.variant_id, ps.spec_id, ps.value_json as value, s.provider as source
       from product_specs ps join product_sources s on s.id = ps.source_id where ps.variant_id = any($1::uuid[])`, [ids])).rows;

  const spec_rows = defs.map((d) => {
    const cells = ordered.map((p) => vals.find((v) => v.variant_id === p.variant_id && v.spec_id === d.id));
    // no source → null; never filled in or guessed (SPEC §21)
    const values = cells.map((c) => (c ? c.value : null));
    const known = values.filter((v) => v !== null).map((v) => JSON.stringify(v));
    return {
      key: d.key, label: d.label, unit: d.unit, values,
      source_refs: cells.map((c) => c?.source ?? null),
      differs: new Set(known).size > 1 || (known.length > 0 && known.length < values.length),
    };
  });
  const unknownCount = spec_rows.reduce((n, r) => n + r.values.filter((v) => v === null).length, 0);
  if (unknownCount) warnings.push(`${unknownCount} 個規格欄位來源未提供，顯示為「未知」，未做推測。`);

  const offers = (await q.query<CompareResult['offers'][number]>(
    `select o.variant_id, o.id as offer_id, o.merchant_name, o.price_minor::text as amount_minor, o.currency, o.observed_at
       from offers o where o.variant_id = any($1::uuid[]) and o.market_id = $2 and o.valid_until > now()
      order by o.price_minor`, [ids, input.market])).rows;
  for (const p of ordered) if (!offers.some((o) => o.variant_id === p.variant_id)) warnings.push(`${p.name} ${p.label} 在此市場沒有有效報價。`);

  return { products: ordered.map(({ category_id: _c, ...p }) => p), spec_rows, offers, warnings, rule_version: RULE_VERSION };
}

export interface TotalCostLine {
  offer_id: string; merchant_name: string; currency: string;
  price_minor: string;
  components: Array<{ kind: string; label: string; amount_minor: string | null; unknown_reason: string | null }>;
  /** Sum of price + every *known* component. Not the full cost if `unknown` is non-empty. */
  known_total_minor: string;
  unknown: Array<{ kind: string; reason: string }>;
  is_complete: boolean;
  observed_at: string;
  source: string;
}

const REQUIRED_KINDS = [
  { kind: 'shipping', reason: '來源未提供運費資訊' },
  { kind: 'tax', reason: '來源未提供稅費資訊' },
] as const;

/** Total cost of ownership per offer (SPEC §06 新增需求, QA-14): unknown fees are never treated as zero. */
export async function totalCost(q: Queryable, input: { offer_ids: string[]; market: string }): Promise<{ lines: TotalCostLine[]; warnings: string[] }> {
  const ids = [...new Set(input.offer_ids)];
  const offers = (await q.query<{ id: string; merchant_name: string; currency: string; price_minor: string; observed_at: string; valid_until: string; expired: boolean; source: string }>(
    `select o.id, o.merchant_name, o.currency, o.price_minor::text as price_minor, o.observed_at, o.valid_until,
            o.valid_until <= now() as expired, s.provider as source
       from offers o join product_sources s on s.id = o.source_id where o.id = any($1::uuid[]) and o.market_id = $2`, [ids, input.market])).rows;
  const missing = ids.filter((i) => !offers.some((o) => o.id === i));
  if (missing.length) throw new ProblemError('not_found', `unknown offers for market ${input.market}: ${missing.join(', ')}`);

  const comps = (await q.query<{ offer_id: string; kind: string; label: string; amount_minor: string | null; currency: string; unknown_reason: string | null }>(
    `select offer_id, kind, label, amount_minor::text as amount_minor, currency, unknown_reason
       from offer_cost_components where offer_id = any($1::uuid[]) order by kind`, [ids])).rows;

  const warnings: string[] = [];
  const lines = ids.map((oid) => {
    const o = offers.find((x) => x.id === oid)!;
    if (o.expired) warnings.push(`報價 ${o.merchant_name} 已過期（${o.valid_until}），不列入比較。`);
    const mine = comps.filter((c) => c.offer_id === oid);
    let total = BigInt(o.price_minor);
    const unknown: TotalCostLine['unknown'] = [];
    for (const c of mine) {
      if (c.amount_minor === null) { unknown.push({ kind: c.kind, reason: c.unknown_reason ?? '未知' }); continue; }
      if (c.currency !== o.currency) { unknown.push({ kind: c.kind, reason: `幣別 ${c.currency} 與報價不同，不自動換算` }); continue; }
      total += BigInt(c.amount_minor);
    }
    for (const r of REQUIRED_KINDS) if (!mine.some((c) => c.kind === r.kind)) unknown.push(r);
    return {
      offer_id: oid, merchant_name: o.merchant_name, currency: o.currency, price_minor: o.price_minor,
      components: mine.map(({ offer_id: _o, currency: _c, ...c }) => c),
      known_total_minor: total.toString(), unknown, is_complete: unknown.length === 0 && !o.expired,
      observed_at: o.observed_at, source: o.source,
    };
  }).filter((l) => !offers.find((o) => o.id === l.offer_id)!.expired);

  if (new Set(lines.map((l) => l.currency)).size > 1) warnings.push('報價幣別不同；不同國家價格不可直接視為等值供應，未做換算排序。');
  return { lines, warnings };
}

export * from './pc.ts';
export * from './budget.ts';
export * from './deals.ts';
export * from './gifts.ts';
export * from './advisor.ts';
