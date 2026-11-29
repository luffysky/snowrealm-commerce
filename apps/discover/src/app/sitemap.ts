import type { MetadataRoute } from 'next';
import { withPublic } from '@sr/db';
import { listPublishedNoindex } from '@sr/seo';
import { academySitemap } from '@sr/academy';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { SITE_URL } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

/** Public, indexable pages only: no admin, API, redirects, filtered/paged search variants or noindex entries. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const db = await getDb();
  return withPublic(db, async (q) => {
    const noindex = await listPublishedNoindex(q, OFFICIAL_TENANT_SLUG);
    const products = (await q.query<{ id: string; updated_at: string }>(`select id, updated_at from products where status = 'published' order by updated_at desc`)).rows;
    const cats = (await q.query<{ slug: string }>(`select slug from categories order by sort`)).rows;
    const arts = (await q.query<{ slug: string; tenant_slug: string; id: string; published_at: string; updated_at: string }>(
      `select a.slug, t.slug as tenant_slug, a.id, a.published_at, v.created_at as updated_at
         from articles a join tenants t on t.id = a.tenant_id join article_versions v on v.article_id = a.id and v.version = a.published_version
         left join official_features f on f.article_id = a.id
        where a.published_version is not null and a.status <> 'archived' and a.channel = 'journal' and (t.slug = $1 or f.status = 'featured')`, [OFFICIAL_TENANT_SLUG])).rows;
    const academy = await academySitemap(q);
    const sites = (await q.query<{ slug: string; published_at: string }>(`select slug, published_at from sites where status = 'published'`)).rows;
    const lang = (url: string) => ({ languages: { 'zh-TW': url } });
    const out: MetadataRoute.Sitemap = [];
    if (!noindex.has('home:home')) out.push({ url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1, alternates: lang(`${SITE_URL}/`) });
    if (!noindex.has('journal:journal')) out.push({ url: `${SITE_URL}/journal`, changeFrequency: 'daily', priority: 0.8, alternates: lang(`${SITE_URL}/journal`) });
    for (const c of cats) if (!noindex.has(`category:${c.slug}`)) out.push({ url: `${SITE_URL}/search?category=${c.slug}`, changeFrequency: 'daily', priority: 0.7 });
    for (const p of products) if (!noindex.has(`product:${p.id}`)) out.push({ url: `${SITE_URL}/products/${p.id}`, lastModified: p.updated_at, changeFrequency: 'daily', priority: 0.6, alternates: lang(`${SITE_URL}/products/${p.id}`) });
    for (const a of arts) if (!noindex.has(`article:${a.id}`)) out.push({ url: `${SITE_URL}/journal/${a.tenant_slug}/${a.slug}`, lastModified: a.updated_at, changeFrequency: 'weekly', priority: 0.6 });
    for (const a of academy) out.push({ url: `${SITE_URL}${a.path}`, changeFrequency: 'monthly', priority: 0.4 });
    for (const s of sites) out.push({ url: `${SITE_URL}/c/${s.slug}`, lastModified: s.published_at, changeFrequency: 'weekly', priority: 0.5 });
    return out;
  });
}
