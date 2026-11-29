import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight, Home } from 'lucide-react';
import { getCourse } from '@sr/academy';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

async function load(slug: string) {
  try { return await withPublic(await getDb(), (q) => getCourse(q, slug)); } catch (e) {
    if (e instanceof ProblemError && e.code === 'not_found') return null;
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ course: string }> }) {
  const c = await load((await params).course);
  if (!c) return { title: '找不到課程', robots: { index: false, follow: false } };
  return seoMetadata({ title: `${c.title}・創作者學院`, description: c.summary || c.title, path: `/academy/${c.slug}` }, null);
}

export default async function CoursePage({ params }: { params: Promise<{ course: string }> }) {
  const c = await load((await params).course);
  if (!c) notFound();
  return (
    <div className="wrap page-pad">
      <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /><Link href="/academy">創作者學院</Link><ChevronRight size={14} /> {c.title}</nav>
      <h1 style={{ margin: 0 }}>{c.title}</h1>
      {c.summary && <p className="muted" style={{ marginTop: 6 }}>{c.summary}</p>}
      {c.lessons.length === 0 ? <div className="empty">這門課還沒有公開的章節。</div> : (
        <ol className="lesson-list">
          {c.lessons.map((l, i) => (
            <li key={l.slug}>
              <Link href={`/academy/${c.slug}/${l.slug}`} className="panel box lesson-item">
                <span className="lesson-no" aria-hidden="true">{i + 1}</span>
                <span><b>{l.title}</b><br /><small className="muted">{l.excerpt}</small></span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
