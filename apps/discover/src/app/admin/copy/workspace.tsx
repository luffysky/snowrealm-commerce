
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { withUser } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';

export interface CopyWorkspace { tenantId: string; userId: string; slug: string; name: string; perms: Set<string> }

/** Resolves the signed-in member's workspace for Copy Studio pages, or returns the message to show instead. */
export async function copyWorkspace(workspace: string | undefined, title: string): Promise<CopyWorkspace | ReactNode> {
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((workspace && session.memberships.find((x) => x.tenant_slug === workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>{title}</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const perms = await withUser(await getDb(), session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('copy:edit')) return <div className="wrap page-pad"><h1>{title}</h1><p className="notice">你的角色沒有「撰寫文案草稿」權限。</p></div>;
  return { tenantId: m.tenant_id, userId: session.user.id, slug: m.tenant_slug, name: m.tenant_name, perms: new Set(perms) };
}
export const isWorkspace = (x: unknown): x is CopyWorkspace => !!x && typeof x === 'object' && 'tenantId' in x;

export function CopyNav({ ws, active }: { ws: CopyWorkspace; active: 'home' | 'drafts' | 'brand' | 'templates' | 'ideas' }) {
  const items = [
    ['home', '創作總覽', `${adminRoot()}/copy?workspace=${ws.slug}`], ['drafts', '我的草稿', `${adminRoot()}/copy?workspace=${ws.slug}&view=drafts`],
    ['ideas', '靈感收藏', `${adminRoot()}/copy/ideas?workspace=${ws.slug}`],
    ['brand', '品牌與知識庫', `${adminRoot()}/copy/brand?workspace=${ws.slug}`], ['templates', '模板與方案', `${adminRoot()}/copy/templates?workspace=${ws.slug}`],
  ] as const;
  return (
    <nav className="copy-nav" aria-label="Copy Studio">
      {items.map(([k, label, href]) => <Link key={k} href={href} aria-current={active === k ? 'page' : undefined}>{label}</Link>)}
      <Link href={`${adminRoot()}/studio?workspace=${ws.slug}`}>發布排程（Studio）</Link>
    </nav>
  );
}
