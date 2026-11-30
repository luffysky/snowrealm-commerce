import { ProblemError } from '@sr/contracts';
import { parseDecimalToMinor } from '@sr/contracts/money';
import type { Queryable } from '@sr/db';
import { getScores, type StoredScore } from './watchlists.ts';

/**
 * PR-UI-03 offer detail and PR-UI-08 multi-offer comparison (runs inside withTenant). Unknown is never zero: a missing
 * price, shipping, stock or commission stays null, the total is either exact, a lower bound ("at least the item price,
 * shipping unknown") or unknown, and every gap is listed as an uncertainty. Synthetic rows are labelled. Comparison never
 * orders by commission; the "lowest total" is only named among offers whose total is fully known in the same currency.
 */
type Ctx = { tenantId: string; userId: string };
const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);
const day = (v: string | Date | null) => (v ? new Date(v).toISOString().slice(0, 10) : null);

export interface OfferDetail {
  id: string; seed_id: string | null; provider_code: string; provider_name: string; provider_item_id: string; title: string; brand: string | null; model: string | null; market: string;
  price_minor: string | null; shipping_minor: string | null; currency: string | null; price_observed_at: string | null; stock_status: string;
  commission_rate: number | null; commission_verified: boolean; commission_evidence_url: string | null; commission_checked_at: string | null; commission_valid_until: string | null;
  source_url: string | null; rights: string; origin: string; synthetic: boolean; fetched_at: string; expires_at: string | null;
  provider: { emergency_disabled: boolean; eligibility: string; policy_version: string; channel_rules: string | null; ai_use: string | null; cache_ttl_hours: number | null; cross_tenant_reuse: boolean | null };
  seed: { seed_code: string; category: string; spec_dimensions: string[]; content_angles: string[]; search_entries: Array<{ label: string; url: string | null; note?: string }> } | null;
}
export interface Uncertainty { code: string; text: string }
export type Total = { kind: 'exact'; minor: bigint; currency: string } | { kind: 'at_least'; minor: bigint; currency: string } | { kind: 'unknown' };

const COLS = `o.id, o.seed_id, o.provider_code, p.name as provider_name, o.provider_item_id, o.title, o.brand, o.model, o.market, o.price_minor::text as price_minor,
  o.shipping_minor::text as shipping_minor, o.currency, o.price_observed_at, o.stock_status, o.commission_rate::text as commission_rate, o.commission_verified,
  o.commission_evidence_url, o.commission_checked_at, o.commission_valid_until, o.source_url, o.rights, o.origin, o.synthetic, o.fetched_at, o.expires_at,
  p.emergency_disabled, p.eligibility, p.policy_version, pol.channel_rules, pol.ai_use, pol.cache_ttl_hours, pol.cross_tenant_reuse,
  s.seed_code, s.category, s.spec_dimensions, s.content_angles, s.search_entries`;
const FROM = `from pr_offers o join pr_providers p on p.code = o.provider_code
  left join pr_provider_policies pol on pol.provider_code = p.code and pol.version = p.policy_version
  left join product_research_seeds s on s.id = o.seed_id`;
type Raw = Omit<OfferDetail, 'provider' | 'seed' | 'commission_rate'> & { commission_rate: string | null; emergency_disabled: boolean; eligibility: string; policy_version: string;
  channel_rules: string | null; ai_use: string | null; cache_ttl_hours: number | null; cross_tenant_reuse: boolean | null; seed_code: string | null; category: string | null;
  spec_dimensions: string[] | null; content_angles: string[] | null; search_entries: Array<{ label: string; url: string | null; note?: string }> | null };
