
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { withUser } from '@sr/db';
import { privacyQueue, REQUEST_KINDS, STATUS_LABEL } from '@sr/privacy';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { privacyDeskAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '隱私請求', robots: { index: false, follow: false } };

export default async function PrivacyDesk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>隱私請求</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('privacy:manage')) return <div className="wrap page-pad"><h1>隱私請求</h1><p className="notice">你的角色沒有「處理隱私請求」權限。</p></div>;
  const tab = sp.tab === 'closed' ? 'closed' : 'open';
  const items = await privacyQueue(db, tab);
  const overdue = items.filter((i) => i.overdue).length;

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / 隱私請求</span>
      <h1 style={{ margin: 0 }}>隱私請求</h1>
      <p className="small muted" style={{ marginTop: 6 }}>依期限排序。查詢與下載由系統自動完成；這裡處理更正與刪除。延長只能一次，原因會顯示給請求者；每個動作都寫入稽核紀錄。</p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}
      {tab === 'open' && overdue > 0 && <p className="notice err" style={{ marginTop: 12 }}><AlertTriangle size={15} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-2px' }} /> {overdue} 件已超過期限</p>}

      <nav className="row small" aria-label="狀態" style={{ margin: '16px 0' }}>
        <Link className="chip" aria-current={tab === 'open' ? 'page' : undefined} href={adminPath("/admin/privacy")}>處理中{tab === 'open' && items.length > 0 && <span className="badge-count">{items.length}</span>}</Link>
        <Link className="chip" aria-current={tab === 'closed' ? 'page' : undefined} href={adminPath("/admin/privacy?tab=closed")}>已結案</Link>
      </nav>

      {items.length === 0 ? <div className="empty">{tab === 'open' ? '目前沒有待處理的請求。' : '沒有已結案的請求。'}</div> : (
        <ul className="mod-list">
          {items.map((r) => (
            <li key={r.id} className={`panel box mod-item ${r.overdue ? 'overdue' : ''}`}>
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span><b>{REQUEST_KINDS[r.kind].label}</b>・{r.subject_name}・<code className="tiny">{r.id.slice(0, 8)}</code></span>
                <span className={r.overdue ? '' : 'muted'} style={r.overdue ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>
                  {STATUS_LABEL[r.status]}・期限 {when(r.deadline)}{r.extended_until && '（已延長）'}
                </span>
              </div>
              {r.details && <p>{r.details}</p>}
              {r.resolution_note && <p className="tiny muted">結果：{r.resolution_note}</p>}
              {tab === 'open' && (
                <div className="mod-actions">
                  {r.status === 'received' && (
                    <form action={privacyDeskAction}><input type="hidden" name="op" value="start" /><input type="hidden" name="id" value={r.id} />
                      <button className="btn btn-outline btn-sm" type="submit">開始處理</button></form>
                  )}
                  {r.kind === 'correct' && (
                    <form action={privacyDeskAction} className="mod-actions" style={{ flex: '2 1 260px' }}>
                      <input type="hidden" name="op" value="correct" /><input type="hidden" name="id" value={r.id} />
                      <input name="note" maxLength={500} placeholder="更正了什麼（請求者看得到）" aria-label="更正說明" />
                      <button className="btn btn-ink btn-sm" type="submit">完成更正</button>
                    </form>
                  )}
                  {r.kind === 'delete' && (
                    <form action={privacyDeskAction} className="mod-actions" style={{ flex: '2 1 260px' }}>
                      <input type="hidden" name="op" value="delete" /><input type="hidden" name="id" value={r.id} />
                      <input name="confirm" required placeholder={`輸入 ${r.id.slice(0, 8)} 確認`} aria-label="輸入請求編號前 8 碼確認刪除" autoComplete="off" />
                      <button className="btn btn-danger btn-sm" type="submit">執行刪除</button>
                    </form>
                  )}
                  {!r.extended_until && (
                    <form action={privacyDeskAction} className="mod-actions" style={{ flex: '1 1 240px' }}>
                      <input type="hidden" name="op" value="extend" /><input type="hidden" name="id" value={r.id} />
                      <input name="reason" required minLength={5} maxLength={300} placeholder="延長原因" aria-label="延長原因" />
                      <button className="btn btn-outline btn-sm" type="submit">延長一次</button>
                    </form>
                  )}
                  <form action={privacyDeskAction} className="mod-actions" style={{ flex: '1 1 240px' }}>
                    <input type="hidden" name="op" value="reject" /><input type="hidden" name="id" value={r.id} />
                    <input name="reason" required minLength={5} maxLength={500} placeholder="拒絕原因（請求者看得到）" aria-label="拒絕原因" />
                    <button className="btn btn-outline btn-sm" type="submit">拒絕</button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
