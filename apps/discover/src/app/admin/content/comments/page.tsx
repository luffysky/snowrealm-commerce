
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { Check, X } from 'lucide-react';
import { listCommentsForModeration, pendingCommentCount } from '@sr/content';
import { withTenant, withUser } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { moderateCommentAction } from '../actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '留言審核' };

const TABS = { pending: '待審核', approved: '已公開', rejected: '已拒絕' } as const;
type Tab = keyof typeof TABS;

export default async function CommentModeration({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  if (!session) return <div className="wrap page-pad"><h1>留言審核</h1><p className="notice">請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以開發用合成身分登入。</p></div>;
  const m = (sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0];
  if (!m) return <div className="wrap page-pad"><h1>留言審核</h1><p className="notice">你沒有任何工作空間的權限。</p></div>;
  const tab: Tab = sp.tab && sp.tab in TABS ? (sp.tab as Tab) : 'pending';

  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  const canModerate = perms.has('content:publish');
  const { items, pending } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) =>
    ({ items: await listCommentsForModeration(q, tab), pending: await pendingCommentCount(q) }));

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / <Link href={`${adminRoot()}/content?workspace=${m.tenant_slug}`}>內容管理</Link> / 留言審核・{m.tenant_name}</span>
      <h1 style={{ margin: 0 }}>留言審核</h1>
      <p className="small muted" style={{ marginTop: 6 }}>讀者留言預設不公開，核准後才會出現在文章頁。每次核准／拒絕都會寫入稽核紀錄。系統不保存留言者的 Email 或 IP。</p>
      {!canModerate && <p className="notice" style={{ marginTop: 12 }}>你的角色（{m.role_key}）可以檢視，但需要「發布內容」權限才能審核。</p>}
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}

      <nav className="row small" aria-label="留言狀態" style={{ margin: '16px 0' }}>
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link key={t} className="chip" aria-current={t === tab ? 'page' : undefined} href={`${adminRoot()}/content/comments?workspace=${m.tenant_slug}&tab=${t}`}>
            {TABS[t]}{t === 'pending' && pending > 0 && <span className="badge-count">{pending}</span>}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? <div className="empty">沒有{TABS[tab]}的留言。</div> : (
        <ul className="mod-list">
          {items.map((c) => (
            <li key={c.id} className="panel box mod-item">
              <div className="row spread small">
                <span><b>{c.author_name}</b>・<span className="muted">{when(c.created_at)}</span></span>
                <Link className="tiny" href={`/journal/${m.tenant_slug}/${c.article_slug}#comments`}><u>{c.article_title}</u></Link>
              </div>
              <p>{c.body}</p>
              {c.reject_reason && <p className="tiny muted">拒絕原因：{c.reject_reason}</p>}
              {canModerate && (
                <div className="mod-actions">
                  {c.status !== 'approved' && (
                    <form action={moderateCommentAction}>
                      <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="tab" value={tab} />
                      <input type="hidden" name="id" value={c.id} /><input type="hidden" name="decision" value="approve" />
                      <button className="btn btn-ink btn-sm" type="submit"><Check size={15} aria-hidden="true" />核准公開</button>
                    </form>
                  )}
                  {c.status !== 'rejected' && (
                    <form action={moderateCommentAction} className="mod-actions" style={{ flex: '1 1 260px' }}>
                      <input type="hidden" name="workspace" value={m.tenant_slug} /><input type="hidden" name="tab" value={tab} />
                      <input type="hidden" name="id" value={c.id} /><input type="hidden" name="decision" value="reject" />
                      <input name="reason" maxLength={200} placeholder="拒絕原因（選填，不會公開）" aria-label="拒絕原因" />
                      <button className="btn btn-outline btn-sm" type="submit"><X size={15} aria-hidden="true" />{c.status === 'approved' ? '撤下' : '拒絕'}</button>
                    </form>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