const shape = (r: Raw): OfferDetail => ({
  id: r.id, seed_id: r.seed_id, provider_code: r.provider_code, provider_name: r.provider_name, provider_item_id: r.provider_item_id, title: r.title, brand: r.brand, model: r.model, market: r.market,
  price_minor: r.price_minor, shipping_minor: r.shipping_minor, currency: r.currency, price_observed_at: iso(r.price_observed_at), stock_status: r.stock_status,
  commission_rate: r.commission_rate === null ? null : Number(r.commission_rate), commission_verified: r.commission_verified, commission_evidence_url: r.commission_evidence_url,
  commission_checked_at: day(r.commission_checked_at), commission_valid_until: day(r.commission_valid_until), source_url: r.source_url, rights: r.rights, origin: r.origin,
  synthetic: r.synthetic, fetched_at: iso(r.fetched_at)!, expires_at: iso(r.expires_at),
  provider: { emergency_disabled: r.emergency_disabled, eligibility: r.eligibility, policy_version: r.policy_version, channel_rules: r.channel_rules, ai_use: r.ai_use,
    cache_ttl_hours: r.cache_ttl_hours, cross_tenant_reuse: r.cross_tenant_reuse },
  seed: r.seed_code ? { seed_code: r.seed_code, category: r.category!, spec_dimensions: r.spec_dimensions ?? [], content_angles: r.content_angles ?? [], search_entries: r.search_entries ?? [] } : null,
});

/** Total cost: exact when price and shipping are known, a lower bound when only shipping is missing, otherwise unknown. */
export function totalOf(o: Pick<OfferDetail, 'price_minor' | 'shipping_minor' | 'currency'>): Total {
  if (o.price_minor === null || !o.currency) return { kind: 'unknown' };
  const price = BigInt(o.price_minor);
  return o.shipping_minor === null ? { kind: 'at_least', minor: price, currency: o.currency } : { kind: 'exact', minor: price + BigInt(o.shipping_minor), currency: o.currency };
}

/** Commission per sale in minor units, only when both the price and the rate are known (unverified is said so). */
export function commissionEstimate(o: Pick<OfferDetail, 'price_minor' | 'commission_rate' | 'currency'>): { minor: bigint; currency: string } | null {
  if (o.price_minor === null || !o.currency || o.commission_rate === null) return null;
  return { minor: BigInt(Math.floor(Number(o.price_minor) * o.commission_rate)), currency: o.currency };
}

/** Everything a member should not take for granted about this offer, in a fixed order. */
export function uncertaintiesOf(o: OfferDetail, now = new Date()): Uncertainty[] {
  const u: Uncertainty[] = [];
  const add = (code: string, text: string) => u.push({ code, text });
  if (o.synthetic) add('synthetic', '合成測試資料，不是真實報價，不能公開或轉鏈');
  if (o.provider.emergency_disabled) add('provider_disabled', '平台已被緊急停用，資料只供參考');
  if (o.expires_at && new Date(o.expires_at) < now) add('expired', '這筆資料已超過有效期限');
  if (o.price_minor === null) add('price_unknown', '價格未知');
  else if (o.price_observed_at) {
    const hours = (now.getTime() - new Date(o.price_observed_at).getTime()) / 3_600_000;
    const ttl = o.provider.cache_ttl_hours;
    if (ttl !== null && hours > ttl) add('price_stale', `價格觀測已超過 ${Math.floor(hours / 24)} 天（平台政策快取 ${ttl} 小時），可能已變動`);
  }
  if (o.shipping_minor === null) add('shipping_unknown', o.price_minor === null ? '運費未知' : '運費未知，總成本至少是商品價');
  if (o.stock_status === 'unknown') add('stock_unknown', '庫存未知');
  else if (o.stock_status === 'out_of_stock') add('out_of_stock', '觀測時缺貨');
  if (o.commission_rate === null) add('commission_unknown', '佣金未知');
  else if (!o.commission_verified) {
    if (!o.commission_evidence_url) add('commission_unverified', '佣金未驗證，也沒有證據連結');
    else if (o.commission_valid_until && o.commission_valid_until < now.toISOString().slice(0, 10)) add('commission_evidence_expired', `佣金證據已在 ${o.commission_valid_until} 到期`);
    else add('commission_self_reported', '佣金只有本人提供的證據，平台未驗證');
  }
  if (!o.source_url) add('no_source', '沒有來源網址');
  if (o.rights === 'unknown') add('rights_unknown', '資料授權未知，不可公開或再散布');
  return u;
}

