import Link from 'next/link';
import { BookOpen, ChevronRight, GraduationCap, Home } from 'lucide-react';
import { listCourses } from '@sr/academy';
import { withPublic } from '@sr/db';
import { Landscape } from '@/components/art/Landscape.tsx';
import { getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return seoMetadata({ title: '創作者學院', description: '申請自己的聯盟帳號、寫好合作揭露、建立品牌站：SnowRealm 創作者入門課程。', path: '/academy' }, null);
}

export default async function AcademyHome() {
  const courses = await withPublic(await getDb(), (q) => listCourses(q));
  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <h1 className="search-band-title"><GraduationCap size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />創作者學院</h1>
          <p className="band-sub">用自己的聯盟帳號、清楚揭露合作、經營你的品牌站。</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 創作者學院</nav>
        {courses.length === 0 ? <div className="empty" style={{ marginBottom: 'var(--sp-6)' }}>目前沒有公開的課程。</div> : (
          <div className="course-grid" style={{ marginBottom: 'var(--sp-6)' }}>
            {courses.map((c) => (
              <Link key={c.slug} href={`/academy/${c.slug}`} className="panel box course-card">
                <span className="tag tag-sage"><BookOpen size={13} aria-hidden="true" />{c.lesson_count} 堂課</span>
                <h2>{c.title}</h2>
                <p className="small muted" style={{ margin: 0 }}>{c.summary}</p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
