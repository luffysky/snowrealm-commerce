import { withPublic } from '@sr/db';
import { listJournal } from '@sr/content';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { SITE_URL } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

/**
 * GEO: /llms.txt — a plain-text map of the site for AI crawlers and answer engines
 * (emerging convention; the same facts are visible on the pages themselves).
 */
export async function GET() {
  const db = await getDb();
  const body = await withPublic(db, async (q) => {
    const cats = (await q.query<{ slug: string; name: string; n: number }>(
      `select c.slug, c.name, count(p.id)::int as n from categories c left join products p on p.category_id = c.id and p.status = 'published'
        group by c.slug, c.name, c.sort order by c.sort`)).rows;
    const guides = await listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 30 });
    return [
      '# SnowRealm Commerce',
      '',
      '> 跨平台比價、規格比較與總成本試算的導購網站。交易在外部商城完成；部分連結為聯盟連結，推薦排序不依佣金調整。來源未提供的規格或費用標示為「未知」，不以零或推測代替。',
      '',
      '## 分類',
      ...cats.map((c) => `- [${c.name}](${SITE_URL}/search?category=${c.slug}): ${c.n} 項商品的規格與價格比較`),
      '',
      '## 選購指南',
      ...guides.map((g) => `- [${g.title}](${SITE_URL}/journal/${g.tenant_slug}/${g.slug}): ${g.excerpt}`),
      '',
      '## 說明',
      `- 價格為來源觀測值並標示觀測時間；以商城結帳頁為準。`,
      `- 目前為開發預覽，商品與價格皆為合成資料。`,
      '',
    ].join('\n');
  });
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