export interface OfferDetailView extends OfferDetail { total: Total; commission_estimate: { minor: bigint; currency: string } | null; uncertainties: Uncertainty[]; score: StoredScore | null;
  /** the same product on other rows (same brand + model) */ others: Array<OfferDetail & { total: Total }>;
  /** other products in the same research category (same seed), for a like-for-like comparison */ peers: Array<OfferDetail & { total: Total }> }

export async function getOfferDetail(q: Queryable, id: string, now = new Date()): Promise<OfferDetailView> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ProblemError('not_found', 'offer not found');
  const r = (await q.query<Raw>(`select ${COLS} ${FROM} where o.id = $1`, [id])).rows[0];
  if (!r) throw new ProblemError('not_found', 'offer not found');
  const o = shape(r);
  const others = o.model
    ? (await q.query<Raw>(`select ${COLS} ${FROM} where o.id <> $1 and o.model = $2 and o.brand is not distinct from $3 order by p.sort, o.provider_code limit 20`,
      [id, o.model, o.brand])).rows.map(shape).map((x) => ({ ...x, total: totalOf(x) }))
    : [];
  const peers = o.seed_id
    ? (await q.query<Raw>(`select ${COLS} ${FROM} where o.id <> $1 and o.seed_id = $2 and not (o.model is not distinct from $3 and o.brand is not distinct from $4 and $3::text is not null)
         order by o.title, p.sort limit 20`, [id, o.seed_id, o.model, o.brand])).rows.map(shape).map((x) => ({ ...x, total: totalOf(x) }))
    : [];
  const score = (await getScores(q, [id])).get(id) ?? null;
  return { ...o, total: totalOf(o), commission_estimate: commissionEstimate(o), uncertainties: uncertaintiesOf(o, now), score, others, peers };
}

export interface CompareRow extends OfferDetail { total: Total; commission_estimate: { minor: bigint; currency: string } | null; uncertainties: Uncertainty[]; lowest_total: boolean }
/** What the compared offers have in common: the same product (brand + model) or the same research category. */
export type CompareGroup = { kind: 'model'; label: string } | { kind: 'category'; label: string; spec_dimensions: string[] };
export interface Comparison { group: CompareGroup; rows: CompareRow[]; currencies: string[]; notes: string[] }

/**
 * Only like-for-like comparisons: every offer must be the same product (same brand + known model) or belong to the same
 * research category. Unrelated products are refused instead of being put side by side.
 */
export function compareGroupOf(rows: OfferDetail[]): CompareGroup | null {
  const first = rows[0];
  if (!first) return null;
  if (first.model && rows.every((r) => r.model === first.model && r.brand === first.brand)) {
    return { kind: 'model', label: `${first.brand ?? '品牌未知'} ${first.model}` };
  }
  if (first.seed_id && first.seed && rows.every((r) => r.seed_id === first.seed_id)) {
    return { kind: 'category', label: first.seed.category, spec_dimensions: first.seed.spec_dimensions };
  }
  return null;
}
export const COMPARE_MIN = 2, COMPARE_MAX = 6;

