import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookOpen, ChevronRight, Home, Info, Lightbulb, ShieldCheck } from 'lucide-react';
import { publicLinksForOffers, searchCatalog, type SearchItem } from '@sr/catalog';
import { getPublicArticle, listJournal, type Block } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { ArticleCard, dateOnly } from '@/components/ArticleCard.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { ProductCard } from '@/components/ProductCard.tsx';
import { DEFAULT_MARKET, getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { money } from '@/lib/format.ts';
import { getPublishedSeo } from '@sr/seo';
import { seoMetadata } from '@/lib/seo.ts';
import { FaqBlock } from '@/components/SeoBlocks.tsx';

export const dynamic = 'force-dynamic';
const SLUG = /^[a-z0-9][a-z0-9-]{1,80}$/;

async function load(site: string, slug: string) {
  if (!SLUG.test(site) || !SLUG.test(slug)) return null;
  try {
    return await withPublic(await getDb(), async (q) => {
      const a = await getPublicArticle(q, site, slug);
      const ids = [...new Set(a.blocks.flatMap((b) => (b.type === 'product' ? [b.product_id] : [])))];
      const products = ids.length ? (await searchCatalog(q, { market: DEFAULT_MARKET, ids, perPage: 48 })).items : [];
      const more = (await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 4 })).filter((x) => x.id !== a.id).slice(0, 3);
      // creator articles keep the creator's own affiliate links (never swapped for official ones)
      const ownLinks = new Map<string, { linkId: string; offer: SearchItem['offers'][number] }>();
      if (a.tenant_kind === 'creator') {
        const links = await publicLinksForOffers(q, site, products.flatMap((p) => p.offers.map((o) => o.id)));
        for (const p of products) {
          const o = p.offers.find((x) => links.has(x.id));
          if (o) ownLinks.set(p.id, { linkId: links.get(o.id)!, offer: o });
        }
      }
      const seo = await getPublishedSeo(q, OFFICIAL_TENANT_SLUG, 'article', a.id);
      return { a, products: new Map(products.map((p) => [p.id, p])), more, ownLinks, seo };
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
  return { ...md, openGraph: { ...md.openGraph, type: 'article', publishedTime: d.a.published_at } };
}

type OwnLinks = Map<string, { linkId: string; offer: SearchItem['offers'][number] }> | null;

function CreatorProduct({ p, own, author }: { p: SearchItem; own: OwnLinks extends Map<string, infer V> | null ? V | undefined : never; author: string }) {
  return (
    <article className="pcard">
      <div className="pcard-media"><ProductArt kind={p.art} accent={p.accent} className="pcard-art" /></div>
      <div className="pcard-body">
        <span className="pcard-title">{p.name}</span>
        {own ? (
          <>
            <div className="pcard-price"><b>{money(own.offer.price_minor, own.offer.currency)}</b><span>{own.offer.merchant_name.replace('合成', '')}</span></div>
            <a className="btn btn-ink btn-sm" href={`/go/${own.linkId}?p=creator_article&m=${DEFAULT_MARKET}`} rel="sponsored nofollow noopener" target="_blank">前往購買（{author} 的連結）</a>
          </>
        ) : <p className="small muted">作者未提供此商品的購買連結。</p>}
        <Link href={`/products/${p.id}`} className="small" style={{ textDecoration: 'underline' }}>查看跨平台比價（本站連結）</Link>
      </div>
    </article>
  );
}

function BlockView({ b, products, ownLinks, author }: { b: Block; products: Map<string, SearchItem>; ownLinks: OwnLinks; author: string }) {
  switch (b.type) {
    case 'h2': return <h2>{b.text}</h2>;
    case 'p': return <p>{b.text}</p>;
    case 'list': return <ul>{b.items.map((i, k) => <li key={k}>{i}</li>)}</ul>;
    case 'tip': return <aside className="article-tip"><Lightbulb size={18} aria-hidden="true" /><span>{b.text}</span></aside>;
    case 'product': {
      const p = products.get(b.product_id);
      if (!p) return <p className="unknown small">（此商品目前無法顯示）</p>;
      return (
        <figure className="article-product">
          {ownLinks ? <CreatorProduct p={p} own={ownLinks.get(p.id)} author={author} /> : <ProductCard p={p} />}
          {b.note && <figcaption><b>編輯備註：</b>{b.note}</figcaption>}
        </figure>
      );
    }
  }
}

export default async function ArticlePage({ params }: { params: Promise<{ site: string; slug: string }> }) {
  const { site, slug } = await params;
  const d = await load(site, slug);
  if (!d) notFound();
  const { a, products, more, ownLinks, seo } = d;
  const hasProducts = a.blocks.some((b) => b.type === 'product');
  const byCreator = a.tenant_kind === 'creator';
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: a.excerpt,
    datePublished: a.published_at, dateModified: a.updated_at,
    author: { '@type': byCreator ? 'Person' : 'Organization', name: byCreator ? a.tenant_name : 'SnowRealm 編輯部' },
    publisher: { '@type': 'Organization', name: 'SnowRealm Commerce' },
  };

  return (
    <article className="wrap article">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <nav className="crumbs" aria-label="麵包屑">
        <Link href="/"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/journal">選購指南</Link>
        {a.category_slug && <><ChevronRight size={14} /><Link href={`/journal?category=${a.category_slug}`}>{a.category_name}</Link></>}
      </nav>
      <header className="article-head">
        <div>
          <span className={`tag ${byCreator ? 'tag-sage' : 'tag-gold'}`}><BookOpen size={13} aria-hidden="true" />{byCreator ? '創作者推薦・經官方審核' : '選購指南'}</span>
          <h1>{a.title}</h1>
          <p className="article-excerpt">{a.excerpt}</p>
          <p className="article-meta">
            <span className="creator-avatar sm">{(byCreator ? a.tenant_name : 'S').slice(0, 1)}</span>
            <span><b>{byCreator ? a.tenant_name : 'SnowRealm 編輯部'}</b><br />發布 {dateOnly(a.published_at)}・版本 v{a.version}</span>
          </p>
        </div>
        <div className="article-hero"><ProductArt kind={a.hero_art} accent={a.hero_accent} /></div>
      </header>

      {hasProducts && (
        <p className="disclose"><Info size={18} aria-hidden="true" />本文包含聯盟連結。{byCreator ? `購買連結歸屬原作者「${a.tenant_name}」，` : ''}透過連結購買不會增加你的費用；商品排序與推薦不依佣金調整。</p>
      )}

      <div className="article-body">
        {a.blocks.map((b, i) => <BlockView key={i} b={b} products={products} ownLinks={byCreator ? ownLinks : null} author={a.tenant_name} />)}
      </div>

      <FaqBlock seo={seo} />

      <footer className="article-foot">
        <div className="panel box">
          <h2><ShieldCheck size={18} aria-hidden="true" />資料來源與編輯說明</h2>
          <ul className="small">
            {a.source_refs.map((s, i) => <li key={i}>{s.url ? <a href={s.url} rel="noopener nofollow" target="_blank"><u>{s.label}</u></a> : s.label}</li>)}
          </ul>
          <p className="tiny muted">本文為選購整理，非實際測試；價格與規格以商品頁的來源與觀測時間為準。</p>
        </div>
      </footer>

      {more.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>更多選購指南</h2><Link className="more" href="/journal">全部文章 <ChevronRight size={16} /></Link></div>
          <div className="guide-grid">{more.map((m) => <ArticleCard key={m.id} a={m} />)}</div>
        </section>
      )}
    </article>
  );
}
