import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';

export interface Market {
  id: string; name: string; default_locale: string; currency: string; timezone: string;
  status: 'active' | 'pilot' | 'pending_review' | 'disabled'; policy_version: string;
  flags: Record<string, boolean>;
}

export async function listMarkets(q: Queryable): Promise<Market[]> {
  const { rows } = await q.query<Market>(
    `select id, name, default_locale, currency, timezone, status, policy_version, flags from markets order by status = 'active' desc, id`);
  return rows;
}

/** Commerce features fail closed for any market that is not active/pilot (SPEC D04, §24). */
export async function requireOpenMarket(q: Queryable, marketId: string): Promise<Market> {
  const { rows } = await q.query<Market>(
    `select id, name, default_locale, currency, timezone, status, policy_version, flags from markets where id = $1`, [marketId]);
  const m = rows[0];
  if (!m) throw new ProblemError('not_found', `unknown market ${marketId}`);
  if (m.status !== 'active' && m.status !== 'pilot') {
    throw new ProblemError('rule_violation', `market ${marketId} is ${m.status}; commerce features are disabled until approved`);
  }
  return m;
}

export interface ProductCard {
  id: string; name: string; model: string; summary: string | null;
  brand: string; category_slug: string; category_name: string;
  variant_count: number;
  best_offer: { offer_id: string; price_minor: string; currency: string; merchant_name: string; observed_at: string } | null;
}

interface Cursor { n: string; id: string }
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
function decodeCursor(s: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Cursor;
    if (typeof c.n !== 'string' || typeof c.id !== 'string') throw new Error();
    return c;
  } catch {
    throw new ProblemError('bad_request', 'invalid cursor');
  }
}

export async function listProducts(
  q: Queryable,
  opts: { q?: string; category?: string; market: string; cursor?: string; limit: number },
): Promise<{ items: ProductCard[]; next_cursor: string | null }> {
  const params: unknown[] = [opts.market];
  const where: string[] = [`p.status = 'published'`];
  if (opts.q) { params.push(`%${opts.q.replace(/[\\%_]/g, (c) => '\\' + c)}%`); where.push(`(p.name ilike $${params.length} or p.model ilike $${params.length} or b.name ilike $${params.length})`); }
  if (opts.category) { params.push(opts.category); where.push(`c.slug = $${params.length}`); }
  if (opts.cursor) {
    const c = decodeCursor(opts.cursor);
    params.push(c.n, c.id);
    where.push(`(p.name, p.id) > ($${params.length - 1}, $${params.length}::uuid)`);
  }
  params.push(opts.limit + 1);
  const { rows } = await q.query<ProductCard & { best: ProductCard['best_offer'] }>(
    `select p.id, p.name, p.model, p.summary, b.name as brand, c.slug as category_slug, c.name as category_name,
            (select count(*)::int from product_variants v where v.product_id = p.id) as variant_count,
            (select json_build_object('offer_id', o.id, 'price_minor', o.price_minor::text, 'currency', o.currency,
                                      'merchant_name', o.merchant_name, 'observed_at', o.observed_at)
               from offers o join product_variants v on v.id = o.variant_id
              where v.product_id = p.id and o.market_id = $1 and o.valid_until > now()
              order by o.price_minor asc limit 1) as best
       from products p join brands b on b.id = p.brand_id join categories c on c.id = p.category_id
      where ${where.join(' and ')}
      order by p.name, p.id
      limit $${params.length}`,
    params,
  );
  const page = rows.slice(0, opts.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(({ best, ...r }) => ({ ...r, best_offer: best ?? null })),
    next_cursor: rows.length > opts.limit && last ? encodeCursor({ n: last.name, id: last.id }) : null,
  };
}

export interface ProductDetail {
  id: string; name: string; model: string; summary: string | null; pros: string[]; cons: string[];
  brand: string; category: { slug: string; name: string };
  art: string; accent: string; tags: string[]; highlights: Array<{ icon: string; label: string; value: string }>;
  source: { provider: string; license: string; fetched_at: string } | null;
  variants: Array<{
    id: string; sku: string; label: string;
    specs: Array<{ key: string; label: string; unit: string | null; value: unknown; source: string; verified_at: string | null }>;
    offers: Array<{ id: string; provider: string; merchant_name: string; price_minor: string; currency: string;
      availability: string; observed_at: string; valid_until: string; source_license: string;
      delivery_note: string | null; promo_note: string | null }>;
  }>;
  expired_offer_count: number;
}

