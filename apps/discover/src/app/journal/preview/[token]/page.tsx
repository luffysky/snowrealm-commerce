import { notFound } from 'next/navigation';
import { Eye } from 'lucide-react';
import { searchCatalog } from '@sr/catalog';
import { getPreview, readingStats } from '@sr/content';
import { withPublic } from '@sr/db';
import { ArticleBlocks, Toc } from '@/components/article/ArticleBlocks.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '文章預覽', robots: { index: false, follow: false }, referrer: 'no-referrer' as const };

const STATUS: Record<string, string> = { draft: '草稿', review: '審核中', approved: '已核准', scheduled: '已排程', published: '已發布', archived: '已封存' };

/** Private preview of the current (possibly unpublished) version, reachable only with a valid token. */
export default async function PreviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await withPublic(await getDb(), async (q) => {
    const a = await getPreview(q, token);
    if (!a) return null;
    const ids = [...new Set(a.blocks.flatMap((b) => (b.type === 'product' ? [b.product_id] : [])))];
    const products = ids.length ? (await searchCatalog(q, { market: DEFAULT_MARKET, ids, perPage: 48 })).items : [];
    return { a, products: new Map(products.map((p) => [p.id, p])) };
  });
  if (!data) notFound();
  const { a, products } = data;
  return (
    <article className="wrap article">
      <p className="notice" role="status" style={{ marginTop: 16 }}>
        <Eye size={15} style={{ display: 'inline', verticalAlign: '-2px' }} aria-hidden="true" /> 預覽：{STATUS[a.status] ?? a.status}・v{a.version}。此連結於 {when(a.expires_at)} 失效，不會被搜尋引擎收錄；內容未經核准前不代表正式版本。
      </p>
      <header className="article-head" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div>
          <h1>{a.title}</h1>
          <p className="article-excerpt">{a.excerpt}</p>
          <p className="small muted">{a.tenant_kind === 'creator' ? a.tenant_name : 'SnowRealm 編輯部'}・約 {readingStats(a.blocks).minutes} 分鐘</p>
        </div>
      </header>
      <Toc blocks={a.blocks} variant="inline" />
      <div className="article-body">
        <ArticleBlocks blocks={a.blocks} products={products} ownLinks={null} author={a.tenant_name} />
      </div>
    </article>
  );
}
