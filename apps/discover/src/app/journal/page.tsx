import Link from 'next/link';
import { BookOpen, ChevronRight, Home } from 'lucide-react';
import { listJournal } from '@sr/content';
import { withPublic } from '@sr/db';
import { ArticleCard } from '@/components/ArticleCard.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
import { ProductArt } from '@/components/art/ProductArt.tsx';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { publishedSeo, seoMetadata } from '@/lib/seo.ts';
import { FaqBlock } from '@/components/SeoBlocks.tsx';

export const dynamic = 'force-dynamic';
export async function generateMetadata() {
  return seoMetadata({ title: '選購指南・編輯內容', description: '依規格與總成本整理的選購建議；創作者文章經官方推薦審核後收錄。', path: '/journal' },
    await publishedSeo('journal', 'journal'));
}

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const category = (await searchParams).category?.slice(0, 64);
  const db = await getDb();
  const { items, all } = await withPublic(db, async (q) => ({
    items: await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, category, limit: 50 }),
    all: await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 50 }),
  }));
  const cats = [...new Map(all.filter((a) => a.category_slug).map((a) => [a.category_slug!, a.category_name!])).entries()];
  const [lead, ...rest] = items;

  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <p className="search-band-title"><BookOpen size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />選購指南・編輯內容</p>
          <p style={{ color: '#E4EAE6', fontSize: 14 }}>依規格與總成本整理的選購建議；創作者文章經官方推薦審核後收錄，保留原作者署名。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 選購指南</nav>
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
