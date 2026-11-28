import type { Queryable } from '@sr/db';

/**
 * T07 優惠探索 (SPEC §06): authorised promotions with source, period and region.
 * - Only `active` promotions inside [starts_at, ends_at) on a still-valid offer are listed ("過期下架").
 * - Savings are shown only when the source states them (was-price, amount or percent); never inferred.
 * - Ordering never depends on commission.
 */
export const DEAL_KINDS = { price_drop: '降價', coupon: '折價券', card_rebate: '刷卡回饋', bundle: '組合優惠', event: '活動' } as const;
export type DealKind = keyof typeof DEAL_KINDS;
export const DEAL_SORTS = { ending: '即將結束', saving: '省最多', newest: '最新上架' } as const;
export type DealSort = keyof typeof DEAL_SORTS;

export interface Deal {
  id: string; kind: DealKind; title: string; description: string; coupon_code: string | null; terms: string;
  starts_at: string; ends_at: string; observed_at: string; source: string;
  offer_id: string; merchant_name: string; provider: string; price_minor: string; currency: string;
  was_price_minor: string | null; discount_minor: string | null; discount_percent: string | null;
  /** stated saving in minor units, if the source gives one (was − price, or a fixed amount) */
  saving_minor: string | null;
  product_id: string; product_name: string; art: string; accent: string; category_slug: string; category_name: string;
}

export async function listDeals(q: Queryable, opts: { market: string; now?: Date; kind?: string; category?: string; sort?: string; limit?: number; upcoming?: boolean }): Promise<Deal[]> {
  const now = (opts.now ?? new Date()).toISOString();
  const params: unknown[] = [opts.market, now];
  const where = [`pr.status = 'active'`, `o.market_id = $1`, `o.valid_until > $2`, `p.status = 'published'`];
  where.push(opts.upcoming ? `pr.starts_at > $2` : `pr.starts_at <= $2 and pr.ends_at > $2`);
  if (opts.kind && opts.kind in DEAL_KINDS) { params.push(opts.kind); where.push(`pr.kind = $${params.length}`); }
  if (opts.category) { params.push(opts.category); where.push(`c.slug = $${params.length}`); }
  params.push(Math.min(opts.limit ?? 48, 100));
  // columns of the derived table "d"
  const order = opts.upcoming ? 'd.starts_at asc, d.id'
    : opts.sort === 'saving' ? 'd.saving_minor_n desc nulls last, d.pct_n desc nulls last, d.ends_at asc, d.id'
    : opts.sort === 'newest' ? 'd.starts_at desc, d.id' : 'd.ends_at asc, d.id';
  return (await q.query<Deal>(
    `select * from (
       select pr.id, pr.kind, pr.title, pr.description, pr.coupon_code, pr.terms, pr.starts_at, pr.ends_at, pr.observed_at, s.provider as source,
              o.id as offer_id, o.merchant_name, o.provider, o.price_minor::text as price_minor, o.currency,
              pr.was_price_minor::text as was_price_minor, pr.discount_minor::text as discount_minor, pr.discount_percent::text as discount_percent,
              (case when pr.was_price_minor is not null and pr.was_price_minor > o.price_minor then pr.was_price_minor - o.price_minor
                    when pr.discount_minor is not null then pr.discount_minor end) as saving_minor_n,
              pr.discount_percent as pct_n,
              p.id as product_id, p.name as product_name, p.art, p.accent, c.slug as category_slug, c.name as category_name
         from promotions pr join offers o on o.id = pr.offer_id join product_variants v on v.id = o.variant_id
         join products p on p.id = v.product_id join categories c on c.id = p.category_id join product_sources s on s.id = pr.source_id
        where ${where.join(' and ')}
     ) d
     order by ${order}
     limit $${params.length}`, params)).rows.map((r) => {
    const { saving_minor_n, pct_n: _p, ...rest } = r as Deal & { saving_minor_n: string | null; pct_n: unknown };
    return { ...rest, saving_minor: saving_minor_n === null ? null : String(saving_minor_n) };
  });
}
