import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookOpen, ChevronLeft, ChevronRight, Clock, Home, Info, Layers, MessageSquare, ShieldCheck } from 'lucide-react';
import { publicLinksForOffers, searchCatalog } from '@sr/catalog';
import { getPublicArticle, listApprovedComments, listJournal, readingStats, seriesNavigation } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { getPublishedSeo } from '@sr/seo';
import { ArticleCard, dateOnly } from '@/components/ArticleCard.tsx';
import { ArticleBlocks, Toc, type OwnLink } from '@/components/article/ArticleBlocks.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { CommentForm } from '@/components/client/CommentForm.tsx';
import { ReadingProgress, ShareButton } from '@/components/client/ReadingTools.tsx';
import { FaqBlock, JsonLd } from '@/components/SeoBlocks.tsx';
import { DEFAULT_MARKET, getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { seoMetadata, SITE_URL } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';
const SLUG = /^[a-z0-9][a-z0-9-]{1,80}$/;

async function load(site: string, slug: string) {
  if (!SLUG.test(site) || !SLUG.test(slug)) return null;
  try {
    return await withPublic(await getDb(), async (q) => {
      const a = await getPublicArticle(q, site, slug);
      const ids = [...new Set(a.blocks.flatMap((b) => (b.type === 'product' ? [b.product_id] : [])))];
      const products = ids.length ? (await searchCatalog(q, { market: DEFAULT_MARKET, ids, perPage: 48 })).items : [];
      // related: same category first, then the latest guides
      const same = a.category_slug ? await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, category: a.category_slug, limit: 6 }) : [];
      const latest = await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 6 });
      const more = [...new Map([...same, ...latest].filter((x) => x.id !== a.id).map((x) => [x.id, x])).values()].slice(0, 3);
      const ownLinks = new Map<string, OwnLink>();
      if (a.tenant_kind === 'creator') {
        const links = await publicLinksForOffers(q, site, products.flatMap((p) => p.offers.map((o) => o.id)));
        for (const p of products) {
          const o = p.offers.find((x) => links.has(x.id));
          if (o) ownLinks.set(p.id, { linkId: links.get(o.id)!, offer: o });
        }
      }
      const seo = await getPublishedSeo(q, OFFICIAL_TENANT_SLUG, 'article', a.id);
      const series = await seriesNavigation(q, a.id);
      const comments = await listApprovedComments(q, a.id);
      return { a, products: new Map(products.map((p) => [p.id, p])), more, ownLinks, seo, series, comments };
    });
  } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ site: string; slug: string }> }) {
  const { site, slug } = await params;
  const d = await load(site, slug);
  if (!d) return { title: '找不到文章' };
  const md = seoMetadata({ title: d.a.title, description: d.a.excerpt, path: `/journal/${site}/${slug}` }, d.seo);
  return { ...md, openGraph: { ...md.openGraph, type: 'article', publishedTime: d.a.published_at },
    alternates: { ...md.alternates, types: { 'application/rss+xml': '/journal/feed.xml' } } };
}

