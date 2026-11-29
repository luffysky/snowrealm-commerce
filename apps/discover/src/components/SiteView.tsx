import Link from 'next/link';
import { ChevronRight, ExternalLink, GraduationCap, Home, Info, Star } from 'lucide-react';
import { SITE_THEMES, type PublicSite } from '@sr/sites';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
import { dateOnly } from '@/components/ArticleCard.tsx';
import { WishButton } from '@/components/client/lists.tsx';
import { DEFAULT_MARKET } from '@/lib/db.ts';
import { money } from '@/lib/format.ts';

/**
 * A creator site rendered from its blocks (Page Builder). Blocks are data; each type has a fixed component,
 * so creator input can never become markup. Used by /c/<slug> (published) and the workspace preview (draft).
 */
export function SiteView({ s, preview = false, certificates = [] }: { s: PublicSite; preview?: boolean; certificates?: Array<{ course_slug: string; course_title: string }> }) {
  const theme = SITE_THEMES[s.snapshot.theme] ?? SITE_THEMES.forest;
  const goHref = (link: string, place: string) => (preview ? undefined : `/go/${link}?p=${place}&m=${DEFAULT_MARKET}`);
  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <span className="creator-avatar" aria-hidden="true" style={{ margin: '0 auto 8px', borderColor: theme.accent }}>{s.snapshot.title.slice(0, 1)}</span>
          <h1 className="search-band-title">{s.snapshot.title}</h1>
          {s.snapshot.tagline && <p className="band-sub">{s.snapshot.tagline}</p>}
        </div>
      </section>
      <div className="wrap">
        {preview
          ? <p className="notice" role="status" style={{ marginTop: 'var(--sp-3)' }}>預覽（尚未發布）：讀者目前看到的仍是已發布的版本。預覽中的購買按鈕不會記錄點擊。</p>
          : <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/#creators">創作者</Link><ChevronRight size={14} /> {s.snapshot.title}</nav>}

        <p className="notice site-disclosure" role="note" aria-label="合作揭露">
          <Info size={15} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px' }} /> 合作揭露：本頁的購買連結是創作者自己的聯盟連結，透過連結購買時創作者可能獲得佣金，你付的價格不變。SnowRealm 不抽佣、不代收，也不依佣金高低排序。
        </p>

        {certificates.length > 0 && (
          <p className="small site-certs">
            <GraduationCap size={15} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px' }} /> 已完成創作者學院：{certificates.map((c, i) => <span key={c.course_slug}>{i > 0 && '、'}<Link href={`/academy/${c.course_slug}`}>{c.course_title}</Link></span>)}
          </p>
        )}

        {s.blocks.map((b, i) => {
          if (b.type === 'picks') return (
            <section key={i} className="section" aria-labelledby={`b${i}`}>
              <div className="section-head"><div><h2 id={`b${i}`}>{b.title || '創作者精選'}</h2><p className="sub">由創作者挑選並寫下理由；排序：創作者標為精選的在前，其餘依更新時間</p></div></div>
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
                        {p.link_offer && p.link_id ? (
                          <>
                            <div className="pcard-price"><b>{money(p.link_offer.price_minor, p.link_offer.currency)}</b><span>{p.link_offer.merchant_name}</span></div>
                            <a className="btn btn-ink btn-sm" href={goHref(p.link_id, 'creator_site')} rel="sponsored nofollow noopener" target="_blank" aria-disabled={preview || undefined}>前往購買<ExternalLink size={14} aria-hidden="true" /></a>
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
          );
          if (b.type === 'articles') return (
            <section key={i} className="section" aria-labelledby={`b${i}`}>
              <div className="section-head"><div><h2 id={`b${i}`}>{b.title || '文章'}</h2></div></div>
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
          );
          if (b.type === 'about') return s.snapshot.about ? (
            <section key={i} className="panel box" style={{ marginTop: 'var(--sp-6)' }} aria-labelledby={`b${i}`}>
              <h2 id={`b${i}`}>{b.title || '關於'}</h2>
              <p className="site-about">{s.snapshot.about}</p>
            </section>
          ) : null;
          const p = s.products.find((x) => x.product_id === b.product_id);
          if (!p) return null;
          return (
            <section key={i} className="panel box site-product" style={{ marginTop: 'var(--sp-6)' }} aria-label={`推薦：${p.name}`}>
              <Link href={`/products/${p.product_id}`} tabIndex={-1} aria-hidden="true" className="site-product-art"><ProductArt kind={p.art} accent={p.accent} /></Link>
              <div className="stack" style={{ gap: 6 }}>
                <span className="tiny muted">{p.category_name}</span>
                <Link href={`/products/${p.product_id}`} className="pcard-title">{p.name}</Link>
                {p.note && <p className="small" style={{ margin: 0 }}>「{p.note}」</p>}
                {p.from_price && <p className="small muted" style={{ margin: 0 }}>全新品 {money(p.from_price.price_minor, p.from_price.currency)} 起（跨平台最低價）</p>}
                <div className="row" style={{ gap: 8 }}>
                  {p.link_id
                    ? <a className="btn btn-ink btn-sm" href={goHref(p.link_id, 'creator_site_block')} rel="sponsored nofollow noopener" target="_blank" aria-disabled={preview || undefined}>透過創作者連結購買<ExternalLink size={14} aria-hidden="true" /></a>
                    : <span className="tiny muted">創作者沒有提供這項商品的購買連結。</span>}
                  <Link href={`/products/${p.product_id}`} className="btn btn-outline btn-sm">看跨平台比價</Link>
                </div>
              </div>
            </section>
          );
        })}
        <p className="tiny muted" style={{ margin: 'var(--sp-4) 0 var(--sp-6)' }}>品牌站版本 {s.version}{preview ? '（預覽）' : `・發布於 ${dateOnly(s.published_at)}`}・內容由創作者提供，SnowRealm 可依規範暫停違規站點。</p>
      </div>
    </>
  );
}