export async function getProduct(q: Queryable, id: string, market: string): Promise<ProductDetail> {
  const { rows } = await q.query<Omit<ProductDetail, 'variants' | 'expired_offer_count' | 'category'> & { cat_slug: string; cat_name: string }>(
    `select p.id, p.name, p.model, p.summary, p.pros, p.cons, p.art, p.accent, p.tags, p.highlights, b.name as brand, c.slug as cat_slug, c.name as cat_name,
            case when s.id is null then null else json_build_object('provider', s.provider, 'license', s.license, 'fetched_at', s.fetched_at) end as source
       from products p join brands b on b.id = p.brand_id join categories c on c.id = p.category_id
       left join product_sources s on s.id = p.source_ref
      where p.id = $1 and p.status = 'published'`, [id]);
  const p = rows[0];
  if (!p) throw new ProblemError('not_found', 'product not found');

  const variants = (await q.query<{ id: string; sku: string; label: string }>(
    `select id, sku, label from product_variants where product_id = $1 order by sku`, [id])).rows;
  const specs = (await q.query<{ variant_id: string; key: string; label: string; unit: string | null; value: unknown; source: string; verified_at: string | null }>(
    `select ps.variant_id, d.key, d.label, d.canonical_unit as unit, ps.value_json as value, s.provider as source, ps.verified_at
       from product_specs ps join spec_definitions d on d.id = ps.spec_id join product_sources s on s.id = ps.source_id
       join product_variants v on v.id = ps.variant_id
      where v.product_id = $1 order by d.sort`, [id])).rows;
  const offers = (await q.query<ProductDetail['variants'][number]['offers'][number] & { variant_id: string; expired: boolean }>(
    `select o.id, o.variant_id, o.provider, o.merchant_name, o.price_minor::text as price_minor, o.currency, o.availability,
            o.observed_at, o.valid_until, s.license as source_license, o.delivery_note, o.promo_note, o.valid_until <= now() as expired
       from offers o join product_variants v on v.id = o.variant_id join product_sources s on s.id = o.source_id
      where v.product_id = $1 and o.market_id = $2 order by o.price_minor`, [id, market])).rows;

  return {
    id: p.id, name: p.name, model: p.model, summary: p.summary, pros: p.pros, cons: p.cons, brand: p.brand,
    art: p.art, accent: p.accent, tags: p.tags, highlights: p.highlights,
    category: { slug: p.cat_slug, name: p.cat_name }, source: p.source,
    variants: variants.map((v) => ({
      ...v,
      specs: specs.filter((s) => s.variant_id === v.id).map(({ variant_id: _v, ...s }) => s),
      offers: offers.filter((o) => o.variant_id === v.id && !o.expired).map(({ variant_id: _v, expired: _e, ...o }) => o),
    })),
    expired_offer_count: offers.filter((o) => o.expired).length,
  };
}

export async function listCategories(q: Queryable) {
  return (await q.query<{ slug: string; name: string; icon: string; product_count: number }>(
    `select c.slug, c.name, c.icon, count(p.id)::int as product_count from categories c
       left join products p on p.category_id = c.id and p.status = 'published'
      group by c.slug, c.name, c.icon, c.sort order by c.sort, c.name`)).rows;
}

/** Official-tenant buy links for offers. Destinations never leave the DB until a click is recorded. */
export async function publicLinksForOffers(q: Queryable, tenantSlug: string, offerIds: string[]): Promise<Map<string, string>> {
  if (!offerIds.length) return new Map();
  const { rows } = await q.query<{ offer_id: string; link_id: string }>(
    `select offer_id, link_id from public_links_for_offers($1, $2::uuid[])`, [tenantSlug, offerIds]);
  return new Map(rows.map((r) => [r.offer_id, r.link_id]));
}

export async function clickRanking(q: Queryable, market: string, days = 30, limit = 10) {
  return (await q.query<{ variant_id: string; clicks: string; product_id: string; name: string; label: string }>(
    `select r.variant_id, r.clicks::text, p.id as product_id, p.name, v.label
       from public_click_ranking($1, $2, $3) r
       join product_variants v on v.id = r.variant_id join products p on p.id = v.product_id
      order by r.clicks desc`, [market, days, limit])).rows;
}

export { searchCatalog, relatedProducts, SORTS, type SortKey, type SearchItem, type SearchResult, type SearchFilters } from './search.ts';
export * from './evidence.ts';
