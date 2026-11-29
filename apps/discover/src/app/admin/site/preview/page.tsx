import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { getSitePreview } from '@sr/sites';
import { SiteView } from '@/components/SiteView.tsx';
import { getDb } from '@/lib/db.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '品牌站預覽', robots: { index: false, follow: false } };

/** Draft preview: the creator's own unpublished version, read through tenant RLS. Never cached, never indexed. */
export default async function SitePreview({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>品牌站預覽</h1><p className="notice">需要工作空間的權限。請先到 <Link href="/admin"><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('site:manage')) return <div className="wrap page-pad"><h1>品牌站預覽</h1><p className="notice">你的角色沒有「管理站點」權限。</p></div>;
  const s = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, (q) => getSitePreview(q));
  if (!s) return <div className="wrap page-pad"><h1>品牌站預覽</h1><p className="notice">還沒有建立品牌站。<Link href={`/admin/site?workspace=${m.tenant_slug}`}><u>前往建立</u></Link></p></div>;
  return (
    <>
      <div className="wrap" style={{ paddingTop: 'var(--sp-3)' }}><Link className="small" href={`/admin/site?workspace=${m.tenant_slug}`}>← 回到品牌站設定</Link></div>
      <SiteView s={s} preview />
    </>
  );
}
