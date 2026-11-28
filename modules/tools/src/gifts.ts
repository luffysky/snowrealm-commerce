import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';

/**
 * T05 送禮推薦 (SPEC §06): occasion + interests + budget → ranked ideas with reasons.
 * Anonymous: no recipient name, birthday or other personal data is asked for or stored.
 * Deterministic and explainable (not an LLM); never ranked by commission.
 */
export const GIFT_RULE_VERSION = 'gifts-2026.11.0';

export const OCCASIONS = {
  birthday: { label: '生日', categories: null as string[] | null },
  graduation: { label: '畢業', categories: ['laptops', 'cameras', 'audio', 'gaming'] },
  housewarming: { label: '搬家・入厝', categories: ['home', 'kitchen', 'pets'] },
  thanks: { label: '感謝・送長輩', categories: ['kitchen', 'home', 'beauty', 'fitness'] },
  holiday: { label: '節日・聖誕', categories: null as string[] | null },
  exchange: { label: '交換禮物', categories: null as string[] | null },
} as const;
export type Occasion = keyof typeof OCCASIONS;

export const INTERESTS = {
  tech: { label: '3C 科技', categories: ['laptops', 'audio', 'gpus', 'cpus', 'storage'] },
  photo: { label: '攝影・影像', categories: ['cameras'] },
  gaming: { label: '遊戲・電競', categories: ['gaming', 'gpus'] },
  music: { label: '音樂・耳機', categories: ['audio'] },
  outdoor: { label: '戶外・旅行', categories: ['outdoor', 'fashion'] },
  coffee: { label: '咖啡・料理', categories: ['kitchen'] },
  home: { label: '居家佈置', categories: ['home'] },
  fitness: { label: '運動健身', categories: ['fitness'] },
  beauty: { label: '美妝保養', categories: ['beauty'] },
  pets: { label: '毛小孩', categories: ['pets'] },
} as const;
export type Interest = keyof typeof INTERESTS;

/** PC parts are not good surprise gifts (compatibility); keep them out unless asked by interest. */
const NOT_GIFTABLE = new Set(['motherboards', 'psus', 'cases', 'coolers', 'memory']);

export interface GiftIdea {
  product_id: string; name: string; art: string; accent: string; category_name: string;
  price_minor: string; currency: string; merchant_name: string; score: number; reasons: string[]; has_deal: boolean;
}

export async function suggestGifts(q: Queryable, input: { occasion: Occasion; interests: Interest[]; budget_min_minor: bigint; budget_max_minor: bigint; market: string; now?: Date }):
  Promise<{ ideas: GiftIdea[]; relaxed: boolean; rule_version: string }> {
  if (!(input.occasion in OCCASIONS)) throw new ProblemError('bad_request', 'unknown occasion');
  if (input.budget_max_minor <= 0n || input.budget_min_minor < 0n || input.budget_min_minor > input.budget_max_minor) throw new ProblemError('bad_request', '預算範圍不正確');
  const interests = [...new Set(input.interests)].filter((i) => i in INTERESTS).slice(0, 5);
  const now = (input.now ?? new Date()).toISOString();

  const rows = (await q.query<{ product_id: string; name: string; art: string; accent: string; category: string; category_name: string; tags: string[];
    price_minor: string; currency: string; merchant_name: string; has_deal: boolean }>(
    `select distinct on (p.id) p.id as product_id, p.name, p.art, p.accent, c.slug as category, c.name as category_name, p.tags,
            o.price_minor::text as price_minor, o.currency, o.merchant_name,
            exists (select 1 from promotions pr where pr.offer_id = o.id and pr.status = 'active' and pr.starts_at <= $2 and pr.ends_at > $2) as has_deal
       from products p join categories c on c.id = p.category_id join product_variants v on v.product_id = p.id
       join offers o on o.variant_id = v.id
      where p.status = 'published' and o.market_id = $1 and o.valid_until > $2
      order by p.id, o.price_minor`, [input.market, now])).rows;

  const interestCats = new Set(interests.flatMap((i) => INTERESTS[i].categories as readonly string[]));
  const occ = OCCASIONS[input.occasion];
  const occCats = occ.categories ? new Set(occ.categories) : null;
  const target = input.budget_max_minor * 7n / 10n; // aim around 70% of the max: room for wrapping & shipping

  const scoreRow = (r: (typeof rows)[number], relax: boolean) => {
    const price = BigInt(r.price_minor);
    const inBudget = price >= input.budget_min_minor && price <= input.budget_max_minor;
    if (!inBudget && !relax) return null;
    if (NOT_GIFTABLE.has(r.category) && !interestCats.has(r.category)) return null;
    if (input.occasion === 'exchange' && price > input.budget_max_minor) return null;
    const reasons: string[] = [];
    let score = 0;
    if (interestCats.has(r.category)) { score += 50; reasons.push(`符合興趣：${interests.filter((i) => (INTERESTS[i].categories as readonly string[]).includes(r.category)).map((i) => INTERESTS[i].label).join('、')}`); }
    if (occCats?.has(r.category)) { score += 25; reasons.push(`適合${occ.label}`); }
    if (inBudget) {
      const diff = price > target ? price - target : target - price;
      const closeness = Number((100n * diff) / (input.budget_max_minor || 1n));
      score += Math.max(0, 20 - Math.floor(closeness / 3));
      reasons.push('在預算內');
    } else reasons.push(price > input.budget_max_minor ? '略超出預算' : '低於預算下限');
    if (r.tags.includes('editor_pick')) { score += 5; reasons.push('編輯推薦'); }
    if (r.has_deal) { score += 5; reasons.push('目前有優惠活動'); }
    if (!interests.length && !occCats) score += 10;
    return { product_id: r.product_id, name: r.name, art: r.art, accent: r.accent, category_name: r.category_name, price_minor: r.price_minor,
      currency: r.currency, merchant_name: r.merchant_name, score, reasons, has_deal: r.has_deal };
  };

  // interest matches score highest; other in-budget ideas fill the remaining places
  const rank = (relax: boolean) => rows.map((r) => scoreRow(r, relax)).filter((x): x is GiftIdea => !!x)
    .sort((a, b) => b.score - a.score || (BigInt(a.price_minor) < BigInt(b.price_minor) ? -1 : 1));
  let ideas = rank(false).slice(0, 9);
  let relaxed = false;
  if (ideas.length < 3) { relaxed = true; ideas = rank(true).slice(0, 9); }
  return { ideas, relaxed, rule_version: GIFT_RULE_VERSION };
}
