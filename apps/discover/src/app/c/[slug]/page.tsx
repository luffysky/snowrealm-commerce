import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight, ExternalLink, Home, Info, Star } from 'lucide-react';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { getPublicSite, SITE_THEMES } from '@sr/sites';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
import { dateOnly } from '@/components/ArticleCard.tsx';
import { WishButton } from '@/components/client/lists.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { money } from '@/lib/format.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

async function load(slug: string) {
  try {
    return await withPublic(await getDb(), (q) => getPublicSite(q, slug));
  } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  const s = await load(slug);
  if (!s) return { title: '找不到這個品牌站', robots: { index: false, follow: false } };
  return seoMetadata({ title: `${s.snapshot.title}・創作者選物`, description: s.snapshot.seo_description || s.snapshot.tagline || `${s.snapshot.title} 的選物與文章`, path: `/c/${s.slug}` }, null);
}

export default async function CreatorSite({ params }: { params: Promise<{ slug: string }> }) {
  const s = await load((await params).slug);
  if (!s) notFound();
  const theme = SITE_THEMES[s.snapshot.theme] ?? SITE_THEMES.forest;
  return (
    <>
      <section className="search-band" style={{ ['--site-accent' as string]: theme.accent }}>
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <span className="creator-avatar" aria-hidden="true" style={{ margin: '0 auto 8px', borderColor: theme.accent }}>{s.snapshot.title.slice(0, 1)}</span>
          <h1 className="search-band-title">{s.snapshot.title}</h1>
          {s.snapshot.tagline && <p className="band-sub">{s.snapshot.tagline}</p>}
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#creators">創作者</Link><ChevronRight size={14} /> {s.snapshot.title}</nav>

        <p className="notice site-disclosure" role="note" aria-label="合作揭露">
          <Info size={15} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px' }} /> 合作揭露：本頁的購買連結是創作者自己的聯盟連結，透過連結購買時創作者可能獲得佣金，你付的價格不變。SnowRealm 不抽佣、不代收，也不依佣金高低排序。
        </p>

        <section className="section" aria-labelledby="picks-h">
          <div className="section-head"><div><h2 id="picks-h">創作者精選</h2><p className="sub">由創作者挑選並寫下理由；排序：創作者標為精選的在前，其餘依更新時間</p></div></div>
          {s.picks.length === 0 ? <div className="empty">創作者還沒有公開的推薦。</div> : (
            <div className="gift-grid">
              {s.picks.map((p) => (
                <article key={p.product_id + p.variant_label} className="pcard">
                  <div className="pcard-media">
                    {p.featured && <span className="tag tag-gold"><Star size={12} aria-hidden="true" />創作者精選</span>}
                    <div className="pcard-wish"><WishButton productId={p.product_id} /></div>
                    <Link href={`/products/${p.product_id}`} tabIndex={-1} aria-hidden="true"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></Link>
                  </div>
                  <div className="pcard-body">
                    <span className="tiny muted">{p.category_name}・{p.variant_label}</span>
                    <Link href={`/products/${p.product_id}`} className="pcard-title">{p.name}</Link>
                    {p.editorial_note && <p className="small" style={{ margin: 0 }}>「{p.editorial_note}」</p>}
                    {p.link_offer ? (
                      <>
                        <div className="pcard-price"><b>{money(p.link_offer.price_minor, p.link_offer.currency)}</b><span>{p.link_offer.merchant_name}</span></div>
                        <a className="btn btn-ink btn-sm" href={`/go/${p.link_id}?p=creator_site&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">前往購買<ExternalLink size={14} aria-hidden="true" /></a>
                      </>
                    ) : (
                      <>
                        <p className="tiny muted" style={{ margin: 0 }}>創作者沒有提供這項商品的購買連結。</p>
                        <Link href={`/products/${p.product_id}`} className="btn btn-outline btn-sm">看跨平台比價</Link>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="section" aria-labelledby="posts-h">
          <div className="section-head"><div><h2 id="posts-h">文章</h2></div></div>
          {s.articles.length === 0 ? <div className="empty">還沒有發布的文章。</div> : (
            <div className="guide-grid">
              {s.articles.map((a) => (
                <Link key={a.slug} href={`/journal/${s.tenant_slug}/${a.slug}`} className="guide">
                  <div className="guide-media"><ProductArt kind={a.hero_art ?? 'laptop'} accent={a.hero_accent ?? theme.accent} /></div>
                  <div className="guide-body"><b>{a.title}</b><small>{a.excerpt}</small><small className="guide-meta">{dateOnly(a.published_at)}</small></div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {s.snapshot.about && (
          <section className="panel box" style={{ marginTop: 'var(--sp-6)' }} aria-labelledby="about-h">
            <h2 id="about-h">關於</h2>
            <p className="site-about">{s.snapshot.about}</p>
          </section>
        )}
        <p className="tiny muted" style={{ margin: 'var(--sp-4) 0 var(--sp-6)' }}>品牌站版本 {s.version}・發布於 {dateOnly(s.published_at)}・內容由創作者提供，SnowRealm 可依規範暫停違規站點。</p>
      </div>
    </>
  );
}
