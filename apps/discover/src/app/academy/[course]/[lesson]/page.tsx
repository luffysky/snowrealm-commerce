import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, ChevronRight, GraduationCap, Home } from 'lucide-react';
import { getLesson } from '@sr/academy';
import { readingStats, type Block } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { dateOnly } from '@/components/ArticleCard.tsx';
import { ArticleBlocks, Toc } from '@/components/article/ArticleBlocks.tsx';
import { getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

async function load(course: string, lesson: string) {
  try { return await withPublic(await getDb(), (q) => getLesson(q, course, lesson)); } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ course: string; lesson: string }> }) {
  const p = await params;
  const l = await load(p.course, p.lesson);
  if (!l) return { title: '找不到章節', robots: { index: false, follow: false } };
  return seoMetadata({ title: `${l.title}・${l.course.title}`, description: l.excerpt, path: `/academy/${p.course}/${p.lesson}` }, null);
}

export default async function LessonPage({ params }: { params: Promise<{ course: string; lesson: string }> }) {
  const p = await params;
  const l = await load(p.course, p.lesson);
  if (!l) notFound();
  const blocks = l.blocks as Block[];
  const base = `/academy/${l.course.slug}`;
  return (
    <article className="wrap article">
      <nav className="crumbs" aria-label="麵包屑">
        <Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/academy">創作者學院</Link>
        <ChevronRight size={14} /><Link href={base}>{l.course.title}</Link>
      </nav>
      <header className="article-head" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div>
          <span className="tag tag-sage"><GraduationCap size={13} aria-hidden="true" />第 {l.index}/{l.total} 課</span>
          <h1>{l.title}</h1>
          <p className="article-excerpt">{l.excerpt}</p>
          <p className="tiny muted">SnowRealm 編輯部・發布 {dateOnly(l.published_at)}・約 {readingStats(blocks).minutes} 分鐘・版本 v{l.version}</p>
        </div>
      </header>
      <div className="article-main" style={{ maxWidth: 760 }}>
        <Toc blocks={blocks} variant="inline" />
        <div className="article-body" id="article-body">
          <ArticleBlocks blocks={blocks} products={new Map()} ownLinks={null} author="SnowRealm" />
        </div>
        {l.source_refs.length > 0 && <p className="tiny muted">依據：{l.source_refs.map((s) => s.label).join('、')}</p>}
        <nav className="series-nav" aria-label="上下課">
          {l.prev ? <Link href={`${base}/${l.prev.slug}`} className="series-step"><ChevronLeft size={18} aria-hidden="true" /><span><small>上一課</small>{l.prev.title}</span></Link> : <span />}
          {l.next ? <Link href={`${base}/${l.next.slug}`} className="series-step next"><span><small>下一課</small>{l.next.title}</span><ChevronRight size={18} aria-hidden="true" /></Link> : <Link href={base} className="series-step next"><span><small>完成</small>回到課程</span><ChevronRight size={18} aria-hidden="true" /></Link>}
        </nav>
        <p className="small muted" style={{ marginBottom: 'var(--sp-6)' }}>創作者可以在後台「創作者學院」記錄自己的學習進度；本站不追蹤讀者的閱讀紀錄。</p>
      </div>
    </article>
  );
}
