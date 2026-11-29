import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';

/**
 * T04 基礎 AI 購物顧問 (SPEC §06): a shopper describes the need in plain words; we pick candidates from the
 * catalogue, sort them by fit and price, and say why — with the source of every number.
 *
 * Rule-based for now (mode `rules`, cost 0). A language model can later help *understand* the request, but the
 * picks, prices and specs always come from the database: nothing is invented (SPEC: 不虛構價格、規格或實測).
 * - A missing spec is "無法確認", never a pass. Unknown fees are listed, never added as 0.
 * - Never sorted by commission. Ties break on price, then name.
 * - The request text is not stored or logged.
 */
export const ADVISOR_RULE_VERSION = 'advisor-2026.11.0';
export const ADVISOR_MAX_PICKS = 5;
export const ADVISOR_MAX_TEXT = 300;

type Op = 'lte' | 'gte' | 'eq' | 'not';
interface Requirement { key: string; op: Op; value: number | string; label: string }
interface Need { key: string; label: string; words: readonly string[]; reqs: Partial<Record<string, Requirement[]>> }

/** Category words → category slug. Longer words first so 「電競筆電」 is a laptop, not a gaming accessory. */
const CATEGORY_WORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['laptops', ['筆記型電腦', '電競筆電', '筆電', 'laptop', 'notebook']],
  ['gpus', ['顯示卡', '顯卡', 'gpu']],
  ['audio', ['耳機', '耳罩', '藍牙耳機', 'earbuds', 'headphone']],
  ['cameras', ['相機', '攝影機', 'vlog', 'camera']],
  ['gaming', ['手把', '鍵盤', '搖桿', 'keyboard', 'controller']],
  ['kitchen', ['咖啡機', '咖啡', '廚房']],
  ['home', ['電子鍋', '家電', '居家']],
  ['outdoor', ['帳篷', '露營', '登山', '背包']],
  ['fitness', ['啞鈴', '健身']],
  ['beauty', ['保養', '美妝', '精華']],
  ['fashion', ['外套', '雨衣']],
  ['pets', ['寵物', '餵食器', '貓', '狗']],
];

/** Use-case words → spec requirements per category. Only specs we actually hold are used. */
const NEEDS: readonly Need[] = [
  { key: 'light', label: '輕巧好攜帶', words: ['輕薄', '輕巧', '輕便', '很輕', '通勤', '攜帶', '帶出門', '輕'],
    reqs: { laptops: [{ key: 'weight_kg', op: 'lte', value: 1.5, label: '重量 1.5 kg 以下' }],
      cameras: [{ key: 'weight_g', op: 'lte', value: 500, label: '機身 500 g 以下' }],
      outdoor: [{ key: 'weight_kg', op: 'lte', value: 2, label: '重量 2 kg 以下' }] } },
  { key: 'battery', label: '續航長', words: ['續航', '電池', '電力', '長效'],
    reqs: { laptops: [{ key: 'battery_wh', op: 'gte', value: 70, label: '電池 70 Wh 以上' }],
      audio: [{ key: 'battery_h', op: 'gte', value: 24, label: '續航 24 小時以上' }],
      gaming: [{ key: 'battery_h', op: 'gte', value: 20, label: '續航 20 小時以上' }] } },
  { key: 'gaming', label: '玩遊戲', words: ['遊戲', '電競', '打game', 'game', 'gaming', '3a'],
    reqs: { laptops: [{ key: 'refresh_hz', op: 'gte', value: 144, label: '螢幕更新率 144 Hz 以上' }, { key: 'gpu', op: 'not', value: '內顯', label: '有獨立顯示晶片' }],
      gpus: [{ key: 'vram_gb', op: 'gte', value: 12, label: '顯示記憶體 12 GB 以上' }] } },
  { key: 'creator', label: '剪片・修圖', words: ['剪片', '剪輯', '修圖', '創作', '影片', '設計', '後製'],
    reqs: { laptops: [{ key: 'ram_gb', op: 'gte', value: 32, label: '記憶體 32 GB 以上' }],
      gpus: [{ key: 'vram_gb', op: 'gte', value: 12, label: '顯示記憶體 12 GB 以上' }] } },
  { key: 'big_screen', label: '大螢幕', words: ['大螢幕', '大尺寸', '16吋', '16 吋', '15吋', '15 吋'],
    reqs: { laptops: [{ key: 'display_in', op: 'gte', value: 15.5, label: '螢幕 15.5 吋以上' }] } },
  { key: 'anc', label: '主動降噪', words: ['降噪', 'anc', '安靜'],
    reqs: { audio: [{ key: 'anc', op: 'eq', value: '有', label: '有主動降噪' }] } },
  { key: 'low_power', label: '低功耗', words: ['低功耗', '省電', '小電源'],
    reqs: { gpus: [{ key: 'tdp_w', op: 'lte', value: 200, label: '功耗 200 W 以下' }] } },
];

