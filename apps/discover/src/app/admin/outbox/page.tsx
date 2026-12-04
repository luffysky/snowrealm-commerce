
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { listOutbox, OUTBOX_DEFAULTS, outboxStats, type OutboxState } from '@sr/core';
import { withUser } from '@sr/db';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { OUTBOX_CONSUMERS } from '@/lib/outbox.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { outboxDeskAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '事件投遞', robots: { index: false, follow: false } };

const TABS: Array<{ key: OutboxState; label: string; empty: string }> = [
  { key: 'dead', label: '失敗佇列', empty: '沒有失敗的事件。' },
  { key: 'pending', label: '等待派送', empty: '沒有等待派送的事件。' },
  { key: 'sent', label: '已送出', empty: '還沒有送出的事件。' },
];

const subscribers = (type: string) => OUTBOX_CONSUMERS.filter((c) => c.types.includes(type)).map((c) => c.name).join('、') || '無（不投遞）';

export default async function OutboxDesk({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session?.memberships.find((x) => x.tenant_slug === OFFICIAL_TENANT_SLUG);
  if (!session || !m) return <div className="wrap page-pad"><h1>事件投遞</h1><p className="notice">需要官方工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 以「官方營運」登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('outbox:manage')) return <div className="wrap page-pad"><h1>事件投遞</h1><p className="notice">你的角色沒有「檢視事件投遞」權限。</p></div>;

  const tab = TABS.find((t) => t.key === sp.tab) ?? TABS[0]!;
  const [stats, items] = await Promise.all([outboxStats(db), listOutbox(db, tab.key, 100)]);
  const count: Record<OutboxState, number> = { dead: stats.dead, pending: stats.pending, sent: stats.sent };

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={adminPath("/admin")}>Admin</Link> / 事件投遞</span>
      <h1 style={{ margin: 0 }}>事件投遞</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        系統事件至少投遞一次。失敗會自動重試（間隔逐次加倍），連續失敗 {OUTBOX_DEFAULTS.maxAttempts} 次後移到失敗佇列，需要人工重送。
        這裡只顯示事件編號與投遞狀態，不顯示內容；每次重送都寫入稽核紀錄。
      </p>
      {OUTBOX_CONSUMERS.length === 0 && <p className="notice" style={{ marginTop: 12 }}>目前沒有任何訂閱者，事件派送後會直接標為已送出（投遞 0 次）。之後新增訂閱者時，可以在「已送出」重送給它。</p>}
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <div className="stats" style={{ marginTop: 16 }}>
        <div className="stat"><div className="v">{stats.pending}</div><div className="k">等待派送（其中重試中 {stats.retrying}）</div></div>
        <div className="stat"><div className="v">{stats.dead}</div><div className="k">失敗佇列</div></div>
        <div className="stat"><div className="v">{stats.sent}</div><div className="k">已送出</div></div>
        <div className="stat"><div className="v" style={{ fontSize: 16 }}>{stats.oldest_pending_at ? when(stats.oldest_pending_at) : '—'}</div><div className="k">最早的等待事件</div></div>
      </div>

      <div className="row spread" style={{ margin: '16px 0', flexWrap: 'wrap', gap: 8 }}>
        <nav className="row small" aria-label="狀態">
          {TABS.map((t) => (
            <Link key={t.key} className="chip" aria-current={t.key === tab.key ? 'page' : undefined} href={`${adminRoot()}/outbox?tab=${t.key}`}>
              {t.label}{count[t.key] > 0 && <span className="badge-count">{count[t.key]}</span>}
            </Link>
          ))}
        </nav>
        <form action={outboxDeskAction}>
          <input type="hidden" name="op" value="run" /><input type="hidden" name="tab" value={tab.key} />
          <button className="btn btn-outline btn-sm" type="submit">立即派送一次</button>
        </form>
      </div>

      {items.length === 0 ? <div className="empty">{tab.empty}</div> : (
        <ul className="mod-list">
          {items.map((e) => (
            <li key={e.event_id} className={`panel box mod-item ${e.state === 'dead' ? 'overdue' : ''}`}>
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span><b>{e.type}</b>・版本 {e.version}・<code className="tiny">{e.event_id.slice(0, 8)}</code>・訂閱者：{subscribers(e.type)}</span>
                <span className="muted">
                  已嘗試 {e.attempt} 次{e.replay_count > 0 && `・人工重送 ${e.replay_count} 次`}
                  {e.state === 'pending' && `・下次 ${when(e.next_attempt_at)}`}
                  {e.state === 'sent' && e.sent_at && `・送出 ${when(e.sent_at)}`}
                  {e.state === 'dead' && e.dead_at && `・停止 ${when(e.dead_at)}`}
                </span>
              </div>
              <p className="tiny muted">對象 <code>{e.aggregate_id.slice(0, 8)}</code>・建立 {when(e.created_at)}</p>
              {e.last_error && <p className="small">最後錯誤：{e.last_error}</p>}
              {e.superseded && <p className="tiny" style={{ color: 'var(--danger)' }}>同一對象已有較新的版本送出，重送這筆會讓訂閱者收到舊版本。</p>}
              {e.state !== 'pending' && (
                <form action={outboxDeskAction} className="mod-actions">
                  <input type="hidden" name="op" value="replay" /><input type="hidden" name="tab" value={tab.key} />
                  <input type="hidden" name="id" value={e.event_id} /><input type="hidden" name="version" value={e.version} />
                  {e.superseded && (
                    <label className="small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" name="stale" value="yes" required style={{ flex: 'none' }} /> 我確認要重送舊版本
                    </label>
                  )}
                  <button className="btn btn-outline btn-sm" type="submit">重送</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
