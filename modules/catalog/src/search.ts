import type { Queryable } from '@sr/db';

/**
 * Catalog search with facets (P1: Postgres-only search; dedicated search engine is a later ADR).
 * "recommended" order = editorial picks first, then newest. It is never ordered by commission (SPEC §06).
 */
export const SORTS = {
  recommended: '推薦排序',
  price_asc: '價格：低到高',
  price_desc: '價格：高到低',
  newest: '最新上市',
} as const;
export type SortKey = keyof typeof SORTS;

export interface SearchFilters {
  market: string;
  q?: string;
  category?: string;
  brands?: string[];
  tag?: string;
  ids?: string[];
  minMinor?: bigint;
  maxMinor?: bigint;
  sort?: SortKey;
  page?: number;
  perPage?: number;
}

export interface SearchItem {
  id: string; variant_id: string; name: string; model: string; summary: string | null; art: string; accent: string; tags: string[];
  brand: string; brand_slug: string; category_slug: string; category_name: string; released_at: string | null;
  best_price_minor: string | null; currency: string | null; offer_count: number;
  offers: Array<{ id: string; merchant_name: string; provider: string; price_minor: string; currency: string }>;
  specs: Array<{ label: string; unit: string | null; value: unknown }>;
}

export interface SearchResult {
  items: SearchItem[];
  total: number;
  page: number;
  pages: number;
  facets: {
    categories: Array<{ slug: string; name: string; count: number }>;
    brands: Array<{ slug: string; name: string; count: number }>;
    tags: Array<{ tag: string; count: number }>;
  };
}

type Dim = 'category' | 'brand' | 'tag';

function where(f: SearchFilters, params: unknown[], skip?: Dim): string {
  const w = [`p.status = 'published'`];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.q) {
    const like = add(`%${f.q.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
    w.push(`(p.name ilike ${like} or p.model ilike ${like} or b.name ilike ${like} or c.name ilike ${like} or coalesce(p.summary,'') ilike ${like})`);
  }
  if (f.category && skip !== 'category') w.push(`c.slug = ${add(f.category)}`);
  if (f.brands?.length && skip !== 'brand') w.push(`b.slug = any(${add(f.brands)}::text[])`);
  if (f.tag && skip !== 'tag') w.push(`${add(f.tag)} = any(p.tags)`);
  if (f.ids) w.push(`p.id = any(${add(f.ids)}::uuid[])`);
  if (f.minMinor !== undefined) w.push(`best.best_price >= ${add(f.minMinor.toString())}::bigint`);
  if (f.maxMinor !== undefined) w.push(`best.best_price <= ${add(f.maxMinor.toString())}::bigint`);
  return w.join(' and ');
}

const FROM = (marketParam: string) => `
  from products p
  join brands b on b.id = p.brand_id
  join categories c on c.id = p.category_id
  left join (
    select v.product_id, min(o.price_minor) as best_price, count(*)::int as offer_count, min(o.currency) as currency
      from offers o join product_variants v on v.id = o.variant_id
     where o.market_id = ${marketParam} and o.valid_until > now()
     group by v.product_id
  ) best on best.product_id = p.id`;

const ORDER: Record<SortKey, string> = {
  recommended: `('editor_pick' = any(p.tags)) desc, p.released_at desc nulls last, p.name`,
  price_asc: `best.best_price asc nulls last, p.name`,
  price_desc: `best.best_price desc nulls last, p.name`,
  newest: `p.released_at desc nulls last, p.name`,
};

export async function searchCatalog(q: Queryable, f: SearchFilters): Promise<SearchResult> {
  const perPage = Math.min(Math.max(f.perPage ?? 12, 1), 48);
  const sort: SortKey = f.sort && f.sort in ORDER ? f.sort : 'recommended';

  const cp: unknown[] = [f.market];
  const cw = where(f, cp);
  const total = (await q.query<{ n: number }>(`select count(*)::int as n ${FROM('$1')} where ${cw}`, cp)).rows[0]?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(Math.max(f.page ?? 1, 1), pages);

  const ip: unknown[] = [f.market];
  const iw = where(f, ip);
  ip.push(perPage, (page - 1) * perPage);
  const items = (await q.query<SearchItem>(
    `select p.id, (select v.id from product_variants v where v.product_id = p.id order by v.sku limit 1) as variant_id,
            p.name, p.model, p.summary, p.art, p.accent, p.tags, p.released_at::text as released_at,
            b.name as brand, b.slug as brand_slug, c.slug as category_slug, c.name as category_name,
            best.best_price::text as best_price_minor, best.currency, coalesce(best.offer_count, 0) as offer_count,
            (select coalesce(json_agg(x order by x.p), '[]'::json) from (
               select o.id, o.merchant_name, o.provider, o.price_minor::text as price_minor, o.currency, o.price_minor as p
                 from offers o join product_variants v on v.id = o.variant_id
                where v.product_id = p.id and o.market_id = $1 and o.valid_until > now()
                order by o.price_minor limit 4) x) as offers,
            (select coalesce(json_agg(s order by s.sort), '[]'::json) from (
               select d.label, d.canonical_unit as unit, ps.value_json as value, d.sort
                 from product_specs ps join spec_definitions d on d.id = ps.spec_id
                where ps.variant_id = (select v.id from product_variants v where v.product_id = p.id order by v.sku limit 1)
                order by d.sort limit 4) s) as specs
       ${FROM('$1')} where ${iw}
      order by ${ORDER[sort]}
      limit $${ip.length - 1} offset $${ip.length}`, ip)).rows;

  const facet = async (dim: Dim, select: string, group: string) => {
    const p: unknown[] = [f.market];
    const w = where(f, p, dim);
    return (await q.query(`select ${select} ${FROM('$1')} where ${w} group by ${group} order by count(*) desc, 1`, p)).rows;
  };
  const categories = await facet('category', `c.slug, c.name, count(*)::int as count`, 'c.slug, c.name') as SearchResult['facets']['categories'];
  const brands = await facet('brand', `b.slug, b.name, count(*)::int as count`, 'b.slug, b.name') as SearchResult['facets']['brands'];
  const tp: unknown[] = [f.market];
  const tw = where(f, tp, 'tag');
  const tags = (await q.query<{ tag: string; count: number }>(
    `select t.tag, count(*)::int as count ${FROM('$1')} cross join lateral unnest(p.tags) as t(tag)
      where ${tw} group by t.tag order by count(*) desc, 1`, tp)).rows;

  return {
    items: items.map((i) => ({ ...i, offers: i.offers.map(({ p: _p, ...o }: SearchItem['offers'][number] & { p?: unknown }) => o) })),
    total, page, pages,
    facets: { categories, brands, tags },
  };
}

/** Same-category products, cheapest first; excludes the current product. */
export async function relatedProducts(q: Queryable, productId: string, market: string, limit = 5): Promise<SearchItem[]> {
  const cat = (await q.query<{ slug: string }>(
    `select c.slug from products p join categories c on c.id = p.category_id where p.id = $1`, [productId])).rows[0];
  if (!cat) return [];
  const r = await searchCatalog(q, { market, category: cat.slug, perPage: limit + 1, sort: 'recommended' });
  return r.items.filter((i) => i.id !== productId).slice(0, limit);
}
