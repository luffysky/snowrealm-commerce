
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { listNotifications } from '@sr/core';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { notificationsAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '通知', robots: { index: false, follow: false } };

export default async function Notifications({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>通知</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const items = await withTenant(await getDb(), { tenantId: m.tenant_id, userId: session.user.id }, (q) => listNotifications(q, 100));
  const unread = items.filter((n) => !n.read_at).length;
  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / 通知</span>
      <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h1 style={{ margin: 0 }}>通知{unread > 0 && <span className="badge-count">{unread}</span>}</h1>
        {unread > 0 && (
          <form action={notificationsAction}>
            <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="id" value="all" />
            <button className="btn btn-outline btn-sm" type="submit">全部標為已讀</button>
          </form>
        )}
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>「{m.tenant_name}」工作空間的通知。通知只寫摘要，詳細原因請點進對應頁面查看；已讀的通知 90 天後自動清除。</p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {items.length === 0 ? <div className="empty" style={{ marginTop: 16 }}>目前沒有通知。</div> : (
        <ul className="mod-list" style={{ marginTop: 16 }}>
          {items.map((n) => (
            <li key={n.id} className={`panel box mod-item ${n.read_at ? 'is-read' : ''}`}>
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <b>{!n.read_at && <><span className="unread-dot" aria-hidden="true" /><span className="sr-only">未讀：</span></>}{n.title}</b>
                <span className="muted">{when(n.created_at)}</span>
              </div>
              {n.body && <p className="small">{n.body}</p>}
              <div className="mod-actions">
                {n.link && <Link className="btn btn-outline btn-sm" href={/^\/admin(?:\/|$)/.test(n.link) ? `${adminPath(n.link)}?workspace=${encodeURIComponent(m.tenant_slug)}` : n.link}>查看</Link>}
                {!n.read_at && (
                  <form action={notificationsAction}>
                    <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="id" value={n.id} />
                    <button className="btn btn-outline btn-sm" type="submit" aria-label={`標為已讀：${n.title}`}>標為已讀</button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
