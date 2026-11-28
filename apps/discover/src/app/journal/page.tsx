import Link from 'next/link';
import { BookOpen, ChevronRight, Home, Rss, Search } from 'lucide-react';
import { listJournal, searchArticles } from '@sr/content';
import { withPublic } from '@sr/db';
import { ArticleCard } from '@/components/ArticleCard.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { publishedSeo, seoMetadata } from '@/lib/seo.ts';
import { FaqBlock } from '@/components/SeoBlocks.tsx';

export const dynamic = 'force-dynamic';
export async function generateMetadata() {
  const md = seoMetadata({ title: '選購指南・編輯內容', description: '依規格與總成本整理的選購建議；創作者文章經官方推薦審核後收錄。', path: '/journal' },
    await publishedSeo('journal', 'journal'));
  return { ...md, alternates: { ...md.alternates, types: { 'application/rss+xml': '/journal/feed.xml' } } };
}

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ category?: string; q?: string }> }) {
  const sp = await searchParams;
  const category = sp.category?.slice(0, 64);
  const query = sp.q?.trim().slice(0, 60) || undefined;
  const db = await getDb();
  const { items, all, hits } = await withPublic(db, async (q) => ({
    items: await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, category, limit: 50 }),
    all: await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 50 }),
    hits: query ? await searchArticles(q, { query, officialSlug: OFFICIAL_TENANT_SLUG }) : null,
  }));
  const cats = [...new Map(all.filter((a) => a.category_slug).map((a) => [a.category_slug!, a.category_name!])).entries()];
  const [lead, ...rest] = items;

  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <p className="search-band-title"><BookOpen size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />選購指南・編輯內容</p>
          <p className="band-sub">依規格與總成本整理的選購建議；創作者文章經官方推薦審核後收錄，保留原作者署名。</p>
          <form className="searchbox searchbox-md journal-search" action="/journal" role="search">
            <Search size={18} aria-hidden="true" className="searchbox-icon" />
            <label htmlFor="jq" className="sr-only">搜尋文章</label>
            <input id="jq" name="q" defaultValue={query} placeholder="搜尋文章，例如：露營、相機、運費" maxLength={60} />
            <button type="submit" className="btn btn-ink">搜尋</button>
          </form>
        </div>
      </section>
      <div className="wrap">
        <div className="row spread">
          <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 選購指南</nav>
          <a className="small rss-link" href="/journal/feed.xml"><Rss size={14} aria-hidden="true" />RSS 訂閱</a>
        </div>
        {hits && (
          <section className="search-hits" aria-label="搜尋結果">
            <h1 style={{ fontSize: 22 }}>「{query}」的文章搜尋結果<small className="muted small" style={{ marginLeft: 8 }}>{hits.length} 篇</small></h1>
            {hits.length === 0 ? <div className="empty">找不到相關文章。<Link href="/journal"><u>看全部文章</u></Link></div> : (
              <ol className="hit-list">
                {hits.map((h) => (
                  <li key={h.id} className="panel">
                    <Link href={`/journal/${h.tenant_slug}/${h.slug}`} className="hit-title">{h.title}</Link>
                    <p className="small muted">{h.snippet}</p>
                    <span className="tiny muted">{h.tenant_kind === 'creator' ? h.tenant_name : 'SnowRealm 編輯部'}{h.category_name ? `・${h.category_name}` : ''}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
        <nav className="tabs" aria-label="分類">
          <Link href="/journal" aria-current={!category}>全部 <small>({all.length})</small></Link>
          {cats.map(([slug, name]) => (
            <Link key={slug} href={`/journal?category=${slug}`} aria-current={category === slug}>{name} <small>({all.filter((a) => a.category_slug === slug).length})</small></Link>
          ))}
        </nav>
        {!lead ? <div className="empty">這個分類還沒有文章。</div> : (
          <>
            <Link href={`/journal/${lead.tenant_slug}/${lead.slug}`} className="journal-lead panel">
              <div className="journal-lead-media"><ProductArt kind={lead.hero_art} accent={lead.hero_accent} /></div>
              <div className="journal-lead-body">
                <span className="tag tag-gold">{lead.tenant_kind === 'creator' ? '創作者推薦' : '最新指南'}</span>
                <h1>{lead.title}</h1>
                <p>{lead.excerpt}</p>
                <span className="small muted">{lead.tenant_kind === 'creator' ? lead.tenant_name : 'SnowRealm 編輯部'}・{new Date(lead.published_at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}</span>
              </div>
            </Link>
            {rest.length > 0 && <div className="guide-grid" style={{ marginTop: 'var(--sp-5)' }}>{rest.map((a) => <ArticleCard key={a.id} a={a} />)}</div>}
          </>
        )}
        <FaqBlock seo={await publishedSeo('journal', 'journal')} />
        <p className="tiny muted" style={{ marginTop: 'var(--sp-5)' }}>本區文章為選購整理，未標示「實測」者均非實際測試；文章中的商品連結可能為聯盟連結。</p>
      </div>
    </>
  );
}
