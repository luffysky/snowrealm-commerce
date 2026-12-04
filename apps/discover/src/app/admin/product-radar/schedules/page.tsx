
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { CalendarClock } from 'lucide-react';
import { withTenant, withUser } from '@sr/db';
import {
  CADENCE_LABEL, DAILY_SCHEDULED_RUNS, LAST_STATE_LABEL, listProviders, listSchedules, MAX_FAILURES, MAX_SCHEDULES, PAUSED_REASON_LABEL,
} from '@sr/product-radar';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { scheduleAction } from '../actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '定時搜尋・Product Radar', robots: { index: false, follow: false } };

const MARKET: Record<string, string> = { TW: '台灣', CN: '中國大陸', GLOBAL: '國際' };

/** PR-UI-05: the workspace's scheduled re-searches — what runs when, what happened last time, and why one paused. */
export default async function Schedules({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>定時搜尋</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = new Set(await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key)));
  if (!perms.has('radar:read')) return <div className="wrap page-pad"><h1>定時搜尋</h1><p className="notice">你的角色沒有「檢視商品探索結果」權限。</p></div>;
  const { schedules, providers } = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, async (q) => ({
    schedules: await listSchedules(q), providers: await listProviders(q),
  }));
  const ws = m.tenant_slug;
  const canWrite = perms.has('radar:write');
  const hidden = (extra: Record<string, string>) => <>{Object.entries({ workspace: ws, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
  const searchable = providers.filter((p) => p.enabled && !p.emergency_disabled && p.capabilities.search === 'enabled');

  return (
    <div className="wrap page-pad radar-desk">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${ws}`}>Admin</Link> / <Link href={`${adminRoot()}/product-radar?workspace=${ws}`}>Product Radar</Link> / 定時搜尋</span>
      <h1 style={{ margin: 0 }}><CalendarClock size={26} aria-hidden="true" />定時搜尋</h1>
      <p className="small muted" style={{ marginTop: 6 }}>
        固定時間重新搜尋同一組條件，價格與佣金會更新到探索結果。每個工作空間最多 {MAX_SCHEDULES} 個、每 24 小時最多執行 {DAILY_SCHEDULED_RUNS} 次；
        平台額度用完時延到下個小時（不算失敗）；失敗會逐步拉長間隔重試，連續 {MAX_FAILURES} 次失敗自動暫停並通知你。時間以台北時間顯示。
      </p>
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}

      {canWrite && (
        <form action={scheduleAction} className="panel box stack radar-search" aria-labelledby="sc-new" style={{ marginTop: 12 }}>
          <h2 id="sc-new" style={{ margin: 0 }}>新增定時搜尋</h2>
          {hidden({ op: 'create' })}
          <div className="radar-facts-form">
            <label className="small">名稱<input name="name" required maxLength={60} placeholder="例如：每天看充電器價格" /></label>
            <label className="small">關鍵字<input name="keywords" required maxLength={100} defaultValue={sp.q ?? ''} placeholder="例如：氮化鎵充電器" /></label>
            <label className="small">市場<select name="market" defaultValue="TW">{Object.entries(MARKET).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="small">頻率<select name="cadence" defaultValue="daily"><option value="daily">每天</option><option value="weekly">每週</option></select></label>
            <label className="small">最低佣金率（%）<input name="min" type="number" min={0} max={100} step={0.5} /></label>
            <label className="small radar-inline"><input type="checkbox" name="unknown" defaultChecked />包含佣金未知</label>
          </div>
          <fieldset className="radar-providers"><legend className="tiny muted">平台（只列目前能搜尋的；其他平台需要授權）</legend>
            {searchable.length === 0 ? <span className="small muted">目前沒有可搜尋的平台。</span> : searchable.map((p) => (
              <label key={p.code} className="small"><input type="checkbox" name="providers" value={p.code} defaultChecked />{p.name}</label>
            ))}
          </fieldset>
          <button className="btn btn-ink btn-sm" type="submit" style={{ justifySelf: 'start' }} disabled={searchable.length === 0}>建立</button>
        </form>
      )}

      <section aria-labelledby="sc-list" style={{ marginTop: 'var(--sp-5)' }}>
        <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 id="sc-list" style={{ margin: 0 }}>我的定時搜尋（{schedules.length}／{MAX_SCHEDULES}）</h2>
          {canWrite && process.env.NODE_ENV !== 'production' && (
            <form action={scheduleAction}>{hidden({ op: 'run' })}<button className="btn btn-outline btn-sm" type="submit">執行到期的定時搜尋（開發用）</button></form>
          )}
        </div>
        {schedules.length === 0 ? <div className="empty" style={{ marginTop: 12 }}>還沒有定時搜尋。</div> : (
          <ul className="mod-list" style={{ marginTop: 12 }}>
            {schedules.map((s) => (
              <li key={s.id} className={`panel box mod-item ${s.paused_reason === 'too_many_failures' ? 'overdue' : ''}`}>
                <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span><b>{s.name}</b>・「{s.query.keywords}」・{MARKET[s.query.market] ?? s.query.market}・{CADENCE_LABEL[s.cadence]}</span>
                  <span className={s.status === 'active' ? '' : 'muted'}>{s.status === 'active' ? `下次 ${when(s.next_run_at)}` : `已暫停（${PAUSED_REASON_LABEL[s.paused_reason ?? ''] ?? s.paused_reason}）`}</span>
                </div>
                <p className="tiny muted">
                  平台：{s.query.providers.map((c) => providers.find((p) => p.code === c)?.name ?? c).join('、')}
                  {s.query.minCommissionRate !== null && `・佣金 ${Math.round(s.query.minCommissionRate * 1000) / 10}% 以上`}{s.query.includeUnknownCommission ? '・含佣金未知' : ''}
                </p>
                <p className="small">
                  上次：{s.last_run_at ? <>{when(s.last_run_at)}・{LAST_STATE_LABEL[s.last_state ?? ''] ?? '—'}</> : '還沒執行'}
                  {s.consecutive_failures > 0 && <span style={{ color: 'var(--danger)' }}>・連續失敗 {s.consecutive_failures} 次</span>}
                  {s.last_job_id && <>・<Link href={`${adminRoot()}/product-radar?workspace=${ws}&job=${s.last_job_id}&q=${encodeURIComponent(s.query.keywords)}`}><u>看結果</u></Link></>}
                </p>
                {canWrite && (
                  <span className="mod-actions">
                    <form action={scheduleAction}>{hidden({ op: s.status === 'active' ? 'pause' : 'resume', schedule: s.id })}
                      <button className="btn btn-outline btn-sm" type="submit" aria-label={`${s.status === 'active' ? '暫停' : '恢復'}：${s.name}`}>{s.status === 'active' ? '暫停' : '恢復'}</button></form>
                    <form action={scheduleAction}>{hidden({ op: 'delete', schedule: s.id })}
                      <button className="btn btn-outline btn-sm" type="submit" aria-label={`刪除：${s.name}`}>刪除</button></form>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
