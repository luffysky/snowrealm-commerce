
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { AI_MONTHLY_LIMIT, aiUsageThisMonth, assertResource, buildSourceFacts, EMPTY_FIELDS, getEntry, listSeoResources } from '@sr/seo';
import { ProblemError } from '@sr/contracts';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { SITE_URL } from '@/lib/seo.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { SeoEditor } from './SeoEditor.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'SEO 編輯' };

const DEFAULT_TITLES: Record<string, (label: string) => string> = {
  home: () => 'SnowRealm Commerce — 探索全球好物，用更聰明的方式購物',
  journal: () => '選購指南・編輯內容',
  category: (l) => `${l}推薦與比價`,
  product: (l) => `${l} 價格比較與規格`,
  article: (l) => l,
};

export default async function SeoEditPage({ searchParams }: { searchParams: Promise<{ type?: string; key?: string }> }) {
  const { type = '', key = '' } = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>SEO 編輯</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  try { assertResource(type, key); } catch { return <div className="wrap page-pad"><h1>SEO 編輯</h1><p className="notice err">找不到這個頁面。<Link href={adminPath("/admin/seo")}><u>回列表</u></Link></p></div>; }

  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  const ctx = { tenantId: m.tenant_id, userId: session.user.id };
  let data;
  try {
    data = await withTenant(db, ctx, async (q) => {
      const res = (await listSeoResources(q)).find((r) => r.type === type && r.key === key);
      if (!res) throw new ProblemError('not_found', 'resource not found');
      return { res, entry: await getEntry(q, type, key), src: await buildSourceFacts(q, type, key), used: await aiUsageThisMonth(q) };
    });
  } catch {
    return <div className="wrap page-pad"><h1>SEO 編輯</h1><p className="notice err">找不到這個頁面或它尚未公開。<Link href={adminPath("/admin/seo")}><u>回列表</u></Link></p></div>;
  }
  const { res, entry, src, used } = data;
  const aiModel = process.env.AI_GATEWAY_API_KEY && process.env.AI_SEO_MODEL ? process.env.AI_SEO_MODEL : null;

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / <Link href={adminPath("/admin/seo")}>SEO・GEO・AEO</Link> / {res.group}</span>
      <div className="row spread">
        <h1 style={{ margin: 0 }}>{res.label}</h1>
        <Link className="btn btn-outline btn-sm" href={res.path} target="_blank">查看頁面 ↗</Link>
      </div>
      <SeoEditor
        type={type} resKey={key} label={res.label} path={res.path} siteUrl={SITE_URL}
        initial={entry ? { meta_title: entry.meta_title, meta_description: entry.meta_description, canonical_path: entry.canonical_path, noindex: entry.noindex,
          answer_summary: entry.answer_summary, key_facts: entry.key_facts, faqs: entry.faqs } : EMPTY_FIELDS}
        version={entry?.version ?? 0} published={!!entry?.published_version} hasUnpublished={!!entry?.has_unpublished_changes}
        defaults={{ title: DEFAULT_TITLES[type]!(res.label), description: src.facts.slice(0, 2).map((x) => x.text).join('。') }}
        canPublish={perms.includes('content:publish')} aiModel={aiModel} aiUsed={used} aiLimit={AI_MONTHLY_LIMIT}
        sourceFacts={src.facts}
      />
    </div>
  );
}