export default async function ArticlePage({ params }: { params: Promise<{ site: string; slug: string }> }) {
  const { site, slug } = await params;
  const d = await load(site, slug);
  if (!d) notFound();
  const { a, products, more, ownLinks, seo, series, comments } = d;
  const hasProducts = a.blocks.some((b) => b.type === 'product');
  const byCreator = a.tenant_kind === 'creator';
  const author = byCreator ? a.tenant_name : 'SnowRealm 編輯部';
  const stats = readingStats(a.blocks);
  const base = `/journal/${site}`;

  return (
    <article className="article-page">
      <ReadingProgress targetId="article-body" />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: a.excerpt, inLanguage: 'zh-TW',
        datePublished: a.published_at, dateModified: a.updated_at, wordCount: stats.chars + stats.words, timeRequired: `PT${stats.minutes}M`,
        mainEntityOfPage: `${SITE_URL}${base}/${slug}`,
        author: { '@type': byCreator ? 'Person' : 'Organization', name: author },
        publisher: { '@type': 'Organization', name: 'SnowRealm Commerce' },
        ...(series ? { isPartOf: { '@type': 'CreativeWorkSeries', name: series.series.title } } : {}),
      }} />
      <header className="article-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap article-band-inner">
          <div className="article-band-text">
            <nav className="crumbs crumbs-on-dark" aria-label="麵包屑">
              <Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} aria-hidden="true" /><Link href="/journal">部落格</Link>
              {a.category_slug && <><ChevronRight size={14} aria-hidden="true" /><Link href={`/journal?category=${a.category_slug}`}>{a.category_name}</Link></>}
            </nav>
            <div className="article-band-tags">
              <span className="lesson-chip"><BookOpen size={13} aria-hidden="true" />{byCreator ? '創作者推薦・經官方審核' : '選購指南'}</span>
              {series && <span className="lesson-chip is-soft"><Layers size={13} aria-hidden="true" />{series.series.title}・第 {series.position}/{series.total} 篇</span>}
            </div>
            <h1>{a.title}</h1>
            <p className="lesson-lead">{a.excerpt}</p>
            <div className="article-band-meta">
              <span className="creator-avatar sm" aria-hidden="true">{author.slice(0, 1)}</span>
              <span><b>{author}</b><br /><span className="article-band-sub">發布 {dateOnly(a.published_at)}・<Clock size={12} style={{ display: 'inline', verticalAlign: '-1px' }} aria-hidden="true" /> 約 {stats.minutes} 分鐘・版本 v{a.version}</span></span>
              <span className="article-share"><ShareButton title={a.title} /></span>
            </div>
          </div>
          <div className="article-band-art"><ProductArt kind={a.hero_art} accent={a.hero_accent} priority /></div>
        </div>
      </header>

      <div className="wrap article article-wide">
      {hasProducts && (
        <p className="disclose"><Info size={18} aria-hidden="true" />本文包含聯盟連結。{byCreator ? `購買連結歸屬原作者「${a.tenant_name}」，` : ''}透過連結購買不會增加你的費用；商品排序與推薦不依佣金調整。</p>
      )}

      <div className="article-layout">
        <div className="article-main">
          <Toc blocks={a.blocks} variant="inline" />
          <div className="article-body" id="article-body">
            <ArticleBlocks blocks={a.blocks} products={products} ownLinks={byCreator ? ownLinks : null} author={a.tenant_name} />
          </div>

          {series && (
            <nav className="series-nav" aria-label="系列文章">
              {series.prev ? <Link href={`${base}/${series.prev.slug}`} className="series-step"><ChevronLeft size={18} aria-hidden="true" /><span><small>上一篇</small>{series.prev.title}</span></Link> : <span />}
              {series.next ? <Link href={`${base}/${series.next.slug}`} className="series-step next"><span><small>下一篇</small>{series.next.title}</span><ChevronRight size={18} aria-hidden="true" /></Link> : <span />}
            </nav>
          )}

          <FaqBlock seo={seo} />

          <section className="comments" id="comments" aria-labelledby="comments-h">
            <h2 id="comments-h"><MessageSquare size={18} aria-hidden="true" />讀者留言{comments.length > 0 && <span className="muted small">（{comments.length}）</span>}</h2>
            {comments.length === 0 ? <p className="small muted">還沒有公開的留言。</p> : (
              <ol className="comment-list">
                {comments.map((c) => (
                  <li key={c.id}>
                    <span className="creator-avatar sm" aria-hidden="true">{c.author_name.slice(0, 1)}</span>
                    <div><b>{c.author_name}</b> <time className="tiny muted" dateTime={c.created_at}>{dateOnly(c.created_at)}</time><p>{c.body}</p></div>
                  </li>
                ))}
              </ol>
            )}
            <CommentForm articleId={a.id} />
          </section>

          <footer className="article-foot">
            <div className="panel box">
              <h2><ShieldCheck size={18} aria-hidden="true" />資料來源與編輯說明</h2>
              <ul className="small">
                {a.source_refs.map((s, i) => <li key={i}>{s.url ? <a href={s.url} rel="noopener nofollow" target="_blank"><u>{s.label}</u></a> : s.label}</li>)}
              </ul>
              <p className="tiny muted">本文為選購整理，非實際測試；價格與規格以商品頁的來源與觀測時間為準。</p>
            </div>
          </footer>
        </div>

        <aside className="article-aside" aria-label="文章資訊">
          <section className="panel box author-card" aria-label="作者">
            <span className="creator-avatar sm" aria-hidden="true">{author.slice(0, 1)}</span>
            <div>
              <b>{author}</b>
              <p className="tiny muted" style={{ margin: '2px 0 0' }}>{byCreator ? '創作者文章，經 SnowRealm 官方推薦審核後收錄，保留原作者署名與連結。' : 'SnowRealm 編輯部整理；價格與規格以商品頁的來源與觀測時間為準。'}</p>
            </div>
          </section>
          <Toc blocks={a.blocks} variant="side" />
          {series && (
            <section className="series-box panel" aria-label="系列文章">
              <b><Layers size={16} aria-hidden="true" />{series.series.title}</b>
              {series.series.description && <p className="tiny muted">{series.series.description}</p>}
              <ol>
                {series.items.map((i) => (
                  <li key={i.slug} aria-current={i.current ? 'page' : undefined}>
                    {i.current ? <span>{i.title}</span> : <Link href={`${base}/${i.slug}`}>{i.title}</Link>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </aside>
      </div>

      </div>
      {more.length > 0 && (
        <section className="section wrap">
          <div className="section-head"><h2>延伸閱讀</h2><Link className="more" href="/journal">全部文章 <ChevronRight size={16} /></Link></div>
          <div className="guide-grid">{more.map((m) => <ArticleCard key={m.id} a={m} />)}</div>
        </section>
      )}
    </article>
  );
}
