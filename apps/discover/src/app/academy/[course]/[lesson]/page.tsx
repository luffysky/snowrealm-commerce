import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookOpenCheck, ChevronLeft, ChevronRight, Clock, GraduationCap, Home, NotebookPen } from 'lucide-react';
import { getLesson } from '@sr/academy';
import { readingStats, type Block } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { dateOnly } from '@/components/ArticleCard.tsx';
import { ArticleBlocks, Toc } from '@/components/article/ArticleBlocks.tsx';
import { Landscape } from '@/components/art/Landscape.tsx';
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
  const pct = Math.round((l.index / l.total) * 100);
  return (
    <article className="lesson-page">
      <header className="lesson-hero">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap lesson-hero-inner">
          <nav className="crumbs crumbs-on-dark" aria-label="麵包屑">
            <Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} aria-hidden="true" /><Link href="/academy">創作者學院</Link>
            <ChevronRight size={14} aria-hidden="true" /><Link href={base}>{l.course.title}</Link>
          </nav>
          <span className="lesson-chip"><GraduationCap size={14} aria-hidden="true" />第 {l.index} / {l.total} 課</span>
          <h1>{l.title}</h1>
          <p className="lesson-lead">{l.excerpt}</p>
          <p className="lesson-meta">
            <span><Clock size={14} aria-hidden="true" />約 {readingStats(blocks).minutes} 分鐘</span>
            <span>SnowRealm 編輯部</span><span>發布 {dateOnly(l.published_at)}</span><span>版本 v{l.version}</span>
          </p>
          <div className="lesson-progress-bar" role="progressbar" aria-label="課程進度" aria-valuemin={0} aria-valuemax={l.total} aria-valuenow={l.index}
            aria-valuetext={`第 ${l.index} 課，共 ${l.total} 課`}><span style={{ width: `${pct}%` }} /></div>
        </div>
      </header>

      <div className="wrap article-layout lesson-layout">
        <div className="article-main">
          <Toc blocks={blocks} variant="inline" />
          <div className="article-body lesson-body" id="article-body">
            <ArticleBlocks blocks={blocks} products={new Map()} ownLinks={null} author="SnowRealm" />
          </div>
          {l.source_refs.length > 0 && <p className="tiny muted">依據：{l.source_refs.map((s) => s.label).join('、')}</p>}
          <nav className="series-nav lesson-steps" aria-label="上下課">
            {l.prev ? <Link href={`${base}/${l.prev.slug}`} className="series-step"><ChevronLeft size={18} aria-hidden="true" /><span><small>上一課</small>{l.prev.title}</span></Link> : <span />}
            {l.next ? <Link href={`${base}/${l.next.slug}`} className="series-step next"><span><small>下一課</small>{l.next.title}</span><ChevronRight size={18} aria-hidden="true" /></Link> : <Link href={base} className="series-step next"><span><small>完成</small>回到課程</span><ChevronRight size={18} aria-hidden="true" /></Link>}
          </nav>
        </div>
        <aside className="article-aside lesson-aside" aria-label="課程大綱">
          <nav className="panel box lesson-outline" aria-label={`${l.course.title}的章節`}>
            <b className="small"><BookOpenCheck size={16} aria-hidden="true" />{l.course.title}</b>
            <ol>
              {l.lessons.map((x, i) => (
                <li key={x.slug}>
                  <Link href={`${base}/${x.slug}`} aria-current={x.slug === l.slug ? 'page' : undefined} className={x.slug === l.slug ? 'is-current' : ''}>
                    <span className="lesson-no" aria-hidden="true">{i + 1}</span><span>{x.title}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          <Toc blocks={blocks} variant="side" />
          <div className="panel box lesson-cta">
            <b className="small"><NotebookPen size={16} aria-hidden="true" />記錄學習進度</b>
            <p className="tiny muted" style={{ margin: 0 }}>創作者可以在後台「創作者學院」標記讀完、作答測驗、取得完成證明。本站不追蹤讀者的閱讀紀錄。</p>
            <Link className="btn btn-outline btn-sm" href="/admin/academy">前往創作者學院後台</Link>
          </div>
        </aside>
      </div>
    </article>
  );
}
