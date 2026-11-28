import Link from 'next/link';
import { BadgePercent, CalendarClock, ChevronRight, ExternalLink, Home, Info } from 'lucide-react';
import { publicLinksForOffers } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { DEAL_KINDS, DEAL_SORTS, listDeals, type Deal } from '@sr/tools';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { CopyCode } from '@/components/client/CopyCode.tsx';
import { DEFAULT_MARKET, getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { money, when } from '@/lib/format.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';
export function generateMetadata() {
  return seoMetadata({ title: '優惠探索・限時折扣與折價券', description: '整理各通路有來源、有期限的優惠活動；過期自動下架，省下金額只依來源標示。', path: '/deals' }, null);
}

function remaining(endsAt: string, now: Date): string {
  const ms = new Date(endsAt).getTime() - now.getTime();
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return '不到 1 小時';
  if (h < 48) return `剩 ${h} 小時`;
  return `剩 ${Math.floor(h / 24)} 天`;
}

function saving(d: Deal): string | null {
  if (d.saving_minor) return `省 ${money(d.saving_minor, d.currency)}`;
  if (d.discount_percent) return `${Number(d.discount_percent)}% 回饋／折扣`;
  return null;
}

export default async function DealsPage({ searchParams }: { searchParams: Promise<{ kind?: string; sort?: string }> }) {
  const sp = await searchParams;
  const kind = sp.kind && sp.kind in DEAL_KINDS ? sp.kind : undefined;
  const sort = sp.sort && sp.sort in DEAL_SORTS ? sp.sort : 'ending';
  const now = new Date();
  const { deals, upcoming, links } = await withPublic(await getDb(), async (q) => {
    const deals = await listDeals(q, { market: DEFAULT_MARKET, kind, sort, now });
    const upcoming = await listDeals(q, { market: DEFAULT_MARKET, upcoming: true, now, limit: 8 });
    return { deals, upcoming, links: await publicLinksForOffers(q, OFFICIAL_TENANT_SLUG, deals.map((d) => d.offer_id)) };
  });
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ kind, sort: sort === 'ending' ? undefined : sort, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/deals${p.size ? `?${p}` : ''}`;
  };

  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <p className="search-band-title"><BadgePercent size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />優惠探索</p>
          <p className="band-sub">只列出有來源、有期限、目前有效的優惠；過期自動下架。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 優惠探索</nav>
        <div className="results-head">
          <h1>目前有效的優惠<small>共 {deals.length} 項</small></h1>
          <nav className="row small" aria-label="排序">
            {Object.entries(DEAL_SORTS).map(([k, v]) => <Link key={k} href={href({ sort: k === 'ending' ? undefined : k })} className="chip" aria-current={sort === k}>{v}</Link>)}
          </nav>
        </div>
        <nav className="tabs" aria-label="優惠類型">
          <Link href={href({ kind: undefined })} aria-current={!kind}>全部</Link>
          {Object.entries(DEAL_KINDS).map(([k, v]) => <Link key={k} href={href({ kind: k })} aria-current={kind === k}>{v}</Link>)}
        </nav>

        {deals.length === 0 ? <div className="empty">目前沒有符合條件的優惠。</div> : (
          <div className="deal-grid">
            {deals.map((d) => {
              const link = links.get(d.offer_id);
              const s = saving(d);
              return (
                <article key={d.id} className="deal panel">
                  <Link href={`/products/${d.product_id}`} className="deal-media" tabIndex={-1} aria-hidden="true"><ProductArt kind={d.art} accent={d.accent} /></Link>
                  <div className="deal-body">
                    <div className="row spread" style={{ gap: 6 }}>
                      <span className="tag tag-gold">{DEAL_KINDS[d.kind]}</span>
                      <span className="deal-timer"><CalendarClock size={14} aria-hidden="true" />{remaining(d.ends_at, now)}</span>
                    </div>
                    <b className="deal-title">{d.title}</b>
                    <Link href={`/products/${d.product_id}`} className="small"><u>{d.product_name}</u></Link>
                    <div className="deal-price">
                      <b>{money(d.price_minor, d.currency)}</b>
                      {d.was_price_minor && <s className="muted small">{money(d.was_price_minor, d.currency)}</s>}
                      {s && <span className="deal-save">{s}</span>}
                    </div>
                    {d.coupon_code && <CopyCode code={d.coupon_code} />}
                    {d.description && <p className="small muted">{d.description}</p>}
                    <p className="tiny muted">{d.merchant_name}・至 {when(d.ends_at)}{d.terms ? `・${d.terms}` : ''}</p>
                    <p className="tiny muted"><Info size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> 來源 {d.source}，觀測於 {when(d.observed_at)}</p>
                    {link ? <a className="btn btn-ink btn-sm" href={`/go/${link}?p=deals&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">前往 {d.merchant_name.replace('合成', '')}<ExternalLink size={14} aria-hidden="true" /></a>
                      : <Link className="btn btn-outline btn-sm" href={`/products/${d.product_id}`}>查看比價</Link>}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {upcoming.length > 0 && (
          <section className="section">
            <div className="section-head"><h2><CalendarClock size={22} aria-hidden="true" />即將開始</h2></div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>活動</th><th>商品</th><th>開始</th><th>結束</th></tr></thead>
                <tbody>{upcoming.map((u) => (
                  <tr key={u.id}><td><b>{u.title}</b></td><td><Link href={`/products/${u.product_id}`}><u>{u.product_name}</u></Link></td><td className="small">{when(u.starts_at)}</td><td className="small">{when(u.ends_at)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}
        <p className="tiny muted" style={{ marginTop: 16 }}>優惠以商城公告為準；本站只顯示來源標示的折扣金額或比例，不自行推算原價。優惠排序不依佣金調整。</p>
      </div>
    </>
  );
}
