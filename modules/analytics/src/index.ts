import type { Queryable } from '@sr/db';

/**
 * Affiliate metrics for the current tenant (SPEC §11 指標契約).
 * Clicks (our events) and conversions/commission (provider report) are kept separate and never summed together.
 * Money is reported per currency; nothing is converted.
 */
export interface AffiliateSummary {
  clicks: number;
  impressions: null; // not tracked yet → CTR is unknown, not zero
  by_currency: Array<{
    currency: string;
    matched_conversions: number;
    unknown_conversions: number;
    confirmed_commission_minor: string;   // matched + unknown, confirmed, before adjustments
    adjustments_minor: string;            // 退佣 / reversals (negative)
    net_confirmed_commission_minor: string;
    pending_commission_minor: string;
    matched_net_confirmed_minor: string;  // numerator of EPC
    epc_minor: string | null;             // matched net confirmed commission / clicks (integer minor units, floor)
    unknown_net_confirmed_minor: string;
  }>;
  by_link: Array<{ link_id: string; product: string; variant: string; merchant: string; clicks: number; matched_conversions: number }>;
}

export async function affiliateSummary(q: Queryable, period?: { from: string; to: string }): Promise<AffiliateSummary> {
  const p = period ?? { from: '1970-01-01T00:00:00Z', to: '9999-12-31T00:00:00Z' };
  // raw events (recent) + daily rollups of raw events that the retention job already purged (SPEC §19)
  const clicks = Number((await q.query<{ n: number }>(
    `select (select count(*) from events where type = 'outbound.click.v1' and occurred_at between $1 and $2)
          + coalesce((select sum(n) from event_daily_counts where type = 'outbound.click.v1' and day between $1::timestamptz::date and $2::timestamptz::date), 0) as n`,
    [p.from, p.to])).rows[0]?.n ?? 0);

  const money = (await q.query<{
    currency: string; matched: number; unknown: number; confirmed: string; adj: string; pending: string; matched_net: string; unknown_net: string;
  }>(
    `with tx as (
       select t.*, coalesce((select sum(a.delta_minor) from affiliate_adjustments a where a.transaction_id = t.id), 0) as adj
         from affiliate_transactions t where t.occurred_at between $1 and $2
     )
     select currency,
            count(*) filter (where attribution = 'matched' and status <> 'rejected')::int as matched,
            count(*) filter (where attribution = 'unknown' and status <> 'rejected')::int as unknown,
            coalesce(sum(commission_minor) filter (where status = 'confirmed'), 0)::text as confirmed,
            coalesce(sum(adj) filter (where status = 'confirmed'), 0)::text as adj,
            coalesce(sum(commission_minor) filter (where status = 'pending'), 0)::text as pending,
            coalesce(sum(commission_minor + adj) filter (where status = 'confirmed' and attribution = 'matched'), 0)::text as matched_net,
            coalesce(sum(commission_minor + adj) filter (where status = 'confirmed' and attribution = 'unknown'), 0)::text as unknown_net
       from tx group by currency order by currency`, [p.from, p.to])).rows;

  const by_link = (await q.query<AffiliateSummary['by_link'][number]>(
    `select l.id as link_id, pr.name as product, v.label as variant, o.merchant_name as merchant,
            ((select count(*) from events e where e.link_id = l.id and e.type = 'outbound.click.v1' and e.occurred_at between $1 and $2)
              + coalesce((select sum(n) from event_daily_counts d where d.link_id = l.id and d.type = 'outbound.click.v1'
                           and d.day between $1::timestamptz::date and $2::timestamptz::date), 0))::int as clicks,
            (select count(*)::int from affiliate_transactions t where t.link_id = l.id and t.status <> 'rejected' and t.occurred_at between $1 and $2) as matched_conversions
       from affiliate_links l join offers o on o.id = l.offer_id join product_variants v on v.id = o.variant_id join products pr on pr.id = v.product_id
      order by clicks desc, pr.name`, [p.from, p.to])).rows;

  return {
    clicks,
    impressions: null,
    by_currency: money.map((m) => ({
      currency: m.currency,
      matched_conversions: m.matched,
      unknown_conversions: m.unknown,
      confirmed_commission_minor: m.confirmed,
      adjustments_minor: m.adj,
      net_confirmed_commission_minor: (BigInt(m.confirmed) + BigInt(m.adj)).toString(),
      pending_commission_minor: m.pending,
      matched_net_confirmed_minor: m.matched_net,
      epc_minor: clicks > 0 ? (BigInt(m.matched_net) / BigInt(clicks)).toString() : null,
      unknown_net_confirmed_minor: m.unknown_net,
    })),
    by_link,
  };
}