export interface AdvisorUnderstanding {
  category: { slug: string; name: string } | null;
  budget_max_minor: string | null;
  budget_min_minor: string | null;
  needs: Array<{ key: string; label: string }>;
  /** Requirements of the needs that apply to the chosen category. */
  requirements: string[];
  /** Needs that were understood but have no spec in this category we can check. */
  unchecked_needs: string[];
}

export interface AdvisorPick {
  product_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string;
  price_minor: string; currency: string; merchant_name: string;
  /** Price + every known fee. Not the full cost when `unknown_fees` is non-empty. */
  known_total_minor: string;
  unknown_fees: string[];
  matched: string[];
  /** Requirement whose spec the source did not provide (無法確認). */
  unverified: string[];
  /** Only when results were relaxed. */
  unmet: string[];
  over_budget: boolean;
  reasons: string[];
  sources: Array<{ what: string; provider: string; as_of: string }>;
}

export interface AdvisorResult {
  understood: AdvisorUnderstanding;
  picks: AdvisorPick[];
  notes: string[];
  /** Empty when the request is clear enough to answer. */
  clarify: string[];
  relaxed: boolean;
  mode: 'rules';
  cost_minor: '0';
  rule_version: string;
  ranking_basis: string;
}

const RANKING_BASIS = '依需求符合程度、預算內與否、價格排序；不考慮佣金或合作關係。';

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[，、。！？；：,.!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Reads amounts like 「3萬」「25000元」「2.5w」「30k」「三萬」 (whole 萬 only for Chinese numerals). */
const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const AMOUNT = /(\d+(?:\.\d+)?|[一二兩三四五六七八九十])\s*(萬|w|k|千)?\s*(?:元|塊|台幣|twd|nt)?/g;

function amountOf(num: string, unit: string | undefined): number | null {
  const n = CN_DIGIT[num] ?? Number(num);
  if (!Number.isFinite(n)) return null;
  const mult = unit === '萬' || unit === 'w' ? 10_000 : unit === 'k' || unit === '千' ? 1_000 : 1;
  if (!(num in CN_DIGIT) && mult === 1 && n < 100) return null; // 「16 吋」「32gb」 are not money
  const v = Math.round(n * mult);
  return v >= 100 && v <= 10_000_000 ? v : null;
}

/** Budget in whole currency units. Range 「2萬到3萬」/「2-3萬」, ceiling 「3萬以內」, target 「3萬左右」. */
export function parseBudget(text: string): { min: number | null; max: number | null } {
  const t = normalize(text.normalize('NFKC').replace(/(\d)\s*,\s*(\d{3})/g, '$1$2'))
    .replace(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*(萬|w|k|千)/g, '$1$3到$2$3') // 「2-3萬」 = 2萬到3萬
    .replace(/(\d+)\s*萬\s*(\d)(?![\d萬千kw.])/g, (_m, w: string, k: string) => `${Number(w) * 10 + Number(k)}千`); // 「3萬5」 = 35,000
  const found: Array<{ v: number; end: number }> = [];
  for (const m of t.matchAll(AMOUNT)) {
    if (/[a-z]/.test(t[m.index + m[0].length] ?? '') && !m[2]) continue; // e.g. 「32gb」「165hz」
    if (/^\s*(吋|寸|gb|g|hz|wh|w|mm|kg|小時|h|bar|ml|l|mp)/.test(t.slice(m.index + m[0].length)) && !m[2]) continue;
    const v = amountOf(m[1]!, m[2]);
    if (v !== null) found.push({ v, end: m.index + m[0].length });
  }
  if (found.length === 0) return { min: null, max: null };
  if (found.length >= 2 && /到|至/.test(t.slice(found[0]!.end, found[0]!.end + 3))) {
    const [a, b] = [found[0]!.v, found[1]!.v];
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const first = found[0]!;
  const after = t.slice(first.end, first.end + 4);
  if (/左右|上下|附近/.test(after)) return { min: Math.round(first.v * 0.8), max: Math.round(first.v * 1.1) };
  if (/以上|起跳/.test(after)) return { min: first.v, max: null };
  return { min: null, max: first.v };
}

export function understand(text: string): { category: string | null; budget: { min: number | null; max: number | null }; needs: Need[] } {
  const t = normalize(text);
  let category: string | null = null;
  let best = -1;
  for (const [slug, words] of CATEGORY_WORDS) {
    for (const w of words) {
      const i = t.indexOf(w);
      if (i >= 0 && (best < 0 || w.length > best)) { category = slug; best = w.length; }
    }
  }
  const needs = NEEDS.filter((n) => n.words.some((w) => t.includes(w)));
  return { category, budget: parseBudget(text), needs };
}

function check(r: Requirement, v: unknown): 'met' | 'unmet' | 'unknown' {
  if (v === null || v === undefined || v === '') return 'unknown';
  if (r.op === 'eq') return String(v) === String(r.value) ? 'met' : 'unmet';
  if (r.op === 'not') return String(v) === String(r.value) ? 'unmet' : 'met';
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 'unknown';
  return (r.op === 'lte' ? n <= Number(r.value) : n >= Number(r.value)) ? 'met' : 'unmet';
}

const fmtDate = (iso: string) => new Date(iso).toISOString().slice(0, 10);

export async function advise(q: Queryable, input: { text: string; market: string; now?: Date }): Promise<AdvisorResult> {
  const text = input.text.trim();
  if (text.length < 2) throw new ProblemError('bad_request', '請描述你想買什麼');
  if (text.length > ADVISOR_MAX_TEXT) throw new ProblemError('bad_request', `需求描述最多 ${ADVISOR_MAX_TEXT} 字`);
  const now = (input.now ?? new Date()).toISOString();
  const u = understand(text);

  const cats = (await q.query<{ slug: string; name: string }>(`select slug, name from categories`)).rows;
  const cat = u.category ? cats.find((c) => c.slug === u.category) ?? null : null;
  const reqs = cat ? u.needs.flatMap((n) => n.reqs[cat.slug] ?? []) : [];
  const unchecked = cat ? u.needs.filter((n) => !(n.reqs[cat.slug]?.length)).map((n) => n.label) : [];
  const minMinor = u.budget.min !== null ? BigInt(u.budget.min) * 100n : null;
  const maxMinor = u.budget.max !== null ? BigInt(u.budget.max) * 100n : null;

  const understood: AdvisorUnderstanding = {
    category: cat, budget_min_minor: minMinor?.toString() ?? null, budget_max_minor: maxMinor?.toString() ?? null,
    needs: u.needs.map((n) => ({ key: n.key, label: n.label })), requirements: reqs.map((r) => r.label), unchecked_needs: unchecked,
  };
  const base = { understood, mode: 'rules' as const, cost_minor: '0' as const, rule_version: ADVISOR_RULE_VERSION, ranking_basis: RANKING_BASIS };

  if (!cat) {
    return { ...base, picks: [], relaxed: false, notes: [],
      clarify: ['想找哪一類商品？例如：筆電、耳機、相機、顯示卡、咖啡機、帳篷。', '可以再加上預算與用途，例如「3 萬以內、通勤用的輕薄筆電」。'] };
  }

  // cheapest valid offer per variant in this market
  const rows = (await q.query<{
    product_id: string; variant_id: string; name: string; variant_label: string; art: string; accent: string; category_name: string;
    offer_id: string; price_minor: string; currency: string; merchant_name: string; observed_at: string; offer_source: string;
  }>(
    `select distinct on (v.id) p.id as product_id, v.id as variant_id, p.name, v.label as variant_label, p.art, p.accent, c.name as category_name,
            o.id as offer_id, o.price_minor::text as price_minor, o.currency, o.merchant_name, o.observed_at, s.provider as offer_source
       from products p join categories c on c.id = p.category_id join product_variants v on v.product_id = p.id
       join offers o on o.variant_id = v.id join product_sources s on s.id = o.source_id
      where p.status = 'published' and c.slug = $1 and o.market_id = $2 and o.valid_until > $3
      order by v.id, o.price_minor, o.id`, [cat.slug, input.market, now])).rows;

  const variantIds = rows.map((r) => r.variant_id);
  const specs = (await q.query<{ variant_id: string; key: string; value: unknown; provider: string; fetched_at: string }>(
    `select ps.variant_id, d.key, ps.value_json as value, s.provider, s.fetched_at
       from product_specs ps join spec_definitions d on d.id = ps.spec_id join product_sources s on s.id = ps.source_id
      where ps.variant_id = any($1::uuid[])`, [variantIds])).rows;
  const fees = (await q.query<{ offer_id: string; kind: string; label: string; amount_minor: string | null; currency: string }>(
    `select offer_id, kind, label, amount_minor::text as amount_minor, currency from offer_cost_components where offer_id = any($1::uuid[])`,
    [rows.map((r) => r.offer_id)])).rows;

  const evaluate = (r: (typeof rows)[number]) => {
    const mine = specs.filter((s) => s.variant_id === r.variant_id);
    const matched: string[] = [], unverified: string[] = [], unmet: string[] = [];
    for (const req of reqs) {
      const got = check(req, mine.find((s) => s.key === req.key)?.value);
      (got === 'met' ? matched : got === 'unmet' ? unmet : unverified).push(req.label);
    }
    let total = BigInt(r.price_minor);
    const unknownFees: string[] = [];
    const myFees = fees.filter((f) => f.offer_id === r.offer_id);
    for (const f of myFees) {
      if (f.amount_minor === null || f.currency !== r.currency) unknownFees.push(f.label);
      else total += BigInt(f.amount_minor);
    }
    for (const [kind, label] of [['shipping', '運費'], ['tax', '稅費']] as const) if (!myFees.some((f) => f.kind === kind)) unknownFees.push(label);
    const overBudget = maxMinor !== null && total > maxMinor;
    const underMin = minMinor !== null && BigInt(r.price_minor) < minMinor;
    const specSrc = mine.find((s) => reqs.some((x) => x.key === s.key)) ?? mine[0];
    const sources: AdvisorPick['sources'] = [{ what: `價格（${r.merchant_name}）`, provider: r.offer_source, as_of: fmtDate(r.observed_at) }];
    if (specSrc) sources.push({ what: '規格', provider: specSrc.provider, as_of: fmtDate(specSrc.fetched_at) });
    return { r, matched, unverified, unmet, total, unknownFees, overBudget, underMin, sources };
  };

  const all = rows.map(evaluate);
  // one pick per product: its best-fitting, then cheapest variant
  const rank = (a: ReturnType<typeof evaluate>, b: ReturnType<typeof evaluate>) =>
    (a.unmet.length - b.unmet.length) || (Number(a.overBudget) - Number(b.overBudget)) || (b.matched.length - a.matched.length)
    || (a.unverified.length - b.unverified.length) || (a.total < b.total ? -1 : a.total > b.total ? 1 : 0) || a.r.name.localeCompare(b.r.name, 'zh-Hant');
  const perProduct = new Map<string, ReturnType<typeof evaluate>>();
  for (const e of [...all].sort(rank)) if (!perProduct.has(e.r.product_id)) perProduct.set(e.r.product_id, e);
  const candidates = [...perProduct.values()].sort(rank);

  const strict = candidates.filter((e) => e.unmet.length === 0 && !e.overBudget && !e.underMin);
  const relaxed = strict.length < 2 && candidates.length > strict.length;
  const chosen = (relaxed ? candidates : strict).slice(0, ADVISOR_MAX_PICKS);

  const notes: string[] = [];
  if (rows.length === 0) notes.push(`目前沒有「${cat.name}」在這個市場的有效報價。`);
  if (relaxed && candidates.length) notes.push(strict.length === 0 ? '沒有完全符合條件的商品，以下列出最接近的選項，並標出不符合的地方。' : '完全符合的選項不多，也列出接近的選項並標出差異。');
  if (unchecked.length) notes.push(`「${unchecked.join('、')}」在${cat.name}類別沒有可以核對的規格，這次沒有列入判斷。`);
  if (chosen.some((e) => e.unknownFees.length)) notes.push('部分費用來源沒有提供，標示為未知；實際總成本可能更高。');
  if (maxMinor === null) notes.push('沒有說預算，依需求符合程度與價格由低到高排序。');

  const picks: AdvisorPick[] = chosen.map((e) => {
    const reasons: string[] = [];
    if (maxMinor !== null) reasons.push(e.overBudget ? '已知總成本超出預算' : e.unknownFees.length ? '已知總成本在預算內（尚有未知費用）' : '總成本在預算內');
    if (!reqs.length && maxMinor === null) reasons.push('此類別中價格較低的選項');
    return {
      product_id: e.r.product_id, name: e.r.name, variant_label: e.r.variant_label, art: e.r.art, accent: e.r.accent, category_name: e.r.category_name,
      price_minor: e.r.price_minor, currency: e.r.currency, merchant_name: e.r.merchant_name,
      known_total_minor: e.total.toString(), unknown_fees: e.unknownFees,
      matched: e.matched, unverified: e.unverified, unmet: relaxed ? e.unmet : [], over_budget: e.overBudget,
      reasons, sources: e.sources,
    };
  });
  return { ...base, picks, notes, clarify: [], relaxed };
}