/** Side-by-side comparison of 2–6 of the workspace's own offers, in the order given (never re-sorted by commission). */
export async function compareOffers(q: Queryable, ids: string[], now = new Date()): Promise<Comparison> {
  const uniq = [...new Set(ids.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (uniq.length < COMPARE_MIN || uniq.length > COMPARE_MAX) throw new ProblemError('bad_request', `請選 ${COMPARE_MIN}–${COMPARE_MAX} 筆來比較`);
  const found = (await q.query<Raw>(`select ${COLS} ${FROM} where o.id = any($1::uuid[])`, [uniq])).rows.map(shape);
  if (found.length !== uniq.length) throw new ProblemError('not_found', '有選取的商品不存在或不屬於這個工作空間');
  const group = compareGroupOf(found);
  if (!group) throw new ProblemError('rule_violation', '只能比較同一件商品（同品牌同型號）或同一個研究類別的商品；不相關的商品不放在一起比');
  const rows = uniq.map((id) => found.find((x) => x.id === id)!).map((o) => ({ ...o, total: totalOf(o), commission_estimate: commissionEstimate(o), uncertainties: uncertaintiesOf(o, now), lowest_total: false }));
  const currencies = [...new Set(rows.map((r) => r.currency).filter((c): c is string => !!c))].sort();
  const notes: string[] = [];
  const exact = rows.filter((r) => r.total.kind === 'exact' && !r.synthetic) as Array<CompareRow & { total: { kind: 'exact'; minor: bigint; currency: string } }>;
  if (currencies.length > 1) notes.push(`幣別不同（${currencies.join('、')}），總成本不換匯、不互相比較`);
  else if (exact.length >= 2) {
    const min = exact.reduce((m, r) => (r.total.minor < m ? r.total.minor : m), exact[0]!.total.minor);
    for (const r of exact) if (r.total.minor === min) r.lowest_total = true;
  } else notes.push('總成本完整已知（商品價 + 運費）的真實資料不到兩筆，不標示最低總成本');
  if (rows.some((r) => r.total.kind === 'at_least')) notes.push('「至少」表示運費未知，實際總成本只會更高');
  if (rows.some((r) => r.synthetic)) notes.push('含合成測試資料：只用來練習流程，不參與最低總成本');
  if (group.kind === 'category') notes.push(`同類比較（${group.label}）：規格要逐項查證，沒有可靠來源的規格一律未知，不從標題猜`);
  notes.push('排序依你選取的順序；佣金只作參考，不影響排序或最低總成本');
  return { group, rows, currencies, notes };
}

export interface OfferFacts { shipping: string | null; evidenceUrl: string | null; checkedAt: string | null; validUntil: string | null }
/**
 * The member records what they know: shipping (in the offer currency; empty = unknown, never 0 by default) and evidence
 * for the commission (an https link, when it was checked, until when it is valid). Evidence never sets "verified".
 */
export async function setOfferFacts(q: Queryable, ctx: Ctx, id: string, f: OfferFacts): Promise<void> {
  const o = (await q.query<{ currency: string | null; synthetic: boolean }>(`select currency, synthetic from pr_offers where id = $1`, [id])).rows[0];
  if (!o) throw new ProblemError('not_found', 'offer not found');
  let shipping: bigint | null = null;
  const s = (f.shipping ?? '').trim();
  if (s) {
    if (!o.currency) throw new ProblemError('bad_request', '商品價格未知（沒有幣別）時不能填運費');
    try { shipping = parseDecimalToMinor(s, o.currency); } catch { throw new ProblemError('bad_request', '運費不是有效金額'); }
    if (shipping < 0n) throw new ProblemError('bad_request', '運費不能是負數');
  }
  const url = (f.evidenceUrl ?? '').trim() || null;
  if (url && (!/^https:\/\/[^\s/@]+\/?[^\s]*$/.test(url) || url.length > 500)) throw new ProblemError('bad_request', '證據連結只接受 https 網址，且不能含帳號密碼');
  const date = (v: string | null, what: string) => {
    const t = (v ?? '').trim();
    if (!t) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(new Date(`${t}T00:00:00Z`).getTime())) throw new ProblemError('bad_request', `${what}要是 YYYY-MM-DD`);
    return t;
  };
  const checked = date(f.checkedAt, '查核日期'), until = date(f.validUntil, '有效期限');
  if ((checked || until) && !url) throw new ProblemError('bad_request', '填查核日期或有效期限時，要附上證據連結');
  if (checked && until && until < checked) throw new ProblemError('bad_request', '有效期限不能早於查核日期');
  if (o.synthetic && url) throw new ProblemError('rule_violation', '合成測試資料不能附佣金證據');
  await q.query(`update pr_offers set shipping_minor = $2, commission_evidence_url = $3, commission_checked_at = $4, commission_valid_until = $5 where id = $1`,
    [id, shipping === null ? null : shipping.toString(), url, checked, until]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'product_radar.offer_facts',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `pr_offers/${id}`]);
}
