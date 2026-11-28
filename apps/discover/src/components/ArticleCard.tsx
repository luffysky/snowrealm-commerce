import Link from 'next/link';
import type { PublicArticle } from '@sr/content';
import { ProductArt } from './art/ProductArt.tsx';

export const articleHref = (a: Pick<PublicArticle, 'tenant_slug' | 'slug'>) => `/journal/${a.tenant_slug}/${a.slug}`;

export function dateOnly(iso: string) {
  return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export function ArticleCard({ a }: { a: PublicArticle }) {
  const fromCreator = a.tenant_kind === 'creator';
  return (
    <Link href={articleHref(a)} className="guide">
      <div className="guide-media">
        <ProductArt kind={a.hero_art} accent={a.hero_accent} />
        <span className={`tag ${fromCreator ? 'tag-sage' : 'tag-gold'}`}>{fromCreator ? '創作者推薦' : a.category_name ?? '選購指南'}</span>
      </div>
      <div className="guide-body">
        <b>{a.title}</b>
        <small>{a.excerpt}</small>
        <small className="guide-meta">{fromCreator ? a.tenant_name : 'SnowRealm 編輯部'}・{dateOnly(a.published_at)}</small>
      </div>
    </Link>
  );
}
