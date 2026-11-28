import { listJournal } from '@sr/content';
import { withPublic } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { SITE_URL } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** RSS 2.0 feed of the official journal (official guides + featured creator posts). */
export async function GET() {
  const items = await withPublic(await getDb(), (q) => listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, limit: 30 }));
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>SnowRealm Commerce 選購指南</title>
<link>${SITE_URL}/journal</link>
<atom:link href="${SITE_URL}/journal/feed.xml" rel="self" type="application/rss+xml"/>
<description>依規格與總成本整理的選購建議</description>
<language>zh-TW</language>
${items.map((a) => `<item>
<title>${esc(a.title)}</title>
<link>${SITE_URL}/journal/${a.tenant_slug}/${a.slug}</link>
<guid isPermaLink="true">${SITE_URL}/journal/${a.tenant_slug}/${a.slug}</guid>
<pubDate>${new Date(a.published_at).toUTCString()}</pubDate>
<author>${esc(a.tenant_kind === 'creator' ? a.tenant_name : 'SnowRealm 編輯部')}</author>
${a.category_name ? `<category>${esc(a.category_name)}</category>` : ''}
<description>${esc(a.excerpt)}</description>
</item>`).join('\n')}
</channel>
</rss>`;
  return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=900' } });
}
